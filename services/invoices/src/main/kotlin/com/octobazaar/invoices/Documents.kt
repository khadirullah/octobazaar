package com.octobazaar.invoices

import java.time.Instant
import java.time.ZoneId

/** India has one time zone. Document dates and the number's year use it. */
val INDIA: ZoneId = ZoneId.of("Asia/Kolkata")

/**
 * The two kinds of document. An invoice records a paid order. A credit note
 * cancels the amount of that invoice after a refund.
 */
enum class DocumentKind(val prefix: String, val title: String, val numberLabel: String, val dateLabel: String) {
    INVOICE("INV", "Invoice", "Invoice number", "Invoice date"),
    CREDIT_NOTE("CN", "Credit note", "Credit note number", "Credit note date"),
    ;

    companion object {
        fun fromApi(text: String): DocumentKind? = entries.firstOrNull { it.name == text }
    }
}

/**
 * "INV-2026-000042". The year is the year of issue in India, and the number
 * comes from a PostgreSQL sequence, one sequence per kind. The sequence never
 * restarts, so the year only helps people read the number.
 */
fun documentNumber(kind: DocumentKind, issuedAt: Instant, sequence: Long): String {
    require(sequence > 0) { "sequence values start at 1" }
    val year = issuedAt.atZone(INDIA).year
    return "${kind.prefix}-$year-${sequence.toString().padStart(6, '0')}"
}

private val NUMBER_SHAPE = Regex("^(INV|CN)-\\d{4}-\\d{6,}$")

/** True for text shaped like a document number. Anything else is never looked up. */
fun looksLikeDocumentNumber(text: String): Boolean = NUMBER_SHAPE.matches(text)

/**
 * Where the PDF goes under INVOICE_DIR, one folder per year and month of issue,
 * such as "2026/11/INV-2026-000042.pdf". PostgreSQL stores this relative path,
 * so the folder can be mounted anywhere.
 */
fun relativePathFor(number: String, issuedAt: Instant): String {
    val date = issuedAt.atZone(INDIA)
    val month = date.monthValue.toString().padStart(2, '0')
    return "${date.year}/$month/$number.pdf"
}

/** One stored document, as the documents table holds it. */
data class Document(
    val number: String,
    val kind: DocumentKind,
    val orderId: Long,
    val userId: String,
    val customerName: String,
    val customerEmail: String,
    val amountPaise: Long,
    /** For a credit note, the invoice it cancels. Null for an invoice. */
    val invoiceNumber: String?,
    val filePath: String,
    val sizeBytes: Long,
    val sha256: String,
    val issuedAt: Instant,
    val createdAt: Instant,
) {
    val fileName: String get() = "$number.pdf"
}

/** The invoice a credit note points back to. */
data class OriginalInvoice(val number: String, val issuedAt: Instant)
