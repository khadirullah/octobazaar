package com.octobazaar.invoices

import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertNull

class EventsTest {
    @Test
    fun `reads the envelope and the order snapshot`() {
        val envelope = parseEnvelope(orderEvent("ORDER_PAID", "e-1"))
        assertEquals("e-1", envelope.eventId)
        assertEquals("ORDER_PAID", envelope.type)
        assertEquals(Instant.parse("2026-11-28T10:15:00Z"), envelope.occurredAt)
        assertEquals(42L, envelope.orderId)

        val order = parseOrder(envelope)
        assertEquals(42L, order.orderId)
        assertEquals("7", order.userId)
        assertEquals("Demo Customer", order.customerName)
        assertEquals(2, order.items.size)
        assertEquals(OrderLine("FAS-3001", "Men Cotton Kurta", 2, 79_900), order.items[1])
        assertEquals(159_800, order.items[1].lineTotalPaise)
        assertEquals(2_659_700, order.subtotalPaise)
        assertEquals(0, order.shippingPaise)
        assertEquals("Demo City", order.shippingAddress?.city)
    }

    @Test
    fun `shipping is the total minus the items`() {
        val payload = """
            {"eventId": "e-2", "type": "ORDER_PAID", "orderId": "43",
             "data": {"userId": 9, "totalPaise": 44800,
                      "items": [{"productId": "FAS-3002", "quantity": 1, "unitPricePaise": 39900}]}}
        """.toByteArray()
        val envelope = parseEnvelope(payload)
        assertNull(envelope.occurredAt)
        val order = parseOrder(envelope)
        // The id may come as a string or a number, and the order id falls back to the envelope.
        assertEquals(43L, order.orderId)
        assertEquals("9", order.userId)
        assertEquals(4_900, order.shippingPaise)
        // A missing name falls back to the product id, a missing address stays null.
        assertEquals("FAS-3002", order.items[0].name)
        assertNull(order.shippingAddress)
    }

    @Test
    fun `messages that can never work are refused with a reason`() {
        assertThrows<InvalidEvent> { parseEnvelope("hello".toByteArray()) }
        assertThrows<InvalidEvent> { parseEnvelope("[1, 2]".toByteArray()) }
        assertThrows<InvalidEvent> { parseEnvelope("""{"type": "ORDER_PAID"}""".toByteArray()) }
        assertThrows<InvalidEvent> {
            parseEnvelope("""{"eventId": "e", "type": "ORDER_PAID", "occurredAt": "yesterday"}""".toByteArray())
        }

        val broken = listOf(
            """{"orderId": 42, "totalPaise": 100, "items": [{"productId": "A", "quantity": 1, "unitPricePaise": 100}]}""",
            """{"orderId": 42, "userId": "7", "items": [{"productId": "A", "quantity": 1, "unitPricePaise": 100}]}""",
            """{"orderId": 42, "userId": "7", "totalPaise": 100, "items": []}""",
            """{"orderId": 42, "userId": "7", "totalPaise": 100, "items": [{"quantity": 1, "unitPricePaise": 100}]}""",
            """{"orderId": 42, "userId": "7", "totalPaise": 100, "items": [{"productId": "A", "quantity": 0, "unitPricePaise": 100}]}""",
            """{"orderId": 42, "userId": "7", "totalPaise": 100, "items": [{"productId": "A", "quantity": 1, "unitPricePaise": "100"}]}""",
            """{"orderId": 42, "userId": "7", "totalPaise": 50, "items": [{"productId": "A", "quantity": 1, "unitPricePaise": 100}]}""",
            """{"orderId": 42, "userId": "7", "totalPaise": -5, "items": [{"productId": "A", "quantity": 1, "unitPricePaise": 0}]}""",
            """{"userId": "7", "totalPaise": 100, "items": [{"productId": "A", "quantity": 1, "unitPricePaise": 100}]}""",
        )
        for (data in broken) {
            val envelope = parseEnvelope("""{"eventId": "e", "type": "ORDER_PAID", "data": $data}""".toByteArray())
            assertThrows<InvalidEvent>(data) { parseOrder(envelope) }
        }
    }
}
