package com.octobazaar.invoices

import io.micrometer.core.instrument.Counter
import io.micrometer.core.instrument.Gauge
import io.micrometer.core.instrument.Timer
import io.micrometer.core.instrument.binder.jvm.ClassLoaderMetrics
import io.micrometer.core.instrument.binder.jvm.JvmGcMetrics
import io.micrometer.core.instrument.binder.jvm.JvmMemoryMetrics
import io.micrometer.core.instrument.binder.jvm.JvmThreadMetrics
import io.micrometer.core.instrument.binder.system.FileDescriptorMetrics
import io.micrometer.core.instrument.binder.system.ProcessorMetrics
import io.micrometer.core.instrument.binder.system.UptimeMetrics
import io.micrometer.prometheusmetrics.PrometheusConfig
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry
import java.time.Duration

/**
 * Prometheus metrics. Every metric carries `service="invoices"`, like the
 * metrics of the other services. The HTTP metrics use the same names as
 * reviews and shipping.
 */
class Metrics(files: InvoiceFiles?) : AutoCloseable {
    val registry = PrometheusMeterRegistry(PrometheusConfig.DEFAULT)
    private val gcMetrics = JvmGcMetrics()

    init {
        registry.config().commonTags("service", "invoices")

        // Heap, garbage collection, threads, CPU and open files of the JVM. The
        // heap numbers show how the JVM sized itself inside a memory limit.
        JvmMemoryMetrics().bindTo(registry)
        gcMetrics.bindTo(registry)
        JvmThreadMetrics().bindTo(registry)
        ClassLoaderMetrics().bindTo(registry)
        ProcessorMetrics().bindTo(registry)
        UptimeMetrics().bindTo(registry)
        FileDescriptorMetrics().bindTo(registry)

        if (files != null) {
            Gauge.builder("invoices.dir.free", files) { it.freeBytes().toDouble() }
                .description("Free space on the volume that holds INVOICE_DIR, -1 when it cannot be read")
                .baseUnit("bytes")
                .register(registry)
        }
    }

    fun request(method: String, route: String, status: Int, elapsed: Duration) {
        Counter.builder("http.requests")
            .description("HTTP requests handled, by method, route and status code")
            .tags("method", method, "route", route, "status", status.toString())
            .register(registry)
            .increment()
        Timer.builder("http.request.duration")
            .description("Time spent handling HTTP requests")
            .tags("method", method, "route", route)
            .serviceLevelObjectives(*BUCKETS)
            .register(registry)
            .record(elapsed)
    }

    fun kafkaEvent(type: String, outcome: Outcome) {
        Counter.builder("invoices.kafka.events")
            .description("Order events read from Kafka, by type and result")
            .tags("type", type, "result", outcome.label)
            .register(registry)
            .increment()
    }

    fun issued(kind: DocumentKind) {
        Counter.builder("invoices.documents.issued")
            .description("Invoices and credit notes made")
            .tags("kind", kind.name)
            .register(registry)
            .increment()
    }

    fun downloaded(kind: DocumentKind) {
        Counter.builder("invoices.downloads")
            .description("PDFs downloaded by customers and staff")
            .tags("kind", kind.name)
            .register(registry)
            .increment()
    }

    /** `missing` when the PDF is gone from the folder, `checksum` when it changed. */
    fun fileError(problem: String) {
        Counter.builder("invoices.file.errors")
            .description("Downloads that failed because the PDF is missing or changed")
            .tags("problem", problem)
            .register(registry)
            .increment()
    }

    /** The text Prometheus reads from GET /metrics. */
    fun render(): String = registry.scrape()

    override fun close() {
        gcMetrics.close()
        registry.close()
    }

    private companion object {
        val BUCKETS = listOf(0.01, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5)
            .map { Duration.ofMillis((it * 1000).toLong()) }
            .toTypedArray()
    }
}
