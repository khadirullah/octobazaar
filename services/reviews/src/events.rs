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
