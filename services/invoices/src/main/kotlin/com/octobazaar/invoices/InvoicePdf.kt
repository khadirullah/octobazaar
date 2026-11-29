package com.octobazaar.invoices

import org.openpdf.text.Chunk
import org.openpdf.text.Document
import org.openpdf.text.Element
import org.openpdf.text.Font
import org.openpdf.text.PageSize
import org.openpdf.text.Paragraph
import org.openpdf.text.Phrase
import org.openpdf.text.Rectangle
import org.openpdf.text.pdf.BaseFont
import org.openpdf.text.pdf.ColumnText
import org.openpdf.text.pdf.PdfPCell
import org.openpdf.text.pdf.PdfPTable
import org.openpdf.text.pdf.PdfPageEventHelper
import org.openpdf.text.pdf.PdfWriter
import java.awt.Color
import java.io.ByteArrayOutputStream
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Everything printed on one document. */
data class DocumentContent(
    val kind: DocumentKind,
    val number: String,
    val issuedAt: Instant,
    val order: OrderSnapshot,
    /** For a credit note, the invoice it cancels, or null when that invoice is not on record. */
    val originalInvoice: OriginalInvoice?,
)

/** The made-up seller. It has no GSTIN or any other tax number, because it is not a business. */
object Seller {
    const val NAME = "Octobazaar Demo Retail"
    val lines = listOf(
        "A practice shop for learning DevOps, not a real business",
        "Demo City, Karnataka, India",
        "Help: open a ticket from your order in the shop",
    )
}

const val DEMO_LINE = "Demo document. This is not a tax invoice. Octobazaar is a practice shop, and no goods or real money changed hands."

private val DATE = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.US)

fun indiaDate(instant: Instant): String = DATE.format(instant.atZone(INDIA))

/**
 * Draws an invoice or a credit note on one A4 page, more pages for a long
 * order. The default PDF fonts have no rupee sign, so the PDF embeds Noto Sans,
 * which has one. Only the letters a document uses are embedded, which keeps
 * each file small.
 */
object InvoicePdf {
    private val brand = Color(0x1d, 0x3a, 0x8a)
    private val text = Color(0x1f, 0x24, 0x30)
    private val muted = Color(0x5b, 0x64, 0x75)
    private val line = Color(0xd5, 0xda, 0xe3)
    private val headerFill = Color(0xee, 0xf1, 0xf6)
    private val demoFill = Color(0xff, 0xf4, 0xdd)
    private val demoText = Color(0x6b, 0x45, 0x00)

    private val regularFont: BaseFont by lazy { font("NotoSans-Regular.ttf") }
    private val boldFont: BaseFont by lazy { font("NotoSans-Bold.ttf") }

    private fun font(file: String): BaseFont {
        val bytes = InvoicePdf::class.java.getResourceAsStream("/fonts/$file")?.use { it.readBytes() }
            ?: error("font $file is missing from the jar")
        return BaseFont.createFont(file, BaseFont.IDENTITY_H, BaseFont.EMBEDDED, true, bytes, null)
    }

    private fun regular(size: Float, color: Color = text) = Font(regularFont, size, Font.NORMAL, color)
    private fun bold(size: Float, color: Color = text) = Font(boldFont, size, Font.NORMAL, color)

    fun render(content: DocumentContent): ByteArray {
        val out = ByteArrayOutputStream()
        val document = Document(PageSize.A4, 42f, 42f, 40f, 54f)
        val writer = PdfWriter.getInstance(document, out)
        writer.pageEvent = PageFooter(content.number)
        document.addTitle("${content.kind.title} ${content.number}")
        document.addSubject("Octobazaar order ${content.order.orderId}")
        document.addAuthor(Seller.NAME)
        document.addCreator("Octobazaar invoices service")
        document.open()

        document.add(header(content))
        document.add(demoBanner())
        document.add(details(content))
        document.add(parties(content.order))
        document.add(itemTable(content.order))
        document.add(totals(content))
        document.add(closingNotes(content))

        document.close()
        return out.toByteArray()
    }

    private fun header(content: DocumentContent): PdfPTable {
        val table = PdfPTable(floatArrayOf(62f, 38f))
        table.widthPercentage = 100f

        val seller = PdfPCell().apply { border = Rectangle.NO_BORDER; paddingBottom = 10f }
        seller.addElement(Paragraph(Seller.NAME, bold(15f, brand)))
        for (sellerLine in Seller.lines) {
            seller.addElement(Paragraph(sellerLine, regular(9f, muted)))
        }
        table.addCell(seller)

        val title = PdfPCell().apply {
            border = Rectangle.NO_BORDER
            horizontalAlignment = Element.ALIGN_RIGHT
        }
        title.addElement(
            Paragraph(content.kind.title.uppercase(), bold(20f, brand)).apply { alignment = Element.ALIGN_RIGHT },
        )
        title.addElement(Paragraph(content.number, bold(11f)).apply { alignment = Element.ALIGN_RIGHT })
        table.addCell(title)
        return table
    }

    private fun demoBanner(): PdfPTable {
        val table = PdfPTable(1)
        table.widthPercentage = 100f
        table.setSpacingAfter(12f)
        val cell = PdfPCell(Phrase(DEMO_LINE, bold(9f, demoText))).apply {
            backgroundColor = demoFill
            borderColor = Color(0xe0, 0x9f, 0x3e)
            setPadding(7f)
            // Like rowCell, the cell ignores the phrase's line spacing. Without a gap
            // taller than the 9 pt text, the g of "changed" on the first line nearly
            // touches the second line when the note wraps.
            setLeading(13f, 0f)
            // The taller gap would also push the first line down, leaving more room
            // above the note than below it. Placing the first line by the font's own
            // height keeps the space even.
            setUseAscender(true)
        }
        table.addCell(cell)
        return table
    }

    private fun details(content: DocumentContent): PdfPTable {
        val rows = mutableListOf(
            content.kind.numberLabel to content.number,
            content.kind.dateLabel to indiaDate(content.issuedAt),
            "Order number" to "#${content.order.orderId}",
        )
        if (content.kind == DocumentKind.CREDIT_NOTE) {
            val invoice = content.originalInvoice
            rows += "Against invoice" to
                if (invoice == null) "Not on record" else "${invoice.number}, dated ${indiaDate(invoice.issuedAt)}"
            rows += "Reason" to refundReason(content.order.status)
        }

        val table = PdfPTable(floatArrayOf(30f, 70f))
        table.widthPercentage = 72f
        table.horizontalAlignment = Element.ALIGN_LEFT
        table.setSpacingAfter(14f)
        for ((label, value) in rows) {
            table.addCell(plainCell(Phrase(label, regular(9.5f, muted))))
            table.addCell(plainCell(Phrase(value, bold(9.5f))))
        }
        return table
    }

    private fun parties(order: OrderSnapshot): PdfPTable {
        val table = PdfPTable(2)
        table.widthPercentage = 100f
        table.setSpacingAfter(14f)

        val billTo = listOf(order.customerName, order.customerEmail).filter { it.isNotBlank() }
        table.addCell(partyCell("Bill to", billTo.ifEmpty { listOf("Customer ${order.userId}") }))

        val address = order.shippingAddress
        val shipTo = if (address == null) {
            listOf("No address on the order")
        } else {
            listOf(
                address.fullName,
                address.line1,
                address.line2,
                listOf(address.city, listOf(address.state, address.pincode).filter { it.isNotBlank() }.joinToString(" "))
                    .filter { it.isNotBlank() }.joinToString(", "),
                if (address.phone.isBlank()) "" else "Phone ${address.phone}",
            ).filter { it.isNotBlank() }
        }
        table.addCell(partyCell("Ship to", shipTo))
        return table
    }

    private fun partyCell(heading: String, lines: List<String>): PdfPCell {
        val cell = PdfPCell().apply {
            border = Rectangle.BOX
            borderColor = line
            setPadding(8f)
        }
        cell.addElement(Paragraph(heading.uppercase(), bold(8f, muted)))
        lines.forEachIndexed { index, partyLine ->
            cell.addElement(Paragraph(partyLine, if (index == 0) bold(10f) else regular(9.5f)))
        }
        return cell
    }

    private fun itemTable(order: OrderSnapshot): PdfPTable {
        val table = PdfPTable(floatArrayOf(6f, 50f, 9f, 17f, 18f))
        table.widthPercentage = 100f
        // The header row repeats at the top of every page of a long order.
        table.headerRows = 1

        val headings = listOf("#", "Item", "Qty", "Unit price", "Amount")
        headings.forEachIndexed { index, heading ->
            table.addCell(
                PdfPCell(Phrase(heading, bold(9f))).apply {
                    backgroundColor = headerFill
                    border = Rectangle.BOTTOM
                    borderColor = line
                    setPadding(6f)
                    horizontalAlignment = if (index >= 2) Element.ALIGN_RIGHT else Element.ALIGN_LEFT
                },
            )
        }

        order.items.forEachIndexed { index, item ->
            table.addCell(rowCell(Phrase((index + 1).toString(), regular(9.5f))))
            val name = Phrase().apply {
                add(Chunk(item.name, regular(9.5f)))
                add(Chunk("\n${item.productId}", regular(8f, muted)))
            }
            table.addCell(rowCell(name))
            table.addCell(rowCell(Phrase(item.quantity.toString(), regular(9.5f)), right = true))
            table.addCell(rowCell(Phrase(formatRupees(item.unitPricePaise), regular(9.5f)), right = true))
            table.addCell(rowCell(Phrase(formatRupees(item.lineTotalPaise), regular(9.5f)), right = true))
        }
        return table
    }

    private fun totals(content: DocumentContent): PdfPTable {
        val order = content.order
        val table = PdfPTable(floatArrayOf(60f, 40f))
        table.widthPercentage = 50f
        table.horizontalAlignment = Element.ALIGN_RIGHT
        table.setSpacingBefore(8f)

        fun row(label: String, value: String, strong: Boolean = false) {
            val font = if (strong) bold(11f) else regular(9.5f)
            table.addCell(plainCell(Phrase(label, font)))
            table.addCell(plainCell(Phrase(value, font), right = true))
        }

        row("Items", formatRupees(order.subtotalPaise))
        row("Shipping", if (order.shippingPaise == 0L) "Free" else formatRupees(order.shippingPaise))
        val totalLabel = if (content.kind == DocumentKind.CREDIT_NOTE) "Total credited" else "Total"
        val totalCell = PdfPCell(Phrase(totalLabel, bold(11f))).apply {
            border = Rectangle.TOP
            borderColor = text
            paddingTop = 6f
            paddingLeft = 0f
        }
        val amountCell = PdfPCell(Phrase(formatRupees(order.totalPaise), bold(11f))).apply {
            border = Rectangle.TOP
            borderColor = text
            paddingTop = 6f
            horizontalAlignment = Element.ALIGN_RIGHT
        }
        table.addCell(totalCell)
        table.addCell(amountCell)
        return table
    }

    private fun closingNotes(content: DocumentContent): Paragraph {
        val notes = Paragraph()
        notes.spacingBefore = 14f
        notes.add(Paragraph("Amount in words: ${rupeesInWords(content.order.totalPaise)}", regular(9.5f)))
        notes.add(Paragraph("Prices include GST.", regular(9.5f)))
        if (content.kind == DocumentKind.CREDIT_NOTE) {
            val invoice = content.originalInvoice?.number ?: "the original invoice"
            notes.add(
                Paragraph(
                    "This credit note cancels the amount of $invoice. The refund went back to the card used to pay.",
                    regular(9.5f),
                ),
            )
        }
        notes.add(
            Paragraph(
                "Questions? Open order #${content.order.orderId} in the Octobazaar shop and press Get help with this order.",
                regular(9f, muted),
            ).apply { spacingBefore = 10f },
        )
        return notes
    }

    private fun plainCell(phrase: Phrase, right: Boolean = false) = PdfPCell(phrase).apply {
        border = Rectangle.NO_BORDER
        paddingTop = 2f
        paddingBottom = 3f
        paddingLeft = 0f
        if (right) horizontalAlignment = Element.ALIGN_RIGHT
    }

    private fun rowCell(phrase: Phrase, right: Boolean = false) = PdfPCell(phrase).apply {
        border = Rectangle.BOTTOM
        borderColor = line
        setPadding(6f)
        // A table cell sets its own line spacing and ignores the phrase's. A gap taller
        // than the 9.5 pt text keeps the product code line under an item name from
        // touching letters that hang down, such as the y in Kavya. Every cell in the
        // row gets the same gap, so the number, name and prices stay on one line.
        setLeading(14f, 0f)
        if (right) horizontalAlignment = Element.ALIGN_RIGHT
    }

    /** "INV-2026-000042, page 1" and the demo note at the foot of every page. */
    private class PageFooter(private val number: String) : PdfPageEventHelper() {
        override fun onEndPage(writer: PdfWriter, document: Document) {
            val canvas = writer.directContent
            val font = Font(regularFont, 8f, Font.NORMAL, muted)
            ColumnText.showTextAligned(
                canvas,
                Element.ALIGN_LEFT,
                Phrase("Demo document, not a tax invoice", font),
                document.left(),
                document.bottom() - 22f,
                0f,
            )
            ColumnText.showTextAligned(
                canvas,
                Element.ALIGN_RIGHT,
                Phrase("$number, page ${writer.pageNumber}", font),
                document.right(),
                document.bottom() - 22f,
                0f,
            )
        }
    }
}

/** What the credit note says about why the money went back, from the order's status. */
fun refundReason(status: String): String =
    when (status) {
        "CANCELLED" -> "Order cancelled, full refund"
        "RETURNED" -> "Order returned, full refund"
        else -> "Full refund"
    }
