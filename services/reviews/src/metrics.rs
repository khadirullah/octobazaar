//! Prometheus metrics. Every metric carries `service="reviews"`, like the
//! metrics of the other services.

use std::collections::HashMap;

use prometheus::{
    Encoder, HistogramOpts, HistogramVec, IntCounterVec, Opts, Registry, TextEncoder,
};

pub struct Metrics {
    registry: Registry,
    pub requests: IntCounterVec,
    pub duration: HistogramVec,
    pub kafka_events: IntCounterVec,
    pub written: IntCounterVec,
    pub moderated: IntCounterVec,
}

impl Metrics {
    pub fn new() -> Self {
        let labels = HashMap::from([("service".to_string(), "reviews".to_string())]);
        let registry =
            Registry::new_custom(None, Some(labels)).expect("the service label is valid");

        let requests = IntCounterVec::new(
            Opts::new(
                "http_requests_total",
                "HTTP requests handled, by method, route and status code",
            ),
            &["method", "route", "status"],
        )
        .expect("valid metric");
        let duration = HistogramVec::new(
            HistogramOpts::new(
                "http_request_duration_seconds",
                "Time spent handling HTTP requests",
            )
            .buckets(vec![0.01, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5]),
            &["method", "route"],
        )
        .expect("valid metric");
        let kafka_events = IntCounterVec::new(
            Opts::new(
                "reviews_kafka_events_total",
                "Order events read from Kafka, by type and result",
            ),
            &["type", "result"],
        )
        .expect("valid metric");
        let written = IntCounterVec::new(
            Opts::new(
                "reviews_written_total",
                "Reviews created, edited or deleted by customers",
            ),
            &["action"],
        )
        .expect("valid metric");
        let moderated = IntCounterVec::new(
            Opts::new(
                "reviews_moderated_total",
                "Reviews hidden or shown again by staff",
            ),
            &["action"],
        )
        .expect("valid metric");

        for collector in [&requests, &kafka_events, &written, &moderated] {
            registry
                .register(Box::new(collector.clone()))
                .expect("metric names are unique");
        }
        registry
            .register(Box::new(duration.clone()))
            .expect("metric names are unique");

        // CPU, memory and open files of this process, like the Go and Python services show.
        #[cfg(target_os = "linux")]
        registry
            .register(Box::new(
                prometheus::process_collector::ProcessCollector::for_self(),
            ))
            .expect("process metrics register once");

        Metrics {
            registry,
            requests,
            duration,
            kafka_events,
            written,
            moderated,
        }
    }

    /// The text Prometheus reads from GET /metrics.
    pub fn render(&self) -> String {
        let mut buffer = Vec::new();
        TextEncoder::new()
            .encode(&self.registry.gather(), &mut buffer)
            .expect("the text encoder writes to memory");
        String::from_utf8(buffer).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_metric_carries_the_service_label() {
        let metrics = Metrics::new();
        metrics
            .requests
            .with_label_values(&["GET", "/health/live", "200"])
            .inc();
        metrics
            .kafka_events
            .with_label_values(&["ORDER_DELIVERED", "applied"])
            .inc();
        metrics.written.with_label_values(&["created"]).inc();
        metrics.moderated.with_label_values(&["hidden"]).inc();
        metrics
            .duration
            .with_label_values(&["GET", "/health/live"])
            .observe(0.002);

        let text = metrics.render();
        assert!(text.contains(r#"http_requests_total{method="GET",route="/health/live",status="200",service="reviews"} 1"#), "{text}");
        assert!(text.contains(r#"reviews_kafka_events_total{result="applied",type="ORDER_DELIVERED",service="reviews"} 1"#));
        assert!(text.contains(r#"reviews_written_total{action="created",service="reviews"} 1"#));
        assert!(text.contains(r#"reviews_moderated_total{action="hidden",service="reviews"} 1"#));
        assert!(text.contains("http_request_duration_seconds_bucket"));
        assert!(text.contains(r#"process_resident_memory_bytes{service="reviews"}"#));
    }
}
