package com.octobazaar.invoices

// The invoices service.
//
//   java -jar invoices.jar           serve the API and read order-events
//   java -jar invoices.jar migrate   create or update the database tables, then exit

import io.ktor.server.cio.CIO
import io.ktor.server.engine.embeddedServer
import kotlinx.serialization.json.JsonPrimitive
import org.flywaydb.core.Flyway
import org.slf4j.LoggerFactory
import java.time.Duration
import java.time.Instant
import kotlin.system.exitProcess

private val log = LoggerFactory.getLogger("com.octobazaar.invoices.Main")

/**
 * How long running requests get to finish after SIGTERM. Kubernetes waits 30
 * seconds by default before it kills the pod, so this leaves room for the rest.
 */
private val REQUEST_GRACE: Duration = Duration.ofSeconds(15)

/** How long the consumer gets to finish the event in hand and leave the group. */
private val CONSUMER_GRACE: Duration = Duration.ofSeconds(10)

fun main(args: Array<String>) {
    // Ktor would add its own shutdown hook. This service runs one that stops
    // everything in order, below.
    System.setProperty("io.ktor.server.engine.ShutdownHook", "false")

    try {
        when (args.firstOrNull()) {
            null -> serve()
            "migrate" -> migrate()
            else -> throw ConfigException("unknown command \"${args.first()}\", use no arguments to serve or \"migrate\"")
        }
    } catch (problem: Exception) {
        // The logger may not be set up yet, so this line is written by hand in the same shape.
        val fields = mapOf("error" to JsonPrimitive(problem.message ?: problem.javaClass.name))
        println(jsonLine("error", Instant.now(), "invoices stopped with an error", fields))
        exitProcess(1)
    }
}

private fun migrate() {
    val config = configForMigrate(System::getenv)
    setLogLevel(config.logLevel)
    // Flyway takes a PostgreSQL lock first, so two copies started at once take turns.
    val result = Flyway.configure()
        .dataSource(config.dbUrl, config.dbUser, config.dbPassword)
        .locations("classpath:db/migration")
        .load()
        .migrate()
    log.atInfo()
        .addKeyValue("applied", result.migrationsExecuted)
        .addKeyValue("version", result.targetSchemaVersion ?: result.initialSchemaVersion)
        .log("migrations up to date")
}

private fun serve() {
    val config = configForServer(System::getenv)
    setLogLevel(config.logLevel)

    val files = InvoiceFiles(config.invoiceDir)
    files.problem()?.let { problem ->
        log.atWarn().addKeyValue("problem", problem).log("INVOICE_DIR is not ready, /health/ready answers 503 until it is")
    }

    val pool = openPool(config)
    val store = PgStore(pool)
    val metrics = Metrics(files)
    val app = AppContext(store, files, TokenChecker(config.jwtSecret), metrics)
    val consumer = OrderEventConsumer(config.kafkaBrokers, Issuer(store, files), metrics)

    val server = embeddedServer(CIO, port = config.port, host = "0.0.0.0") { invoicesApi(app) }

    Runtime.getRuntime().addShutdownHook(
        Thread({
            log.info("shutting down")
            // 1. Stop taking requests and let the running ones finish.
            server.stop(gracePeriodMillis = 500, timeoutMillis = REQUEST_GRACE.toMillis())
            // 2. Stop the consumer after the event in hand, and leave the consumer group.
            consumer.stop(CONSUMER_GRACE)
            pool.close()
            metrics.close()
            log.info("invoices stopped")
        }, "shutdown"),
    )

    consumer.start()
    server.start(wait = false)
    log.atInfo()
        .addKeyValue("port", config.port)
        .addKeyValue("invoiceDir", files.root.toString())
        .log("invoices listening")
}
