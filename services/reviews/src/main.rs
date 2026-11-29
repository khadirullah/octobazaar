//! The reviews service.
//!
//!   reviews           serve the API and read order-events
//!   reviews migrate   create or update the database tables, then exit

mod api;
mod auth;
mod config;
mod consumer;
mod events;
mod logging;
mod metrics;
mod rating;
mod review;
mod store;

use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use tokio::net::TcpListener;
use tokio::sync::watch;

use crate::api::App;
use crate::auth::Verifier;
use crate::metrics::Metrics;
use crate::store::PgStore;

/// How long running requests get to finish after SIGTERM. Kubernetes waits 30
/// seconds by default before it kills the pod, so this leaves room for the rest.
const REQUEST_GRACE: Duration = Duration::from_secs(15);

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("start the async runtime");

    let result = match args.first().map(String::as_str) {
        None => runtime.block_on(serve()),
        Some("migrate") => runtime.block_on(migrate()),
        Some(other) => Err(format!(
            "unknown command {other:?}, use no arguments to serve or \"migrate\""
        )),
    };

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(problem) => {
            // The logger may not be set up yet, so this line is written by hand in the same shape.
            let mut fields = serde_json::Map::new();
            fields.insert("message".into(), "reviews stopped with an error".into());
            fields.insert("error".into(), problem.into());
            println!(
                "{}",
                logging::json_line(tracing::Level::ERROR, chrono::Utc::now(), fields)
            );
            ExitCode::FAILURE
        }
    }
}

async fn migrate() -> Result<(), String> {
    let config = config::for_migrate(|name| std::env::var(name).ok())?;
    logging::init(config.log_level);

    let pool = store::open_pool(&config.database_url)?;
    // The migrations are compiled into the binary from the migrations folder.
    // sqlx takes a PostgreSQL lock first, so two copies started at once take turns.
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .map_err(|err| format!("migrate: {err}"))?;
    pool.close().await;
    tracing::info!("migrations up to date");
    Ok(())
}

async fn serve() -> Result<(), String> {
    let config = config::for_server(|name| std::env::var(name).ok())?;
    logging::init(config.log_level);

    let pool = store::open_pool(&config.database_url)?;
    let store = Arc::new(PgStore::new(pool.clone()));
    let metrics = Arc::new(Metrics::new());
    let app = App {
        store: store.clone(),
        verifier: Arc::new(Verifier::new(&config.jwt_secret)?),
        metrics: metrics.clone(),
    };

    let kafka = consumer::new_consumer(&config.kafka_brokers)?;
    let (stop_consumer, consumer_stopping) = watch::channel(false);
    let consumer_task = tokio::spawn(consumer::run(kafka, store, metrics, consumer_stopping));

    let listener = TcpListener::bind(("0.0.0.0", config.port))
        .await
        .map_err(|err| format!("listen on port {}: {err}", config.port))?;
    tracing::info!(port = config.port, "reviews listening");

    // 1. On SIGTERM, stop taking requests and let the running ones finish.
    let (shutdown_started, mut shutdown_seen) = watch::channel(false);
    let server = axum::serve(listener, api::router(app)).with_graceful_shutdown(async move {
        shutdown_signal().await;
        tracing::info!("shutting down");
        let _ = shutdown_started.send(true);
    });
    let server = tokio::spawn(async move { server.await });

    let served = tokio::select! {
        result = server => result,
        _ = async {
            let _ = shutdown_seen.wait_for(|started| *started).await;
            tokio::time::sleep(REQUEST_GRACE).await;
        } => {
            tracing::warn!("requests still running after 15 seconds, stopping anyway");
            Ok(Ok(()))
        }
    };

    // 2. Stop the consumer after the message in hand, and leave the consumer group.
    let _ = stop_consumer.send(true);
    let _ = consumer_task.await;
    pool.close().await;
    tracing::info!("reviews stopped");

    match served {
        Ok(Ok(())) => Ok(()),
        Ok(Err(err)) => Err(format!("HTTP server: {err}")),
        Err(err) => Err(format!("HTTP server task: {err}")),
    }
}

/// Kubernetes sends SIGTERM before it stops a pod. Ctrl+C sends SIGINT.
async fn shutdown_signal() {
    use tokio::signal::unix::{SignalKind, signal};
    let mut terminate = signal(SignalKind::terminate()).expect("listen for SIGTERM");
    let mut interrupt = signal(SignalKind::interrupt()).expect("listen for SIGINT");
    tokio::select! {
        _ = terminate.recv() => {}
        _ = interrupt.recv() => {}
    }
}
