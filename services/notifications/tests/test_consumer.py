import json

from app.consumer import HandledEvents, OrderEventConsumer


class FakeMessage:
    def __init__(self, event):
        self._value = json.dumps(event).encode()

    def value(self):
        return self._value

    def offset(self):
        return 0


def paid_event(event_id="e-1"):
    return {
        "eventId": event_id,
        "type": "ORDER_PAID",
        "orderId": 42,
        "data": {
            "orderId": 42,
            "customerEmail": "demo.customer@example.com",
            "customerName": "Demo",
            "status": "PAID",
            "totalPaise": 4900,
            "items": [],
        },
    }


def make_consumer(mailer):
    # The Kafka client connects lazily, so building one needs no running broker.
    return OrderEventConsumer("localhost:9092", mailer, "https://shop.example.com")


def test_emails_once_even_when_kafka_delivers_twice(mailer):
    consumer = make_consumer(mailer)

    consumer._process_message(FakeMessage(paid_event()))
    consumer._process_message(FakeMessage(paid_event()))

    assert len(mailer.sent) == 1
    assert mailer.sent[0]["subject"] == "Order #42 confirmed"


def test_ignores_events_that_need_no_email(mailer):
    consumer = make_consumer(mailer)
    event = paid_event()
    event["type"] = "ORDER_CREATED"

    consumer._process_message(FakeMessage(event))

    assert mailer.sent == []


def test_skips_a_message_that_is_not_json(mailer):
    consumer = make_consumer(mailer)

    class Broken(FakeMessage):
        def value(self):
            return b"not json"

    consumer._process_message(Broken({}))

    assert mailer.sent == []


def test_handled_events_forgets_the_oldest_past_its_limit():
    handled = HandledEvents(limit=2)
    for event_id in ["a", "b", "c"]:
        handled.remember(event_id)

    assert not handled.seen("a")
    assert handled.seen("b")
    assert handled.seen("c")
