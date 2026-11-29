package com.octobazaar.invoices

import com.zaxxer.hikari.HikariConfig
import com.zaxxer.hikari.HikariDataSource
import java.sql.Connection
import java.sql.PreparedStatement
import java.sql.ResultSet
import java.sql.SQLException
import java.sql.Timestamp
import java.time.Instant
import javax.sql.DataSource

/** The database failed. The caller retries or answers 500. */
class StoreException(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** What one event asks for: a document of this kind for this order. */
data class IssueRequest(val eventId: String, val eventType: String, val kind: DocumentKind, val orderId: Long)

/** A new document, ready to be saved, with its PDF already in the folder. */
data class NewDocument(
    val number: String,
    val kind: DocumentKind,
    val orderId: Long,
    val userId: String,
    val customerName: String,
    val customerEmail: String,
    val amountPaise: Long,
    val invoiceNumber: String?,
    val file: StoredFile,
    val issuedAt: Instant,
)

sealed interface IssueResult {
    data class Created(val document: Document) : IssueResult

    /** This event id was handled before. */
    data object RepeatedEvent : IssueResult

    /** The order already has a document of this kind, made by an earlier event. */
    data class AlreadyIssued(val number: String) : IssueResult
}

data class Page<T>(val items: List<T>, val page: Int, val pageSize: Int, val total: Long) {
    val totalPages: Long get() = if (total == 0L) 0 else (total + pageSize - 1) / pageSize
}

/** The staff list filters. Null means no filter. `issuedBefore` is exclusive. */
data class AdminFilter(
    val kind: DocumentKind? = null,
    val issuedFrom: Instant? = null,
    val issuedBefore: Instant? = null,
    val orderId: Long? = null,
)

/** Every database call the service makes. The tests use a fake. */
interface DocumentStore {
    fun ping()

    /**
     * Saves a document for an event, once. In one transaction it records the
     * event id, checks the order has no document of this kind yet, takes the
     * next number from the kind's sequence and calls [make] with it. [make]
     * draws and writes the PDF and returns the row to insert. If anything
     * fails, nothing is saved and the event can be tried again.
     */
    fun issue(request: IssueRequest, make: (sequence: Long, invoice: OriginalInvoice?) -> NewDocument): IssueResult

    fun find(number: String): Document?

    fun forUser(userId: String, page: Int, pageSize: Int): Page<Document>

    fun forOrder(userId: String, orderId: Long): List<Document>

    fun adminList(filter: AdminFilter, page: Int, pageSize: Int): Page<Document>
}

fun openPool(config: Config, maxConnections: Int = 5): HikariDataSource {
    val hikari = HikariConfig().apply {
        jdbcUrl = config.dbUrl
        username = config.dbUser
        password = config.dbPassword
        poolName = "invoices"
        maximumPoolSize = maxConnections
        minimumIdle = 1
        connectionTimeout = 5_000
        // Start even when PostgreSQL is down. /health/ready reports it until it is back.
        initializationFailTimeout = -1
    }
    return HikariDataSource(hikari)
}

private const val COLUMNS =
    "number, kind, order_id, user_id, customer_name, customer_email, amount_paise, invoice_number, " +
        "file_path, size_bytes, sha256, issued_at, created_at"

class PgStore(private val dataSource: DataSource) : DocumentStore {

    override fun ping() {
        withConnection { connection ->
            connection.createStatement().use { statement ->
                statement.queryTimeout = 2
                statement.execute("SELECT 1")
            }
        }
    }

    override fun issue(
        request: IssueRequest,
        make: (sequence: Long, invoice: OriginalInvoice?) -> NewDocument,
    ): IssueResult = withConnection { connection ->
        connection.autoCommit = false
        try {
            val result = issueInTransaction(connection, request, make)
            connection.commit()
            result
        } catch (problem: Throwable) {
            connection.rollback()
            throw problem
        } finally {
            connection.autoCommit = true
        }
    }

    private fun issueInTransaction(
        connection: Connection,
        request: IssueRequest,
        make: (Long, OriginalInvoice?) -> NewDocument,
    ): IssueResult {
        // The insert also locks the event id, so a second copy of the same event
        // arriving at the same moment waits here, then finds it taken.
        val firstTime = connection.prepareStatement(
            "INSERT INTO processed_events (event_id, event_type, processed_at) VALUES (?, ?, now()) ON CONFLICT DO NOTHING",
        ).use { statement ->
            statement.setString(1, request.eventId)
            statement.setString(2, request.eventType)
            statement.executeUpdate() == 1
        }
        if (!firstTime) return IssueResult.RepeatedEvent

        val existing = connection.prepareStatement(
            "SELECT number FROM documents WHERE order_id = ? AND kind = ?",
        ).use { statement ->
            statement.setLong(1, request.orderId)
            statement.setString(2, request.kind.name)
            statement.executeQuery().use { rows -> if (rows.next()) rows.getString(1) else null }
        }
        if (existing != null) return IssueResult.AlreadyIssued(existing)

        val invoice = if (request.kind == DocumentKind.CREDIT_NOTE) {
            connection.prepareStatement(
                "SELECT number, issued_at FROM documents WHERE order_id = ? AND kind = 'INVOICE'",
            ).use { statement ->
                statement.setLong(1, request.orderId)
                statement.executeQuery().use { rows ->
                    if (rows.next()) OriginalInvoice(rows.getString(1), rows.getTimestamp(2).toInstant()) else null
                }
            }
        } else {
            null
        }

        val sequenceName = when (request.kind) {
            DocumentKind.INVOICE -> "invoice_number_seq"
            DocumentKind.CREDIT_NOTE -> "credit_note_number_seq"
        }
        val sequence = connection.createStatement().use { statement ->
            statement.executeQuery("SELECT nextval('$sequenceName')").use { rows ->
                rows.next()
                rows.getLong(1)
            }
        }

        val document = make(sequence, invoice)
        val saved = connection.prepareStatement(
            "INSERT INTO documents ($COLUMNS) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now()) RETURNING $COLUMNS",
        ).use { statement ->
            statement.setString(1, document.number)
            statement.setString(2, document.kind.name)
            statement.setLong(3, document.orderId)
            statement.setString(4, document.userId)
            statement.setString(5, document.customerName)
            statement.setString(6, document.customerEmail)
            statement.setLong(7, document.amountPaise)
            statement.setString(8, document.invoiceNumber)
            statement.setString(9, document.file.relativePath)
            statement.setLong(10, document.file.sizeBytes)
            statement.setString(11, document.file.sha256)
            statement.setTimestamp(12, Timestamp.from(document.issuedAt))
            statement.executeQuery().use { rows ->
                rows.next()
                readDocument(rows)
            }
        }
        return IssueResult.Created(saved)
    }

    override fun find(number: String): Document? = withConnection { connection ->
        connection.prepareStatement("SELECT $COLUMNS FROM documents WHERE number = ?").use { statement ->
            statement.setString(1, number)
            statement.executeQuery().use { rows -> if (rows.next()) readDocument(rows) else null }
        }
    }

    override fun forUser(userId: String, page: Int, pageSize: Int): Page<Document> =
        pageOf("WHERE user_id = ?", listOf(userId), page, pageSize)

    override fun forOrder(userId: String, orderId: Long): List<Document> = withConnection { connection ->
        connection.prepareStatement(
            "SELECT $COLUMNS FROM documents WHERE user_id = ? AND order_id = ? ORDER BY issued_at, number",
        ).use { statement ->
            statement.setString(1, userId)
            statement.setLong(2, orderId)
            statement.executeQuery().use { rows -> readAll(rows) }
        }
    }

    override fun adminList(filter: AdminFilter, page: Int, pageSize: Int): Page<Document> {
        val conditions = mutableListOf<String>()
        val values = mutableListOf<Any>()
        filter.kind?.let { conditions += "kind = ?"; values += it.name }
        filter.issuedFrom?.let { conditions += "issued_at >= ?"; values += Timestamp.from(it) }
        filter.issuedBefore?.let { conditions += "issued_at < ?"; values += Timestamp.from(it) }
        filter.orderId?.let { conditions += "order_id = ?"; values += it }
        val where = if (conditions.isEmpty()) "" else "WHERE " + conditions.joinToString(" AND ")
        return pageOf(where, values, page, pageSize)
    }

    /** Newest first. The number breaks ties, so paging never skips or repeats a row. */
    private fun pageOf(where: String, values: List<Any>, page: Int, pageSize: Int): Page<Document> =
        withConnection { connection ->
            val total = connection.prepareStatement("SELECT count(*) FROM documents $where").use { statement ->
                bind(statement, values)
                statement.executeQuery().use { rows -> rows.next(); rows.getLong(1) }
            }
            val items = connection.prepareStatement(
                "SELECT $COLUMNS FROM documents $where ORDER BY issued_at DESC, number DESC LIMIT ? OFFSET ?",
            ).use { statement ->
                bind(statement, values)
                statement.setInt(values.size + 1, pageSize)
                statement.setLong(values.size + 2, (page - 1).toLong() * pageSize)
                statement.executeQuery().use { rows -> readAll(rows) }
            }
            Page(items, page, pageSize, total)
        }

    private fun bind(statement: PreparedStatement, values: List<Any>) {
        values.forEachIndexed { index, value -> statement.setObject(index + 1, value) }
    }

    private fun readAll(rows: ResultSet): List<Document> {
        val documents = mutableListOf<Document>()
        while (rows.next()) documents += readDocument(rows)
        return documents
    }

    private fun readDocument(rows: ResultSet) = Document(
        number = rows.getString("number"),
        kind = DocumentKind.valueOf(rows.getString("kind")),
        orderId = rows.getLong("order_id"),
        userId = rows.getString("user_id"),
        customerName = rows.getString("customer_name"),
        customerEmail = rows.getString("customer_email"),
        amountPaise = rows.getLong("amount_paise"),
        invoiceNumber = rows.getString("invoice_number"),
        filePath = rows.getString("file_path"),
        sizeBytes = rows.getLong("size_bytes"),
        sha256 = rows.getString("sha256"),
        issuedAt = rows.getTimestamp("issued_at").toInstant(),
        createdAt = rows.getTimestamp("created_at").toInstant(),
    )

    private fun <T> withConnection(work: (Connection) -> T): T =
        try {
            dataSource.connection.use(work)
        } catch (problem: SQLException) {
            throw StoreException(problem.message ?: "database error", problem)
        }
}
