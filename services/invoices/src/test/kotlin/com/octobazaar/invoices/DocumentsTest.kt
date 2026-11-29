package com.octobazaar.invoices

import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DocumentsTest {
    private val paid = Instant.parse("2026-11-28T10:15:00Z")

    @Test
    fun `numbers carry the kind, the year and six digits`() {
        assertEquals("INV-2026-000042", documentNumber(DocumentKind.INVOICE, paid, 42))
        assertEquals("CN-2026-000007", documentNumber(DocumentKind.CREDIT_NOTE, paid, 7))
        assertEquals("INV-2026-000001", documentNumber(DocumentKind.INVOICE, paid, 1))
        // Past a million the number grows a digit instead of wrapping.
        assertEquals("INV-2026-1234567", documentNumber(DocumentKind.INVOICE, paid, 1_234_567))
        assertThrows<IllegalArgumentException> { documentNumber(DocumentKind.INVOICE, paid, 0) }
    }

    @Test
    fun `the year is the year in India`() {
        // 31 December 20:00 UTC is already 1 January 01:30 in India.
        val newYear = Instant.parse("2026-12-31T20:00:00Z")
        assertEquals("INV-2027-000003", documentNumber(DocumentKind.INVOICE, newYear, 3))
        assertEquals("2027/01/INV-2027-000003.pdf", relativePathFor("INV-2027-000003", newYear))
        assertEquals("1 Jan 2027", indiaDate(newYear))
    }

    @Test
    fun `each file goes in a folder per year and month`() {
        assertEquals("2026/11/INV-2026-000042.pdf", relativePathFor("INV-2026-000042", paid))
        assertEquals("28 Nov 2026", indiaDate(paid))
    }

    @Test
    fun `only text shaped like a number is looked up`() {
        assertTrue(looksLikeDocumentNumber("INV-2026-000042"))
        assertTrue(looksLikeDocumentNumber("CN-2026-000007"))
        assertTrue(looksLikeDocumentNumber("INV-2026-1234567"))
        assertFalse(looksLikeDocumentNumber("INV-2026-42"))
        assertFalse(looksLikeDocumentNumber("XX-2026-000042"))
        assertFalse(looksLikeDocumentNumber("../../etc/passwd"))
        assertFalse(looksLikeDocumentNumber("inv-2026-000042"))
    }

    @Test
    fun `a payment makes an invoice and a refund makes a credit note`() {
        assertEquals(DocumentKind.INVOICE, kindFor("ORDER_PAID"))
        assertEquals(DocumentKind.CREDIT_NOTE, kindFor("ORDER_REFUNDED"))
        assertNull(kindFor("ORDER_CANCELLED"))
        assertNull(kindFor("REFUND_REQUESTED"))
        assertEquals(DocumentKind.CREDIT_NOTE, DocumentKind.fromApi("CREDIT_NOTE"))
        assertNull(DocumentKind.fromApi("credit_note"))
    }

    @Test
    fun `the credit note says why the money went back`() {
        assertEquals("Order cancelled, full refund", refundReason("CANCELLED"))
        assertEquals("Order returned, full refund", refundReason("RETURNED"))
        assertEquals("Full refund", refundReason("REFUNDED"))
    }
}
