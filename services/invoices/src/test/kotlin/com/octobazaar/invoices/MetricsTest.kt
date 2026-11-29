package com.octobazaar.invoices

import org.junit.jupiter.api.Test
import kotlin.test.assertContains

class MetricsTest {
    @Test
    fun `event and document counters use the invoices names`() {
        Metrics(null).use { metrics ->
            metrics.kafkaEvent("ORDER_PAID", Outcome.APPLIED)
            metrics.kafkaEvent("ORDER_PAID", Outcome.DUPLICATE)
            metrics.kafkaEvent("ORDER_CREATED", Outcome.IGNORED)
            metrics.issued(DocumentKind.CREDIT_NOTE)
            val text = metrics.render()
            assertContains(text, """invoices_kafka_events_total{result="applied",service="invoices",type="ORDER_PAID"} 1.0""")
            assertContains(text, """invoices_kafka_events_total{result="duplicate",service="invoices",type="ORDER_PAID"} 1.0""")
            assertContains(text, """invoices_kafka_events_total{result="ignored",service="invoices",type="ORDER_CREATED"} 1.0""")
            assertContains(text, """invoices_documents_issued_total{kind="CREDIT_NOTE",service="invoices"} 1.0""")
            assertContains(text, """process_cpu_usage{service="invoices"}""")
        }
    }
}
