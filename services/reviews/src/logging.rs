//! Logs one JSON object per line on stdout, in the same shape as the other
//! services: time, level, service, message, then the fields of the event.
//!
//! {"time":"2026-11-29T10:15:00.123Z","level":"info","service":"reviews","message":"review created","reviewId":12}

use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::{Map, Value};
use tracing::field::{Field, Visit};
use tracing::{Event, Level, Subscriber};
use tracing_subscriber::filter::Targets;
use tracing_subscriber::fmt::format::Writer;
use tracing_subscriber::fmt::{FmtContext, FormatEvent, FormatFields};
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::registry::LookupSpan;
use tracing_subscriber::util::SubscriberInitExt;

/// Logs this service's own lines from `level` up, and only warnings and errors
/// from the libraries it uses, such as sqlx.
pub fn init(level: Level) {
    let filter = Targets::new()
        .with_target("reviews", level)
        .with_default(Level::WARN);
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::fmt::layer()
                .event_format(JsonLines)
                .with_writer(std::io::stdout),
        )
        .with(filter)
        .init();
}

struct JsonLines;

impl<S, N> FormatEvent<S, N> for JsonLines
where
    S: Subscriber + for<'a> LookupSpan<'a>,
    N: for<'a> FormatFields<'a> + 'static,
{
    fn format_event(
        &self,
        _ctx: &FmtContext<'_, S, N>,
        mut writer: Writer<'_>,
        event: &Event<'_>,
    ) -> std::fmt::Result {
        let mut fields = FieldCollector::default();
        event.record(&mut fields);
        writeln!(
            writer,
            "{}",
            json_line(*event.metadata().level(), Utc::now(), fields.0)
        )
    }
}

/// Builds one log line. Kept apart from the tracing types so it can be tested.
pub fn json_line(level: Level, time: DateTime<Utc>, mut fields: Map<String, Value>) -> String {
    let mut line = Map::new();
    line.insert(
        "time".into(),
        time.to_rfc3339_opts(SecondsFormat::Millis, true).into(),
    );
    line.insert("level".into(), level.as_str().to_ascii_lowercase().into());
    line.insert("service".into(), "reviews".into());
    line.insert(
        "message".into(),
        fields
            .remove("message")
            .unwrap_or(Value::String(String::new())),
    );
    line.extend(fields);
    Value::Object(line).to_string()
}

#[derive(Default)]
struct FieldCollector(Map<String, Value>);

impl Visit for FieldCollector {
    fn record_str(&mut self, field: &Field, value: &str) {
        self.0.insert(field.name().into(), value.into());
    }

    fn record_i64(&mut self, field: &Field, value: i64) {
        self.0.insert(field.name().into(), value.into());
    }

    fn record_u64(&mut self, field: &Field, value: u64) {
        self.0.insert(field.name().into(), value.into());
    }

    fn record_bool(&mut self, field: &Field, value: bool) {
        self.0.insert(field.name().into(), value.into());
    }

    fn record_f64(&mut self, field: &Field, value: f64) {
        self.0.insert(field.name().into(), value.into());
    }

    fn record_error(&mut self, field: &Field, value: &(dyn std::error::Error + 'static)) {
        self.0.insert(field.name().into(), value.to_string().into());
    }

    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        self.0
            .insert(field.name().into(), format!("{value:?}").into());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_line_has_the_shared_fields_first_then_the_event_fields() {
        let time: DateTime<Utc> = "2026-11-29T10:15:00.123456Z".parse().unwrap();
        let fields = json!({"message": "review created", "reviewId": 12, "productId": "MOB-1001"});
        let line = json_line(Level::INFO, time, fields.as_object().unwrap().clone());
        assert!(line.starts_with(r#"{"time":"2026-11-29T10:15:00.123Z","level":"info","service":"reviews","message":"review created""#), "{line}");

        let parsed: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(parsed["reviewId"], 12);
        assert_eq!(parsed["productId"], "MOB-1001");
        assert!(!line.contains('\n'));
    }

    #[test]
    fn levels_are_lower_case() {
        let line = json_line(Level::WARN, Utc::now(), Map::new());
        let parsed: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(parsed["level"], "warn");
        assert_eq!(parsed["message"], "");
    }
}
