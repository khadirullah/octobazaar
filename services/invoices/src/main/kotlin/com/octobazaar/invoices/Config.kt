package com.octobazaar.invoices

import java.nio.file.Path

// Every setting comes from an environment variable, so the same jar runs on a
// laptop and in a cluster without changes.

const val DEFAULT_PORT = 8008

data class Config(
    val port: Int,
    val dbUrl: String,
    val dbUser: String,
    val dbPassword: String,
    val kafkaBrokers: String,
    val jwtSecret: String,
    val invoiceDir: Path,
    val logLevel: String,
)

class ConfigException(message: String) : RuntimeException(message)

/** Reads only what the migrate command needs, which is the database. */
fun configForMigrate(env: (String) -> String?): Config {
    return Config(
        port = DEFAULT_PORT,
        dbUrl = required(env, "DB_URL"),
        dbUser = required(env, "DB_USER"),
        dbPassword = env("DB_PASSWORD") ?: "",
        kafkaBrokers = "",
        jwtSecret = "",
        invoiceDir = Path.of("."),
        logLevel = logLevel(env("LOG_LEVEL")),
    )
}

/** Reads everything the HTTP server and the Kafka consumer need. */
fun configForServer(env: (String) -> String?): Config {
    val base = configForMigrate(env)

    val portText = nonEmpty(env, "PORT")
    val port = if (portText == null) {
        DEFAULT_PORT
    } else {
        portText.toIntOrNull()?.takeIf { it in 1..65535 }
            ?: throw ConfigException("PORT must be a port number, got \"$portText\"")
    }

    // "a:9092, b:9092" becomes "a:9092,b:9092".
    val brokers = required(env, "KAFKA_BROKERS")
        .split(',')
        .map { it.trim() }
        .filter { it.isNotEmpty() }
        .joinToString(",")

    val secret = env("JWT_SECRET") ?: ""
    if (secret.length < 32) {
        throw ConfigException("JWT_SECRET must be at least 32 characters, the same value the users service uses")
    }

    return base.copy(
        port = port,
        kafkaBrokers = brokers,
        jwtSecret = secret,
        invoiceDir = Path.of(required(env, "INVOICE_DIR")).toAbsolutePath().normalize(),
    )
}

private fun nonEmpty(env: (String) -> String?, name: String): String? =
    env(name)?.trim()?.takeIf { it.isNotEmpty() }

private fun required(env: (String) -> String?, name: String): String =
    nonEmpty(env, name) ?: throw ConfigException("missing environment variable $name")

private fun logLevel(text: String?): String =
    when (text?.trim()?.lowercase()) {
        "debug" -> "debug"
        "warn", "warning" -> "warn"
        "error" -> "error"
        else -> "info"
    }
