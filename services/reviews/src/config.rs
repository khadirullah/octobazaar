//! Every setting comes from an environment variable, so the same binary runs on
//! a laptop and in a cluster without changes.

use tracing::Level;

pub const DEFAULT_PORT: u16 = 8007;

#[derive(Debug, Clone)]
pub struct Config {
    pub port: u16,
    pub database_url: String,
    pub kafka_brokers: String,
    pub jwt_secret: String,
    pub log_level: Level,
}

/// Reads only what the migrate command needs, which is the database.
pub fn for_migrate(env: impl Fn(&str) -> Option<String>) -> Result<Config, String> {
    let database_url = non_empty(&env, "DB_URL").ok_or("missing environment variable DB_URL")?;
    Ok(Config {
        port: DEFAULT_PORT,
        database_url,
        kafka_brokers: String::new(),
        jwt_secret: String::new(),
        log_level: log_level(env("LOG_LEVEL").as_deref()),
    })
}

/// Reads everything the HTTP server and the Kafka consumer need.
pub fn for_server(env: impl Fn(&str) -> Option<String>) -> Result<Config, String> {
    let mut config = for_migrate(&env)?;

    if let Some(port) = non_empty(&env, "PORT") {
        config.port = port
            .parse()
            .map_err(|_| format!("PORT must be a port number, got {port:?}"))?;
    }

    let brokers =
        non_empty(&env, "KAFKA_BROKERS").ok_or("missing environment variable KAFKA_BROKERS")?;
    // "a:9092, b:9092" becomes "a:9092,b:9092", the form librdkafka expects.
    config.kafka_brokers = brokers
        .split(',')
        .map(str::trim)
        .filter(|broker| !broker.is_empty())
        .collect::<Vec<_>>()
        .join(",");

    config.jwt_secret = env("JWT_SECRET").unwrap_or_default();
    if config.jwt_secret.len() < 32 {
        return Err(
            "JWT_SECRET must be at least 32 characters, the same value the users service uses"
                .into(),
        );
    }

    Ok(config)
}

fn non_empty(env: &impl Fn(&str) -> Option<String>, name: &str) -> Option<String> {
    env(name)
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn log_level(text: Option<&str>) -> Level {
    match text.map(str::to_ascii_lowercase).as_deref() {
        Some("debug") => Level::DEBUG,
        Some("warn" | "warning") => Level::WARN,
        Some("error") => Level::ERROR,
        _ => Level::INFO,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env_of(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |name| map.get(name).cloned()
    }

    const SECRET: &str = "test-secret-that-is-at-least-32-characters";

    #[test]
    fn migrate_needs_only_the_database() {
        let config = for_migrate(env_of(&[("DB_URL", "postgres://x")])).unwrap();
        assert_eq!(config.database_url, "postgres://x");
        assert!(for_migrate(env_of(&[])).is_err());
    }

    #[test]
    fn server_reads_every_setting_with_defaults() {
        let config = for_server(env_of(&[
            ("DB_URL", "postgres://x"),
            ("KAFKA_BROKERS", " a:9092 , b:9092 ,"),
            ("JWT_SECRET", SECRET),
        ]))
        .unwrap();
        assert_eq!(config.port, 8007);
        assert_eq!(config.kafka_brokers, "a:9092,b:9092");
        assert_eq!(config.log_level, Level::INFO);

        let config = for_server(env_of(&[
            ("DB_URL", "postgres://x"),
            ("KAFKA_BROKERS", "k:9092"),
            ("JWT_SECRET", SECRET),
            ("PORT", "9000"),
            ("LOG_LEVEL", "DEBUG"),
        ]))
        .unwrap();
        assert_eq!(config.port, 9000);
        assert_eq!(config.log_level, Level::DEBUG);
    }

    #[test]
    fn server_refuses_a_short_secret_a_bad_port_or_no_brokers() {
        let base = [("DB_URL", "postgres://x"), ("KAFKA_BROKERS", "k:9092")];
        assert!(for_server(env_of(&[base[0], base[1], ("JWT_SECRET", "short")])).is_err());
        assert!(
            for_server(env_of(&[
                base[0],
                base[1],
                ("JWT_SECRET", SECRET),
                ("PORT", "web")
            ]))
            .is_err()
        );
        assert!(for_server(env_of(&[base[0], ("JWT_SECRET", SECRET)])).is_err());
    }
}
