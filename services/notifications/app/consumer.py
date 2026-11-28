"""Reads order-events from Kafka and emails the customer about each change."""

import json
import logging
import threading
from collections import OrderedDict

from confluent_kafka import Consumer, KafkaError, Message

from app import templates
from app.mailer import MailError
from app.metrics import EMAILS_FAILED, EMAILS_SENT, KAFKA_EVENTS

log = logging.getLogger("notifications.consumer")

TOPIC = "order-events"
GROUP_ID = "notifications"
SEND_ATTEMPTS = 3
SECONDS_BETWEEN_ATTEMPTS = 2


class HandledEvents:
    """Remembers the most recent event ids, so a repeated delivery does not send a second email.

    It lives in memory only, so a restart forgets it.
    """

    def __init__(self, limit: int = 10_000):
        self._limit = limit
        self._ids: OrderedDict[str, None] = OrderedDict()

    def seen(self, event_id: str) -> bool:
        return event_id in self._ids

    def remember(self, event_id: str) -> None:
        self._ids[event_id] = None
        if len(self._ids) > self._limit:
            self._ids.popitem(last=False)


class OrderEventConsumer(threading.Thread):
    def __init__(self, brokers: str, mailer, shop_url: str):
        super().__init__(name="order-events-consumer", daemon=True)
        self._mailer = mailer
        self._shop_url = shop_url
        self._stop_requested = threading.Event()
        self._handled = HandledEvents()
        self._consumer = Consumer({
            "bootstrap.servers": brokers,
            "group.id": GROUP_ID,
            "client.id": "notifications",
            "auto.offset.reset": "earliest",
            # Offsets are committed by hand, only after the email for a message is dealt with.
            "enable.auto.commit": False,
        }, logger=logging.getLogger("notifications.kafka"))

    def stop(self) -> None:
        self._stop_requested.set()

    def run(self) -> None:
        self._consumer.subscribe([TOPIC])
        log.info("reading %s as consumer group %s", TOPIC, GROUP_ID)
        try:
            while not self._stop_requested.is_set():
                message = self._consumer.poll(1.0)
                if message is None:
                    continue
                if message.error():
                    self._log_kafka_error(message)
                    continue
                self._process_message(message)
                self._consumer.commit(message=message, asynchronous=False)
        except Exception:
            log.exception("consumer stopped after an error")
        finally:
            # Leaving the group cleanly lets Kafka hand the partitions to another copy at once.
            self._consumer.close()
            log.info("consumer closed")

    def _log_kafka_error(self, message: Message) -> None:
        error = message.error()
        if error.code() == KafkaError.UNKNOWN_TOPIC_OR_PART:
            log.warning("topic %s does not exist yet, create it", TOPIC)
        else:
            log.error("kafka error: %s", error)

    def _process_message(self, message: Message) -> None:
        try:
            event = json.loads(message.value())
            event_type = event["type"]
            event_id = event["eventId"]
        except (ValueError, KeyError, TypeError):
            log.error("skipped a message that is not a valid event", extra={"offset": message.offset()})
            KAFKA_EVENTS.labels(type="unknown", result="invalid").inc()
            return

        if self._handled.seen(event_id):
            log.info("skipped an event already handled", extra={"eventId": event_id})
            KAFKA_EVENTS.labels(type=event_type, result="duplicate").inc()
            return

        try:
            email = templates.order_email(event, self._shop_url)
        except (KeyError, TypeError):
            log.error("event is missing fields", extra={"eventId": event_id, "type": event_type})
            KAFKA_EVENTS.labels(type=event_type, result="invalid").inc()
            return

        if email is None:
            KAFKA_EVENTS.labels(type=event_type, result="ignored").inc()
            self._handled.remember(event_id)
            return

        subject, body = email
        to = event["data"].get("customerEmail")
        if not to:
            log.error("event has no customerEmail", extra={"eventId": event_id, "type": event_type})
            KAFKA_EVENTS.labels(type=event_type, result="invalid").inc()
            return

        order_id = event["data"].get("orderId")
        if self._send_with_retries(to, subject, body, event_type, event_id, order_id):
            KAFKA_EVENTS.labels(type=event_type, result="emailed").inc()
        else:
            KAFKA_EVENTS.labels(type=event_type, result="email_failed").inc()
        self._handled.remember(event_id)

    def _send_with_retries(self, to: str, subject: str, body: str, kind: str, event_id: str, order_id) -> bool:
        """Tries a few times, then gives up and moves on, so one bad email does not block the topic."""
        for attempt in range(1, SEND_ATTEMPTS + 1):
            try:
                self._mailer.send(to, subject, body)
                EMAILS_SENT.labels(kind=kind).inc()
                log.info("order email sent", extra={"eventId": event_id, "type": kind, "orderId": order_id})
                return True
            except MailError as error:
                log.warning(
                    "order email failed",
                    extra={"eventId": event_id, "type": kind, "orderId": order_id, "attempt": attempt, "error": str(error)},
                )
                if self._stop_requested.wait(SECONDS_BETWEEN_ATTEMPTS * attempt):
                    break

        EMAILS_FAILED.labels(kind=kind).inc()
        log.error("gave up on an order email", extra={"eventId": event_id, "type": kind, "orderId": order_id})
        return False
