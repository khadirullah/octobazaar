//! Reads order-events as consumer group `reviews`.
//!
//! Each message is handled, then its offset is committed. A message is never
//! skipped because the database is down: the consumer waits and tries the same
//! message again, up to 30 seconds between tries.

use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use rdkafka::ClientConfig;
use rdkafka::consumer::{CommitMode, Consumer, StreamConsumer};
use rdkafka::message::Message;
use tokio::sync::watch;

use crate::events::{self, CONSUMER_GROUP, ORDER_EVENTS_TOPIC, Outcome};
use crate::metrics::Metrics;
use crate::store::Store;

pub fn new_consumer(brokers: &str) -> Result<StreamConsumer, String> {
    let consumer: StreamConsumer = ClientConfig::new()
        .set("bootstrap.servers", brokers)
        .set("group.id", CONSUMER_GROUP)
        .set("client.id", "reviews")
        // A new group starts at the oldest message, so deliveries from before
        // this service existed still count.
        .set("auto.offset.reset", "earliest")
        // Offsets are committed by hand, only after the database work is done.
        .set("enable.auto.commit", "false")
        .create()
        .map_err(|err| format!("create the Kafka consumer: {err}"))?;
    consumer
        .subscribe(&[ORDER_EVENTS_TOPIC])
        .map_err(|err| format!("subscribe to {ORDER_EVENTS_TOPIC}: {err}"))?;
    Ok(consumer)
}

/// Reads until `stop` turns true, then leaves the consumer group, so Kafka hands
/// the partitions to another copy at once instead of after the session timeout.
pub async fn run<S: Store>(
    consumer: StreamConsumer,
    store: Arc<S>,
    metrics: Arc<Metrics>,
    mut stop: watch::Receiver<bool>,
) {
    tracing::info!("reading order-events as consumer group reviews");
    loop {
        let message = tokio::select! {
            _ = stop.wait_for(|stopping| *stopping) => break,
            received = consumer.recv() => received,
        };
        let message = match message {
            Ok(message) => message,
            Err(err) => {
                tracing::warn!(error = %err, "Kafka read failed");
                // Avoid a busy loop while the broker is away.
                tokio::select! {
                    _ = stop.wait_for(|stopping| *stopping) => break,
                    _ = tokio::time::sleep(Duration::from_secs(1)) => continue,
                }
            }
        };

        let payload = message.payload().unwrap_or_default();
        if !handle_with_retry(&*store, &metrics, payload, message.offset(), &mut stop).await {
            // Stopping before the message was handled. It is not committed, so
            // the next consumer in the group reads it again.
            break;
        }
        if let Err(err) = consumer.commit_message(&message, CommitMode::Async) {
            tracing::warn!(offset = message.offset(), error = %err, "could not commit the offset, the event may be read again");
        }
    }

    consumer.unsubscribe();
    // Dropping the consumer closes it, which leaves the group. That waits on the
    // broker, so it runs off the async threads.
    let closed = tokio::task::spawn_blocking(move || drop(consumer)).await;
    if closed.is_err() {
        tracing::warn!("the Kafka consumer did not close cleanly");
    }
    tracing::info!("left consumer group reviews");
}

/// Returns false only when asked to stop before the message was handled.
async fn handle_with_retry<S: Store>(
    store: &S,
    metrics: &Metrics,
    payload: &[u8],
    offset: i64,
    stop: &mut watch::Receiver<bool>,
) -> bool {
    let mut wait = Duration::from_secs(1);
    loop {
        match events::handle_message(store, payload, Utc::now()).await {
            Ok(handled) => {
                metrics
                    .kafka_events
                    .with_label_values(&[handled.event_type.as_str(), handled.outcome.as_str()])
                    .inc();
                match handled.outcome {
                    Outcome::Applied => tracing::info!(
                        eventId = %handled.event_id,
                        orderId = handled.order_id.unwrap_or_default(),
                        "delivery recorded, its products can be reviewed"
                    ),
                    Outcome::Duplicate => {
                        tracing::info!(eventId = %handled.event_id, "skipped an event already handled")
                    }
                    Outcome::Invalid => tracing::error!(
                        offset,
                        eventId = %handled.event_id,
                        error = handled.problem.as_deref().unwrap_or(""),
                        "skipped an event that cannot be applied"
                    ),
                    Outcome::Ignored => {}
                }
                return true;
            }
            Err(err) => {
                tracing::error!(offset, error = %err, retryIn = format!("{}s", wait.as_secs()), "could not record a delivery, retrying");
                tokio::select! {
                    _ = stop.wait_for(|stopping| *stopping) => return false,
                    _ = tokio::time::sleep(wait) => {}
                }
                wait = (wait * 2).min(Duration::from_secs(30));
            }
        }
    }
}
