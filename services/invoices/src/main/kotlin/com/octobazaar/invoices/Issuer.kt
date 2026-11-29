package com.octobazaar.invoices

import java.time.Instant

/**
 * What happened to one message. Each one is a value of the `result` label on
 * `invoices_kafka_events_total`, the same values reviews and shipping use.
 */
enum class Outcome(val label: String) {
    APPLIED("applied"),
    DUPLICATE("duplicate"),
    IGNORED("ignored"),
    INVALID("invalid"),
}

data class Handled(
    val eventType: String,
    val eventId: String,
    val orderId: Long?,
    val outcome: Outcome,
    val problem: String? = null,
    val number: String? = null,
)

/** The document an order event asks for, or null for every other event. */
fun kindFor(eventType: String): DocumentKind? =
    when (eventType) {
        ORDER_PAID -> DocumentKind.INVOICE
        ORDER_REFUNDED -> DocumentKind.CREDIT_NOTE
        else -> null
    }

/**
 * Turns order events into documents. ORDER_PAID makes the invoice and
 * ORDER_REFUNDED makes the credit note. A store or folder failure is thrown,
 * so the consumer tries the same message again. A message that can never work
 * comes back as [Outcome.INVALID].
 */
class Issuer(
    private val store: DocumentStore,
    private val files: InvoiceFiles,
    private val render: (DocumentContent) -> ByteArray = InvoicePdf::render,
) {
    fun handle(payload: ByteArray, now: Instant): Handled {
        val envelope = try {
            parseEnvelope(payload)
        } catch (problem: InvalidEvent) {
            return Handled("unknown", "", null, Outcome.INVALID, problem.message)
        }

        val kind = kindFor(envelope.type)
            ?: return Handled(envelope.type, envelope.eventId, envelope.orderId, Outcome.IGNORED)

        val order = try {
            parseOrder(envelope)
        } catch (problem: InvalidEvent) {
            return Handled(envelope.type, envelope.eventId, envelope.orderId, Outcome.INVALID, problem.message)
        }

        // The document carries the time the order was paid or refunded, even
        // when the event waited in Kafka for a while.
        val issuedAt = envelope.occurredAt ?: now
        var written: StoredFile? = null
        val result = try {
            store.issue(IssueRequest(envelope.eventId, envelope.type, kind, order.orderId)) { sequence, invoice ->
                val number = documentNumber(kind, issuedAt, sequence)
                val pdf = render(DocumentContent(kind, number, issuedAt, order, invoice))
                val stored = files.write(relativePathFor(number, issuedAt), pdf)
                written = stored
                NewDocument(
                    number = number,
                    kind = kind,
                    orderId = order.orderId,
                    userId = order.userId,
                    customerName = order.customerName,
                    customerEmail = order.customerEmail,
                    amountPaise = order.totalPaise,
                    invoiceNumber = invoice?.number,
                    file = stored,
                    issuedAt = issuedAt,
                )
            }
        } catch (problem: Throwable) {
            // Nothing was saved, so a PDF already written belongs to no row.
            written?.let { files.deleteQuietly(it.relativePath) }
            throw problem
        }

        return when (result) {
            is IssueResult.Created ->
                Handled(envelope.type, envelope.eventId, order.orderId, Outcome.APPLIED, number = result.document.number)
            is IssueResult.AlreadyIssued ->
                Handled(envelope.type, envelope.eventId, order.orderId, Outcome.DUPLICATE, number = result.number)
            IssueResult.RepeatedEvent ->
                Handled(envelope.type, envelope.eventId, order.orderId, Outcome.DUPLICATE)
        }
    }
}
