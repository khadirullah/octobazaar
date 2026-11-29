package com.octobazaar.invoices

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Test
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class LoggingTest {
    @Test
    fun `a line has the shared fields first, then the event fields`() {
        val line = jsonLine(
            "INFO",
            Instant.parse("2026-11-29T10:15:00.123456Z"),
            "invoice made",
            mapOf("orderId" to JsonPrimitive(42), "number" to JsonPrimitive("INV-2026-000042")),
        )
        assertTrue(
            line.startsWith("""{"time":"2026-11-29T10:15:00.123Z","level":"info","service":"invoices","message":"invoice made""""),
            line,
        )
        val parsed = Json.parseToJsonElement(line).jsonObject
        assertEquals("42", parsed.getValue("orderId").jsonPrimitive.content)
        assertEquals("INV-2026-000042", parsed.getValue("number").jsonPrimitive.content)
        assertFalse(line.contains('\n'))
    }

    @Test
    fun `an event field cannot replace a shared field`() {
        val line = jsonLine("WARN", Instant.EPOCH, null, mapOf("service" to JsonPrimitive("other")))
        val parsed = Json.parseToJsonElement(line).jsonObject
        assertEquals("invoices", parsed.getValue("service").jsonPrimitive.content)
        assertEquals("warn", parsed.getValue("level").jsonPrimitive.content)
        assertEquals("", parsed.getValue("message").jsonPrimitive.content)
    }
}
