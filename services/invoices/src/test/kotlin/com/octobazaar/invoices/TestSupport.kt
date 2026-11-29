package com.octobazaar.invoices

import io.jsonwebtoken.Jwts
import io.jsonwebtoken.security.Keys
import java.time.Instant
import java.util.Date

// Shared pieces for the tests: signed tokens, sample events and an in-memory store.

const val SECRET = "test-secret-that-is-at-least-32-characters"

object Tokens {
    private val key = Keys.hmacShaKeyFor(SECRET.toByteArray())

    fun sign(
        userId: String,
        role: String = "customer",
        expiresIn: Long = 3600,
        issuer: String = TOKEN_ISSUER,
        secret: String = SECRET,
    ): String =
        Jwts.builder()
            .subject(userId)
            .claim("email", "user$userId@example.com")
            .claim("name", "Demo Customer")
            .claim("role", role)
            .claim("emailVerified", true)
            .issuer(issuer)
            .issuedAt(Date())
            .expiration(Date(System.currentTimeMillis() + expiresIn * 1000))
            .signWith(Keys.hmacShaKeyFor(secret.toByteArray()), Jwts.SIG.HS256)
            .compact()

    fun customer(userId: String) = sign(userId)

    fun admin() = sign("1", role = "admin")

    val signingKey get() = key
}

/** An order event in the shape orders sends, see docs/events.md. */
fun orderEvent(
    type: String,
    eventId: String,
    orderId: Long = 42,
    userId: String = "7",
    status: String = "PAID",
    occurredAt: String = "2026-11-28T10:15:00Z",
    totalPaise: Long = 2_659_700,
): ByteArray = """
    {
      "eventId": "$eventId",
      "type": "$type",
      "occurredAt": "$occurredAt",
      "orderId": $orderId,
      "data": {
        "orderId": $orderId,
        "userId": "$userId",
        "customerEmail": "demo.customer@example.com",
        "customerName": "Demo Customer",
        "status": "$status",
        "totalPaise": $totalPaise,
        "paymentToken": "tok_123",
        "reason": null,
        "items": [
          { "productId": "MOB-1001", "name": "Zentro Nova 5G", "quantity": 1, "unitPricePaise": 2499900 },
          { "productId": "FAS-3001", "name": "Men Cotton Kurta", "quantity": 2, "unitPricePaise": 79900 }
        ],
        "shippingAddress": { "fullName": "Demo Customer", "phone": "9000000000", "line1": "123 Demo Street", "line2": "Demo Area",
          "city": "Demo City", "state": "Karnataka", "pincode": "123456" },
        "courier": null,
        "trackingNumber": null,
        "returnWindowEndsAt": null
      }
    }
""".trimIndent().toByteArray()

/** Behaves like PgStore: event ids are kept, one document per order and kind, numbers from two counters. */
class FakeStore : DocumentStore {
    val documents = mutableListOf<Document>()
    private val seenEvents = mutableSetOf<String>()
    private val sequences = mutableMapOf(DocumentKind.INVOICE to 0L, DocumentKind.CREDIT_NOTE to 0L)
    var down = false
    var issueCalls = 0

    private fun checkUp() {
        if (down) throw StoreException("connection refused")
    }

    override fun ping() = checkUp()

    override fun issue(
        request: IssueRequest,
        make: (sequence: Long, invoice: OriginalInvoice?) -> NewDocument,
    ): IssueResult {
        issueCalls++
        checkUp()
        if (request.eventId in seenEvents) return IssueResult.RepeatedEvent
        documents.firstOrNull { it.orderId == request.orderId && it.kind == request.kind }?.let {
            seenEvents += request.eventId
            return IssueResult.AlreadyIssued(it.number)
        }
        val invoice = documents.firstOrNull { it.orderId == request.orderId && it.kind == DocumentKind.INVOICE }
            ?.takeIf { request.kind == DocumentKind.CREDIT_NOTE }
            ?.let { OriginalInvoice(it.number, it.issuedAt) }
        val sequence = sequences.getValue(request.kind) + 1
        sequences[request.kind] = sequence
        val made = make(sequence, invoice)
        val document = Document(
            number = made.number,
            kind = made.kind,
            orderId = made.orderId,
            userId = made.userId,
            customerName = made.customerName,
            customerEmail = made.customerEmail,
            amountPaise = made.amountPaise,
            invoiceNumber = made.invoiceNumber,
            filePath = made.file.relativePath,
            sizeBytes = made.file.sizeBytes,
            sha256 = made.file.sha256,
            issuedAt = made.issuedAt,
            createdAt = Instant.now(),
        )
        seenEvents += request.eventId
        documents += document
        return IssueResult.Created(document)
    }

    override fun find(number: String): Document? {
        checkUp()
        return documents.firstOrNull { it.number == number }
    }

    override fun forUser(userId: String, page: Int, pageSize: Int): Page<Document> =
        pageOf(documents.filter { it.userId == userId }, page, pageSize)

    override fun forOrder(userId: String, orderId: Long): List<Document> {
        checkUp()
        return documents.filter { it.userId == userId && it.orderId == orderId }.sortedBy { it.issuedAt }
    }

    override fun adminList(filter: AdminFilter, page: Int, pageSize: Int): Page<Document> =
        pageOf(
            documents.filter { document ->
                (filter.kind == null || document.kind == filter.kind) &&
                    (filter.issuedFrom == null || !document.issuedAt.isBefore(filter.issuedFrom)) &&
                    (filter.issuedBefore == null || document.issuedAt.isBefore(filter.issuedBefore)) &&
                    (filter.orderId == null || document.orderId == filter.orderId)
            },
            page,
            pageSize,
        )

    private fun pageOf(matching: List<Document>, page: Int, pageSize: Int): Page<Document> {
        checkUp()
        val sorted = matching.sortedWith(compareByDescending<Document> { it.issuedAt }.thenByDescending { it.number })
        return Page(sorted.drop((page - 1) * pageSize).take(pageSize), page, pageSize, sorted.size.toLong())
    }
}
