package com.octobazaar.invoices

import org.junit.jupiter.api.Test
import org.openpdf.text.pdf.PdfReader
import org.openpdf.text.pdf.parser.PdfTextExtractor
import java.time.Instant
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class InvoicePdfTest {
    private val order = parseOrder(parseEnvelope(orderEvent("ORDER_PAID", "e-1")))

    /** Reads the PDF back with OpenPDF's own text extractor, the way a test or a search index would. */
    private fun textOf(pdf: ByteArray): String {
        val reader = PdfReader(pdf)
        try {
            val extractor = PdfTextExtractor(reader)
            return (1..reader.numberOfPages).joinToString("\n") { extractor.getTextFromPage(it) }
        } finally {
            reader.close()
        }
    }

    @Test
    fun `an invoice shows its number, the items, the total and the demo line`() {
        val pdf = InvoicePdf.render(
            DocumentContent(DocumentKind.INVOICE, "INV-2026-000042", Instant.parse("2026-11-28T10:15:00Z"), order, null),
        )
        assertEquals("%PDF", pdf.copyOfRange(0, 4).decodeToString())

        val text = textOf(pdf)
        assertContains(text, "INVOICE")
        assertContains(text, "INV-2026-000042")
        assertContains(text, "28 Nov 2026")
        assertContains(text, "#42")
        assertContains(text, "Zentro Nova 5G")
        assertContains(text, "Men Cotton Kurta")
        assertContains(text, "FAS-3001")
        assertContains(text, "₹24,999.00")
        assertContains(text, "₹1,598.00")
        assertContains(text, "₹26,597.00")
        assertContains(text, "Free")
        assertContains(text, "Rupees Twenty Six Thousand Five Hundred Ninety Seven Only")
        assertContains(text, "Prices include GST.")
        assertContains(text, "not a tax invoice")
        assertContains(text, "Get help with this order")
        assertFalse(text.contains("support@"), "the PDF must not name an address nobody reads")
        assertContains(text, "Octobazaar Demo Retail")
        assertContains(text, "123 Demo Street")
        assertContains(text, "Demo City, Karnataka 123456")
        assertContains(text, "demo.customer@example.com")
        assertFalse(text.contains("GSTIN"))
    }

    @Test
    fun `a credit note names the invoice it cancels`() {
        val refunded = order.copy(status = "RETURNED")
        val pdf = InvoicePdf.render(
            DocumentContent(
                DocumentKind.CREDIT_NOTE,
                "CN-2026-000007",
                Instant.parse("2026-11-30T05:00:00Z"),
                refunded,
                OriginalInvoice("INV-2026-000042", Instant.parse("2026-11-28T10:15:00Z")),
            ),
        )
        val text = textOf(pdf)
        assertContains(text, "CREDIT NOTE")
        assertContains(text, "CN-2026-000007")
        assertContains(text, "30 Nov 2026")
        assertContains(text, "INV-2026-000042, dated 28 Nov 2026")
        assertContains(text, "Order returned, full refund")
        assertContains(text, "Total credited")
        assertContains(text, "₹26,597.00")
        assertContains(text, "This credit note cancels the amount of INV-2026-000042.")
    }

    @Test
    fun `a paid shipping fee is listed, and a long order runs onto more pages`() {
        val lines = (1..60).map { OrderLine("FAS-${3000 + it}", "Cotton T-shirt size $it", 1, 39_900) }
        val big = order.copy(items = lines, totalPaise = 60 * 39_900L + 4_900)
        val pdf = InvoicePdf.render(
            DocumentContent(DocumentKind.INVOICE, "INV-2026-000043", Instant.parse("2026-11-28T10:15:00Z"), big, null),
        )
        val reader = PdfReader(pdf)
        val pages = reader.numberOfPages
        reader.close()
        assertTrue(pages >= 2, "60 lines should need more than one page, got $pages")

        val text = textOf(pdf)
        assertContains(text, "Cotton T-shirt size 60")
        assertContains(text, "₹49.00")
        assertContains(text, "INV-2026-000043, page 2")
        assertContains(text, "₹23,989.00")
    }
}
