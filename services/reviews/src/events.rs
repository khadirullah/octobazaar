//! Reads order events. Only ORDER_DELIVERED matters here: it says which user
//! received which products in which order, and that is what lets a customer
//! write a review. The envelope is described in docs/events.md.

use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::Value;

use crate::store::StoreError;

pub const ORDER_EVENTS_TOPIC: &str = "order-events";
pub const CONSUMER_GROUP: &str = "reviews";
pub const ORDER_DELIVERED: &str = "ORDER_DELIVERED";

/// The outer shape of every message on every topic.
#[derive(Debug, Clone)]
pub struct Envelope {
    pub event_id: String,
    pub event_type: String,
    pub occurred_at: Option<DateTime<Utc>>,
    pub order_id: Option<i64>,
    pub data: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawEnvelope {
    #[serde(default)]
    event_id: String,
    #[serde(default, rename = "type")]
    event_type: String,
    #[serde(default)]
    occurred_at: Option<DateTime<Utc>>,
    #[serde(default)]
    order_id: Value,
    #[serde(default)]
    data: Value,
}

/// Checks the fields every consumer relies on.
pub fn parse_envelope(payload: &[u8]) -> Result<Envelope, String> {
    let raw: RawEnvelope = serde_json::from_slice(payload)
        .map_err(|err| format!("message is not a JSON event: {err}"))?;
    if raw.event_id.trim().is_empty() || raw.event_type.trim().is_empty() {
        return Err("event has no eventId or type".to_string());
    }
    Ok(Envelope {
        event_id: raw.event_id,
        event_type: raw.event_type,
        occurred_at: raw.occurred_at,
        order_id: flexible_id(&raw.order_id),
        data: raw.data,
    })
}

/// One product that reached one customer.
#[derive(Debug, Clone, PartialEq)]
pub struct DeliveredItem {
    pub product_id: String,
    pub name: String,
}

/// Everything a delivery adds: who got what, in which order, and when.
#[derive(Debug, Clone, PartialEq)]
pub struct Delivery {
    pub event_id: String,
    pub order_id: i64,
    pub user_id: String,
    pub delivered_at: DateTime<Utc>,
    pub items: Vec<DeliveredItem>,
}

/// Reads the part of an ORDER_DELIVERED snapshot this service needs. An event
/// with no user, no order id or no items can never be applied.
pub fn parse_delivery(envelope: &Envelope, now: DateTime<Utc>) -> Result<Delivery, String> {
    let data = &envelope.data;
    let order_id = flexible_id(data.get("orderId").unwrap_or(&Value::Null))
        .or(envelope.order_id)
        .ok_or("order event has no order id")?;
    let user_id = flexible_text(data.get("userId").unwrap_or(&Value::Null))
        .ok_or("order event has no userId")?;

    let mut items: Vec<DeliveredItem> = Vec::new();
    for item in data
        .get("items")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let Some(product_id) = item.get("productId").and_then(flexible_text) else {
            return Err("an item has no productId".to_string());
        };
        let name = item
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        // One order can list a product once per line. One row per product is enough.
        if !items.iter().any(|seen| seen.product_id == product_id) {
            items.push(DeliveredItem {
                name: if name.is_empty() {
                    product_id.clone()
                } else {
                    name.to_string()
                },
                product_id,
            });
        }
    }
    if items.is_empty() {
        return Err("order event has no items".to_string());
    }

    Ok(Delivery {
        event_id: envelope.event_id.clone(),
        order_id,
        user_id,
        delivered_at: envelope.occurred_at.unwrap_or(now),
        items,
    })
}

/// Reads an id sent either as a JSON number (42) or a string ("42").
fn flexible_id(value: &Value) -> Option<i64> {
    match value {
        Value::Number(number) => number.as_i64(),
        Value::String(text) => text.trim().parse().ok(),
        _ => None,
    }
    .filter(|id| *id > 0)
}

/// Reads a value sent either as a JSON string or a number, as text.
fn flexible_text(value: &Value) -> Option<String> {
    match value {
        Value::String(text) if !text.trim().is_empty() => Some(text.trim().to_string()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

/// What happened to one message. Each one is a value of the `result` label
/// on `reviews_kafka_events_total`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Applied,
    Duplicate,
    Ignored,
    Invalid,
}

impl Outcome {
    pub fn as_str(self) -> &'static str {
        match self {
            Outcome::Applied => "applied",
            Outcome::Duplicate => "duplicate",
            Outcome::Ignored => "ignored",
            Outcome::Invalid => "invalid",
        }
    }
}

/// The one database call the consumer needs. Tests pass a fake.
pub trait DeliveryStore: Send + Sync {
    /// Saves the delivery and its event id in one transaction. Returns false
    /// when the event id was saved before, so a repeat changes nothing.
    fn record_delivery(
        &self,
        delivery: &Delivery,
    ) -> impl Future<Output = Result<bool, StoreError>> + Send;
}

/// The result of one message: the event type for the metric label and what
/// happened. An error means the database failed and the message must be retried.
pub struct Handled {
    pub event_type: String,
    pub event_id: String,
    pub order_id: Option<i64>,
    pub outcome: Outcome,
    pub problem: Option<String>,
}

pub async fn handle_message<S: DeliveryStore>(
    store: &S,
    payload: &[u8],
    now: DateTime<Utc>,
) -> Result<Handled, StoreError> {
    let envelope = match parse_envelope(payload) {
        Ok(envelope) => envelope,
        Err(problem) => {
            return Ok(Handled {
                event_type: "unknown".into(),
                event_id: String::new(),
                order_id: None,
                outcome: Outcome::Invalid,
                problem: Some(problem),
            });
        }
    };
    let mut handled = Handled {
        event_type: envelope.event_type.clone(),
        event_id: envelope.event_id.clone(),
        order_id: envelope.order_id,
        outcome: Outcome::Ignored,
        problem: None,
    };
    if envelope.event_type != ORDER_DELIVERED {
        return Ok(handled);
    }

    let delivery = match parse_delivery(&envelope, now) {
        Ok(delivery) => delivery,
        Err(problem) => {
            handled.outcome = Outcome::Invalid;
            handled.problem = Some(problem);
            return Ok(handled);
        }
    };
    handled.order_id = Some(delivery.order_id);
    handled.outcome = if store.record_delivery(&delivery).await? {
        Outcome::Applied
    } else {
        Outcome::Duplicate
    };
    Ok(handled)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::collections::HashSet;
    use std::sync::Mutex;

    /// Keeps event ids like the processed_events table, and can pretend the database is down.
    #[derive(Default)]
    struct FakeStore {
        seen: Mutex<HashSet<String>>,
        deliveries: Mutex<Vec<Delivery>>,
        down: bool,
    }

    impl DeliveryStore for FakeStore {
        async fn record_delivery(&self, delivery: &Delivery) -> Result<bool, StoreError> {
            if self.down {
                return Err(StoreError::Database("connection refused".into()));
            }
            if !self.seen.lock().unwrap().insert(delivery.event_id.clone()) {
                return Ok(false);
            }
            self.deliveries.lock().unwrap().push(delivery.clone());
            Ok(true)
        }
    }

    fn delivered(event_id: &str) -> Vec<u8> {
        json!({
            "eventId": event_id,
            "type": "ORDER_DELIVERED",
            "occurredAt": "2026-11-28T10:15:00Z",
            "orderId": 42,
            "data": {
                "orderId": 42,
                "userId": "7",
                "status": "DELIVERED",
                "items": [
                    {"productId": "MOB-1001", "name": "Zentro Nova 5G", "quantity": 1, "unitPricePaise": 2499900},
                    {"productId": "FAS-3001", "name": "Men Cotton Kurta", "quantity": 2, "unitPricePaise": 79900}
                ]
            }
        })
        .to_string()
        .into_bytes()
    }

    fn now() -> DateTime<Utc> {
        "2026-11-29T00:00:00Z".parse().unwrap()
    }

    #[tokio::test]
    async fn a_delivery_records_every_product_for_the_user() {
        let store = FakeStore::default();
        let handled = handle_message(&store, &delivered("e-1"), now())
            .await
            .unwrap();
        assert_eq!(handled.outcome, Outcome::Applied);
        assert_eq!(handled.event_type, "ORDER_DELIVERED");
        assert_eq!(handled.order_id, Some(42));

        let deliveries = store.deliveries.lock().unwrap();
        assert_eq!(deliveries.len(), 1);
        let delivery = &deliveries[0];
        assert_eq!(delivery.user_id, "7");
        assert_eq!(delivery.order_id, 42);
        assert_eq!(
            delivery.delivered_at,
            "2026-11-28T10:15:00Z".parse::<DateTime<Utc>>().unwrap()
        );
        let ids: Vec<_> = delivery
            .items
            .iter()
            .map(|item| item.product_id.as_str())
            .collect();
        assert_eq!(ids, ["MOB-1001", "FAS-3001"]);
        assert_eq!(delivery.items[0].name, "Zentro Nova 5G");
    }

    #[tokio::test]
    async fn the_same_event_twice_is_skipped() {
        let store = FakeStore::default();
        assert_eq!(
            handle_message(&store, &delivered("e-1"), now())
                .await
                .unwrap()
                .outcome,
            Outcome::Applied
        );
        assert_eq!(
            handle_message(&store, &delivered("e-1"), now())
                .await
                .unwrap()
                .outcome,
            Outcome::Duplicate
        );
        assert_eq!(
            handle_message(&store, &delivered("e-2"), now())
                .await
                .unwrap()
                .outcome,
            Outcome::Applied
        );
        assert_eq!(store.deliveries.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn other_order_events_are_ignored_without_touching_the_database() {
        let store = FakeStore {
            down: true,
            ..Default::default()
        };
        let payload =
            json!({"eventId": "e-3", "type": "ORDER_PAID", "orderId": 42, "data": {}}).to_string();
        let handled = handle_message(&store, payload.as_bytes(), now())
            .await
            .unwrap();
        assert_eq!(handled.outcome, Outcome::Ignored);
        assert_eq!(handled.event_type, "ORDER_PAID");
    }

    #[tokio::test]
    async fn messages_that_can_never_work_are_invalid() {
        let store = FakeStore::default();
        let not_json = handle_message(&store, b"hello", now()).await.unwrap();
        assert_eq!(not_json.outcome, Outcome::Invalid);
        assert_eq!(not_json.event_type, "unknown");

        let no_id = json!({"type": "ORDER_DELIVERED", "data": {}}).to_string();
        assert_eq!(
            handle_message(&store, no_id.as_bytes(), now())
                .await
                .unwrap()
                .outcome,
            Outcome::Invalid
        );

        for data in [
            json!({"orderId": 42, "items": [{"productId": "MOB-1001"}]}),
            json!({"orderId": 42, "userId": "7", "items": []}),
            json!({"orderId": 42, "userId": "7", "items": [{"name": "No id"}]}),
            json!({"userId": "7", "items": [{"productId": "MOB-1001"}]}),
        ] {
            let payload =
                json!({"eventId": "e-4", "type": "ORDER_DELIVERED", "data": data}).to_string();
            let handled = handle_message(&store, payload.as_bytes(), now())
                .await
                .unwrap();
            assert_eq!(handled.outcome, Outcome::Invalid, "for {data}");
            assert!(handled.problem.is_some());
        }
        assert!(store.deliveries.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_database_error_is_returned_so_the_message_is_retried() {
        let store = FakeStore {
            down: true,
            ..Default::default()
        };
        assert!(
            handle_message(&store, &delivered("e-5"), now())
                .await
                .is_err()
        );
    }

    #[test]
    fn ids_may_be_numbers_or_strings_and_repeated_products_count_once() {
        let envelope = parse_envelope(
            json!({
                "eventId": "e-6", "type": "ORDER_DELIVERED", "orderId": "43",
                "data": {"userId": 7, "items": [
                    {"productId": "TV-2001", "name": "Vistara 43"},
                    {"productId": "TV-2001", "name": "Vistara 43"},
                    {"productId": "MOB-1002"}
                ]}
            })
            .to_string()
            .as_bytes(),
        )
        .unwrap();
        let delivery = parse_delivery(&envelope, now()).unwrap();
        assert_eq!(delivery.order_id, 43);
        assert_eq!(delivery.user_id, "7");
        assert_eq!(delivery.items.len(), 2);
        // A missing name falls back to the id, and a missing time to now.
        assert_eq!(delivery.items[1].name, "MOB-1002");
        assert_eq!(delivery.delivered_at, now());
    }
}
