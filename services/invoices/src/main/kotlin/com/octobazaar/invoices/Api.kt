package com.octobazaar.invoices

// The HTTP side: routes, login checks, health, metrics and a log line per request.
//
// Customer:  GET /api/invoices/me/documents             my invoices and credit notes, newest first
//            GET /api/invoices/me/orders/{orderId}      the documents of one of my orders
// Owner or staff:
//            GET /api/invoices/documents/{number}/pdf   download one PDF
// Staff:     GET /api/invoices/admin/documents          every document, with filters
//            GET /api/invoices/admin/documents/{number}/pdf

import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.createApplicationPlugin
import io.ktor.server.application.hooks.ResponseSent
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.plugins.statuspages.StatusPages
import io.ktor.server.request.httpMethod
import io.ktor.server.request.path
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytes
import io.ktor.server.response.respondText
import io.ktor.server.routing.RoutingNode
import io.ktor.server.routing.RoutingRoot
import io.ktor.server.routing.get
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import io.ktor.util.AttributeKey
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.slf4j.LoggerFactory
import java.time.Duration
import java.time.LocalDate
import java.time.format.DateTimeParseException

private val log = LoggerFactory.getLogger("com.octobazaar.invoices.Api")

/** Everything the routes need. The tests pass a fake store and a temporary folder. */
class AppContext(
    val store: DocumentStore,
    val files: InvoiceFiles,
    val tokens: TokenChecker,
    val metrics: Metrics,
)

/** Every error goes out as {"error": "..."}, with a fitting status code. */
class ApiException(val status: HttpStatusCode, message: String) : RuntimeException(message)

@Serializable
data class ErrorBody(val error: String)

@Serializable
data class DocumentView(
    val number: String,
    val kind: String,
    val orderId: String,
    val amountPaise: Long,
    val issuedAt: String,
    val invoiceNumber: String?,
    val fileName: String,
    val sizeBytes: Long,
    val sha256: String,
    val downloadUrl: String,
)

@Serializable
data class AdminDocumentView(
    val number: String,
    val kind: String,
    val orderId: String,
    val userId: String,
    val customerName: String,
    val customerEmail: String,
    val amountPaise: Long,
    val issuedAt: String,
    val createdAt: String,
    val invoiceNumber: String?,
    val fileName: String,
    val sizeBytes: Long,
    val sha256: String,
    val downloadUrl: String,
)

@Serializable
data class PageView<T>(val items: List<T>, val page: Int, val pageSize: Int, val total: Long, val totalPages: Long)

@Serializable
data class OrderDocumentsView(val orderId: String, val items: List<DocumentView>)

fun Document.toView() = DocumentView(
    number = number,
    kind = kind.name,
    orderId = orderId.toString(),
    amountPaise = amountPaise,
    issuedAt = issuedAt.toString(),
    invoiceNumber = invoiceNumber,
    fileName = fileName,
    sizeBytes = sizeBytes,
    sha256 = sha256,
    downloadUrl = "/api/invoices/documents/$number/pdf",
)

fun Document.toAdminView() = AdminDocumentView(
    number = number,
    kind = kind.name,
    orderId = orderId.toString(),
    userId = userId,
    customerName = customerName,
    customerEmail = customerEmail,
    amountPaise = amountPaise,
    issuedAt = issuedAt.toString(),
    createdAt = createdAt.toString(),
    invoiceNumber = invoiceNumber,
    fileName = fileName,
    sizeBytes = sizeBytes,
    sha256 = sha256,
    downloadUrl = "/api/invoices/admin/documents/$number/pdf",
)

fun <T, V> Page<T>.toView(convert: (T) -> V) = PageView(items.map(convert), page, pageSize, total, totalPages)

const val MAX_PAGE_SIZE = 50
const val DEFAULT_PAGE_SIZE = 20

private val RouteKey = AttributeKey<String>("route")
private val StartedKey = AttributeKey<Long>("started")

/** "/api/invoices/documents/{number}/pdf/(method:GET)" becomes "/api/invoices/documents/{number}/pdf". */
fun routeLabel(route: RoutingNode): String = route.toString().replace(Regex("/\\(method:[A-Z]+\\)$"), "")

/** Counts every request under its route pattern and logs one line per request. */
private fun requestTracking(metrics: Metrics) = createApplicationPlugin("RequestTracking") {
    onCall { call -> call.attributes.put(StartedKey, System.nanoTime()) }
    on(ResponseSent) { call ->
        // A 404 from the router is sent twice, once empty and once with the JSON
        // body, so the start time is taken out to count each request once.
        val started = call.attributes.getOrNull(StartedKey) ?: return@on
        call.attributes.remove(StartedKey)
        val elapsed = Duration.ofNanos(System.nanoTime() - started)
        val method = call.request.httpMethod.value
        val path = call.request.path()
        val status = call.response.status()?.value ?: 0
        metrics.request(method, call.attributes.getOrNull(RouteKey) ?: "unmatched", status, elapsed)
        // The log line holds the path only. The query string and the headers,
        // where the login token travels, are never logged.
        if (!path.startsWith("/health") && path != "/metrics") {
            log.atInfo()
                .addKeyValue("method", method)
                .addKeyValue("path", path)
                .addKeyValue("status", status)
                .addKeyValue("durationMs", elapsed.toMillis())
                .log("request")
        }
    }
}

fun Application.invoicesApi(app: AppContext) {
    // Health checks run on their own threads, so a hung database call cannot block a request thread.
    val healthScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    install(ContentNegotiation) { json(Json { encodeDefaults = true }) }
    install(StatusPages) {
        exception<ApiException> { call, problem -> call.respond(problem.status, ErrorBody(problem.message ?: "")) }
        exception<AuthException> { call, problem ->
            val message = when (problem.problem) {
                AuthProblem.NO_TOKEN -> "Log in first"
                AuthProblem.BAD_TOKEN -> "Your login has expired or is not valid, log in again"
            }
            call.respond(HttpStatusCode.Unauthorized, ErrorBody(message))
        }
        exception<Throwable> { call, problem ->
            log.atError().setCause(problem).addKeyValue("path", call.request.path()).log("request failed")
            call.respond(HttpStatusCode.InternalServerError, ErrorBody("Something went wrong"))
        }
        status(HttpStatusCode.NotFound) { call, _ -> call.respond(HttpStatusCode.NotFound, ErrorBody("Not found")) }
        status(HttpStatusCode.MethodNotAllowed) { call, _ ->
            call.respond(HttpStatusCode.MethodNotAllowed, ErrorBody("Method not allowed"))
        }
    }
    install(requestTracking(app.metrics))
    monitor.subscribe(RoutingRoot.RoutingCallStarted) { call -> call.attributes.put(RouteKey, routeLabel(call.route)) }

    routing {
        get("/health/live") { call.respond(buildJsonObject { put("status", "ok") }) }

        get("/health/ready") {
            val database = healthScope.async {
                try {
                    app.store.ping()
                    "ok"
                } catch (problem: Exception) {
                    problem.message ?: "error"
                }
            }
            val postgres = withTimeoutOrNull(2_000) { database.await() } ?: "no answer within 2 seconds"
            val folder = withContext(Dispatchers.IO) { app.files.problem() } ?: "ok"
            val ready = postgres == "ok" && folder == "ok"
            call.respond(
                if (ready) HttpStatusCode.OK else HttpStatusCode.ServiceUnavailable,
                buildJsonObject {
                    put("status", if (ready) "ok" else "not ready")
                    put("postgres", postgres)
                    put("invoiceDir", folder)
                },
            )
        }

        get("/metrics") {
            call.respondText(app.metrics.render(), ContentType.parse("text/plain; version=0.0.4; charset=utf-8"))
        }

        route("/api/invoices") {
            get("/me/documents") {
                val user = loggedIn(app, call)
                val (page, pageSize) = paging(call)
                val result = blocking { app.store.forUser(user.id, page, pageSize) }
                call.respond(result.toView { it.toView() })
            }

            get("/me/orders/{orderId}") {
                val user = loggedIn(app, call)
                val orderId = positiveId(call.parameters["orderId"]) ?: throw ApiException(
                    HttpStatusCode.BadRequest,
                    "The order id must be a whole number",
                )
                // Another customer's order looks the same as an order with no documents yet.
                val documents = blocking { app.store.forOrder(user.id, orderId) }
                call.respond(OrderDocumentsView(orderId.toString(), documents.map { it.toView() }))
            }

            get("/documents/{number}/pdf") {
                val user = loggedIn(app, call)
                val document = findDocument(app, call.parameters["number"])
                // Someone else's document answers 404, so nobody learns which numbers exist.
                if (document == null || (document.userId != user.id && !user.isAdmin)) {
                    throw ApiException(HttpStatusCode.NotFound, "Document not found")
                }
                sendPdf(app, call, document)
            }

            get("/admin/documents") {
                admin(app, call)
                val filter = adminFilter(call)
                val (page, pageSize) = paging(call)
                val result = blocking { app.store.adminList(filter, page, pageSize) }
                call.respond(result.toView { it.toAdminView() })
            }

            get("/admin/documents/{number}/pdf") {
                admin(app, call)
                val document = findDocument(app, call.parameters["number"])
                    ?: throw ApiException(HttpStatusCode.NotFound, "Document not found")
                sendPdf(app, call, document)
            }
        }
    }
}

private suspend fun <T> blocking(work: () -> T): T = withContext(Dispatchers.IO) { work() }

private fun loggedIn(app: AppContext, call: ApplicationCall): User =
    app.tokens.userFrom(call.request.headers[HttpHeaders.Authorization])

private fun admin(app: AppContext, call: ApplicationCall): User {
    val user = loggedIn(app, call)
    if (!user.isAdmin) throw ApiException(HttpStatusCode.Forbidden, "Admins only")
    return user
}

private suspend fun findDocument(app: AppContext, number: String?): Document? {
    if (number == null || !looksLikeDocumentNumber(number)) return null
    return blocking { app.store.find(number) }
}

/** Reads the PDF from the folder and checks it is the file that was made. */
private suspend fun sendPdf(app: AppContext, call: ApplicationCall, document: Document) {
    val bytes = blocking { app.files.read(document.filePath) }
    if (bytes == null) {
        app.metrics.fileError("missing")
        log.atError()
            .addKeyValue("number", document.number)
            .addKeyValue("filePath", document.filePath)
            .log("the PDF is missing from INVOICE_DIR")
        throw ApiException(HttpStatusCode.InternalServerError, "The PDF of ${document.number} is missing")
    }
    if (sha256Hex(bytes) != document.sha256) {
        app.metrics.fileError("checksum")
        log.atError()
            .addKeyValue("number", document.number)
            .addKeyValue("filePath", document.filePath)
            .log("the PDF does not match the SHA-256 saved when it was made")
        throw ApiException(HttpStatusCode.InternalServerError, "The PDF of ${document.number} has changed since it was made")
    }
    app.metrics.downloaded(document.kind)
    call.response.header(HttpHeaders.ContentDisposition, "attachment; filename=\"${document.fileName}\"")
    call.response.header(HttpHeaders.CacheControl, "private, no-store")
    call.response.header("X-Content-Type-Options", "nosniff")
    call.respondBytes(bytes, ContentType.Application.Pdf)
}

private fun positiveId(text: String?): Long? =
    text?.takeIf { it.isNotEmpty() && it.all(Char::isDigit) }?.toLongOrNull()?.takeIf { it > 0 }

private fun paging(call: ApplicationCall): Pair<Int, Int> {
    val pageText = call.request.queryParameters["page"]
    val sizeText = call.request.queryParameters["pageSize"]
    val page = if (pageText.isNullOrEmpty()) 1 else pageText.toIntOrNull()?.takeIf { it >= 1 }
        ?: throw ApiException(HttpStatusCode.BadRequest, "page must be a whole number from 1")
    val pageSize = if (sizeText.isNullOrEmpty()) DEFAULT_PAGE_SIZE else sizeText.toIntOrNull()?.takeIf { it in 1..MAX_PAGE_SIZE }
        ?: throw ApiException(HttpStatusCode.BadRequest, "pageSize must be 1 to $MAX_PAGE_SIZE")
    return page to pageSize
}

/**
 * kind is INVOICE or CREDIT_NOTE. from and to are dates in India such as
 * 2026-11-29, and both days count. orderId is one order.
 */
fun parseAdminFilter(kind: String?, from: String?, to: String?, orderId: String?): AdminFilter {
    val kindValue = kind?.takeIf { it.isNotEmpty() }?.let {
        DocumentKind.fromApi(it) ?: throw ApiException(HttpStatusCode.BadRequest, "kind must be INVOICE or CREDIT_NOTE")
    }
    val fromDate = date("from", from)
    val toDate = date("to", to)
    if (fromDate != null && toDate != null && fromDate.isAfter(toDate)) {
        throw ApiException(HttpStatusCode.BadRequest, "from must be on or before to")
    }
    val order = orderId?.takeIf { it.isNotEmpty() }?.let {
        positiveId(it) ?: throw ApiException(HttpStatusCode.BadRequest, "orderId must be a whole number")
    }
    return AdminFilter(
        kind = kindValue,
        issuedFrom = fromDate?.atStartOfDay(INDIA)?.toInstant(),
        issuedBefore = toDate?.plusDays(1)?.atStartOfDay(INDIA)?.toInstant(),
        orderId = order,
    )
}

private fun adminFilter(call: ApplicationCall): AdminFilter {
    val query = call.request.queryParameters
    return parseAdminFilter(query["kind"], query["from"], query["to"], query["orderId"])
}

private fun date(name: String, text: String?): LocalDate? {
    if (text.isNullOrEmpty()) return null
    return try {
        LocalDate.parse(text)
    } catch (problem: DateTimeParseException) {
        throw ApiException(HttpStatusCode.BadRequest, "$name must be a date such as 2026-11-29")
    }
}
