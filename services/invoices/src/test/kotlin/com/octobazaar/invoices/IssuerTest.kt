package com.octobazaar.invoices

import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.junit.jupiter.api.io.TempDir
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import kotlin.io.path.listDirectoryEntries
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class IssuerTest {
    @TempDir
    lateinit var folder: Path

    private val now = Instant.parse("2026-11-29T00:00:00Z")
    private val store = FakeStore()

    /** Records what was drawn instead of drawing a real PDF, so these tests stay fast. */
    private val drawn = mutableListOf<DocumentContent>()
    private fun issuer(files: InvoiceFiles = InvoiceFiles(folder)) =
        Issuer(store, files) { content -> drawn += content; "%PDF-fake ${content.number}".toByteArray() }

    @Test
    fun `a paid order gets an invoice with a number, a file and a checksum`() {
        val handled = issuer().handle(orderEvent("ORDER_PAID", "e-1"), now)
        assertEquals(Outcome.APPLIED, handled.outcome)
        assertEquals("INV-2026-000001", handled.number)
        assertEquals(42L, handled.orderId)

        val document = store.documents.single()
        assertEquals(DocumentKind.INVOICE, document.kind)
        assertEquals("7", document.userId)
        assertEquals(2_659_700, document.amountPaise)
        // The date is when the order was paid, not when the event was read.
        assertEquals(Instant.parse("2026-11-28T10:15:00Z"), document.issuedAt)
        assertEquals("2026/11/INV-2026-000001.pdf", document.filePath)

        val bytes = Files.readAllBytes(folder.resolve(document.filePath))
        assertEquals("%PDF-fake INV-2026-000001", bytes.decodeToString())
        assertEquals(bytes.size.toLong(), document.sizeBytes)
        assertEquals(sha256Hex(bytes), document.sha256)
        assertEquals(64, document.sha256.length)
    }

    @Test
    fun `the same event twice makes one invoice`() {
        val issuer = issuer()
        assertEquals(Outcome.APPLIED, issuer.handle(orderEvent("ORDER_PAID", "e-1"), now).outcome)
        assertEquals(Outcome.DUPLICATE, issuer.handle(orderEvent("ORDER_PAID", "e-1"), now).outcome)
        assertEquals(1, store.documents.size)
        assertEquals(1, drawn.size)
    }

    @Test
    fun `a second payment event for the same order never makes a second invoice`() {
        val issuer = issuer()
        issuer.handle(orderEvent("ORDER_PAID", "e-1"), now)
        val again = issuer.handle(orderEvent("ORDER_PAID", "e-2"), now)
        assertEquals(Outcome.DUPLICATE, again.outcome)
        assertEquals("INV-2026-000001", again.number)
        assertEquals(1, store.documents.size)

        // Another order gets the next number.
        assertEquals("INV-2026-000002", issuer.handle(orderEvent("ORDER_PAID", "e-3", orderId = 43), now).number)
    }

    @Test
    fun `a refund makes a credit note that points to the invoice`() {
        val issuer = issuer()
        issuer.handle(orderEvent("ORDER_PAID", "e-1"), now)
        val refund = orderEvent("ORDER_REFUNDED", "e-9", status = "CANCELLED", occurredAt = "2026-11-28T11:00:00Z")
        val handled = issuer.handle(refund, now)
        assertEquals(Outcome.APPLIED, handled.outcome)
        assertEquals("CN-2026-000001", handled.number)

        val note = store.documents.single { it.kind == DocumentKind.CREDIT_NOTE }
        assertEquals("INV-2026-000001", note.invoiceNumber)
        assertEquals(2_659_700, note.amountPaise)
        assertEquals("2026/11/CN-2026-000001.pdf", note.filePath)

        val content = drawn.last()
        assertEquals(DocumentKind.CREDIT_NOTE, content.kind)
        assertEquals("INV-2026-000001", content.originalInvoice?.number)
        assertEquals("CANCELLED", content.order.status)
    }

    @Test
    fun `one refund makes one credit note`() {
        val issuer = issuer()
        issuer.handle(orderEvent("ORDER_PAID", "e-1"), now)
        issuer.handle(orderEvent("ORDER_REFUNDED", "e-9"), now)
        assertEquals(Outcome.DUPLICATE, issuer.handle(orderEvent("ORDER_REFUNDED", "e-9"), now).outcome)
        assertEquals(Outcome.DUPLICATE, issuer.handle(orderEvent("ORDER_REFUNDED", "e-10"), now).outcome)
        assertEquals(1, store.documents.count { it.kind == DocumentKind.CREDIT_NOTE })
    }

    @Test
    fun `a refund with no invoice on record still gets a credit note`() {
        val handled = issuer().handle(orderEvent("ORDER_REFUNDED", "e-9", status = "RETURNED"), now)
        assertEquals(Outcome.APPLIED, handled.outcome)
        assertNull(store.documents.single().invoiceNumber)
        assertNull(drawn.single().originalInvoice)
    }

    @Test
    fun `other order events are ignored without touching the database`() {
        store.down = true
        for (type in listOf("ORDER_CREATED", "ORDER_CANCELLED", "REFUND_REQUESTED", "ORDER_DELIVERED")) {
            val handled = issuer().handle(orderEvent(type, "e-$type"), now)
            assertEquals(Outcome.IGNORED, handled.outcome)
            assertEquals(type, handled.eventType)
        }
        assertEquals(0, store.issueCalls)
    }

    @Test
    fun `messages that can never work are invalid and skipped`() {
        val notJson = issuer().handle("hello".toByteArray(), now)
        assertEquals(Outcome.INVALID, notJson.outcome)
        assertEquals("unknown", notJson.eventType)

        val noItems = """{"eventId": "e-5", "type": "ORDER_PAID", "data": {"orderId": 42, "userId": "7", "totalPaise": 1, "items": []}}"""
        val handled = issuer().handle(noItems.toByteArray(), now)
        assertEquals(Outcome.INVALID, handled.outcome)
        assertEquals("order event has no items", handled.problem)
        assertEquals(0, store.issueCalls)
    }

    @Test
    fun `a database error is thrown so the message is tried again`() {
        store.down = true
        assertThrows<StoreException> { issuer().handle(orderEvent("ORDER_PAID", "e-1"), now) }
        store.down = false
        assertEquals(Outcome.APPLIED, issuer().handle(orderEvent("ORDER_PAID", "e-1"), now).outcome)
    }

    @Test
    fun `a missing folder is thrown too, and nothing is saved`() {
        val missing = InvoiceFiles(folder.resolve("not-mounted"))
        assertThrows<IOException> { issuer(missing).handle(orderEvent("ORDER_PAID", "e-1"), now) }
        assertTrue(store.documents.isEmpty())
        assertTrue(Files.notExists(folder.resolve("not-mounted")))
    }

    @Test
    fun `when saving fails after the PDF was written, the PDF is removed`() {
        val failing = object : DocumentStore by store {
            override fun issue(request: IssueRequest, make: (Long, OriginalInvoice?) -> NewDocument): IssueResult {
                make(1, null)
                throw StoreException("insert failed")
            }
        }
        val issuer = Issuer(failing, InvoiceFiles(folder)) { "%PDF-fake".toByteArray() }
        assertThrows<StoreException> { issuer.handle(orderEvent("ORDER_PAID", "e-1"), now) }
        assertTrue(folder.resolve("2026/11").listDirectoryEntries().isEmpty())
    }
}
