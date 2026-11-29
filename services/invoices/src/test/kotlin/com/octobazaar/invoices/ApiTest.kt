package com.octobazaar.invoices

import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readRawBytes
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse

class ApiTest {
    @TempDir
    lateinit var folder: Path

    private val store = FakeStore()
    private lateinit var files: InvoiceFiles
    private lateinit var metrics: Metrics

    @BeforeEach
    fun setUp() {
        files = InvoiceFiles(folder)
        metrics = Metrics(files)
        val issuer = Issuer(store, files) { "%PDF-1.7 fake ${it.number}".toByteArray() }
        val now = Instant.parse("2026-11-29T00:00:00Z")
        // Customer 7 has order 42, paid and then refunded. Customer 8 has order 50, paid.
        issuer.handle(orderEvent("ORDER_PAID", "e-1", occurredAt = "2026-11-20T10:00:00Z"), now)
        issuer.handle(
            orderEvent("ORDER_REFUNDED", "e-2", status = "CANCELLED", occurredAt = "2026-11-21T10:00:00Z"),
            now,
        )
        issuer.handle(orderEvent("ORDER_PAID", "e-3", orderId = 50, userId = "8", occurredAt = "2026-11-25T10:00:00Z"), now)
    }

    @AfterEach
    fun tearDown() = metrics.close()

    private fun withApp(test: suspend ApplicationTestBuilder.() -> Unit) = testApplication {
        application { invoicesApi(AppContext(store, files, TokenChecker(SECRET), metrics)) }
        test()
    }

    private suspend fun ApplicationTestBuilder.call(path: String, token: String? = null): HttpResponse =
        client.get(path) { if (token != null) header(HttpHeaders.Authorization, "Bearer $token") }

    private suspend fun HttpResponse.json(): JsonObject = Json.parseToJsonElement(bodyAsText()).jsonObject

    private suspend fun HttpResponse.error(): String = json().getValue("error").jsonPrimitive.content

    private fun JsonObject.numbers() = getValue("items").jsonArray.map { it.jsonObject.getValue("number").jsonPrimitive.content }

    @Test
    fun `a customer lists their own documents, newest first`() = withApp {
        val response = call("/api/invoices/me/documents", Tokens.customer("7"))
        assertEquals(HttpStatusCode.OK, response.status)
        val body = response.json()
        assertEquals(listOf("CN-2026-000001", "INV-2026-000001"), body.numbers())
        assertEquals("2", body.getValue("total").jsonPrimitive.content)
        assertEquals("1", body.getValue("totalPages").jsonPrimitive.content)

        val first = body.getValue("items").jsonArray[0].jsonObject
        assertEquals("CREDIT_NOTE", first.getValue("kind").jsonPrimitive.content)
        assertEquals("42", first.getValue("orderId").jsonPrimitive.content)
        assertEquals("INV-2026-000001", first.getValue("invoiceNumber").jsonPrimitive.content)
        assertEquals("2026-11-21T10:00:00Z", first.getValue("issuedAt").jsonPrimitive.content)
        assertEquals("/api/invoices/documents/CN-2026-000001/pdf", first.getValue("downloadUrl").jsonPrimitive.content)
        // The customer view leaves out the staff fields.
        assertFalse(first.containsKey("customerEmail"))

        val paged = call("/api/invoices/me/documents?page=2&pageSize=1", Tokens.customer("7")).json()
        assertEquals(listOf("INV-2026-000001"), paged.numbers())
    }

    @Test
    fun `the documents of one order, and nothing from someone else's order`() = withApp {
        val own = call("/api/invoices/me/orders/42", Tokens.customer("7")).json()
        assertEquals("42", own.getValue("orderId").jsonPrimitive.content)
        assertEquals(listOf("INV-2026-000001", "CN-2026-000001"), own.numbers())

        val other = call("/api/invoices/me/orders/42", Tokens.customer("8"))
        assertEquals(HttpStatusCode.OK, other.status)
        assertEquals(emptyList(), other.json().numbers())

        assertEquals(HttpStatusCode.BadRequest, call("/api/invoices/me/orders/abc", Tokens.customer("7")).status)
    }

    @Test
    fun `a login is needed`() = withApp {
        val none = call("/api/invoices/me/documents")
        assertEquals(HttpStatusCode.Unauthorized, none.status)
        assertEquals("Log in first", none.error())
        assertEquals(HttpStatusCode.Unauthorized, call("/api/invoices/me/documents", "not.a.token").status)
        assertEquals(
            HttpStatusCode.Unauthorized,
            call("/api/invoices/documents/INV-2026-000001/pdf", Tokens.sign("7", expiresIn = -1)).status,
        )
    }

    @Test
    fun `the owner downloads the PDF with its file name`() = withApp {
        val response = call("/api/invoices/documents/INV-2026-000001/pdf", Tokens.customer("7"))
        assertEquals(HttpStatusCode.OK, response.status)
        assertEquals("application/pdf", response.headers[HttpHeaders.ContentType])
        assertEquals("attachment; filename=\"INV-2026-000001.pdf\"", response.headers[HttpHeaders.ContentDisposition])
        assertEquals("private, no-store", response.headers[HttpHeaders.CacheControl])
        assertEquals("%PDF-1.7 fake INV-2026-000001", response.readRawBytes().decodeToString())
    }

    @Test
    fun `anyone else gets 404, the same as for a number that does not exist`() = withApp {
        val stranger = call("/api/invoices/documents/INV-2026-000001/pdf", Tokens.customer("8"))
        assertEquals(HttpStatusCode.NotFound, stranger.status)
        assertEquals("Document not found", stranger.error())
        val missing = call("/api/invoices/documents/INV-2026-999999/pdf", Tokens.customer("7"))
        assertEquals("Document not found", missing.error())
        assertEquals(HttpStatusCode.NotFound, call("/api/invoices/documents/..%2F..%2Fetc/pdf", Tokens.customer("7")).status)
    }

    @Test
    fun `staff can download any document, by either path`() = withApp {
        assertEquals(HttpStatusCode.OK, call("/api/invoices/documents/INV-2026-000002/pdf", Tokens.admin()).status)
        val response = call("/api/invoices/admin/documents/CN-2026-000001/pdf", Tokens.admin())
        assertEquals(HttpStatusCode.OK, response.status)
        assertEquals("attachment; filename=\"CN-2026-000001.pdf\"", response.headers[HttpHeaders.ContentDisposition])

        val customer = call("/api/invoices/admin/documents/INV-2026-000001/pdf", Tokens.customer("7"))
        assertEquals(HttpStatusCode.Forbidden, customer.status)
        assertEquals("Admins only", customer.error())
        assertEquals(HttpStatusCode.NotFound, call("/api/invoices/admin/documents/INV-2026-000404/pdf", Tokens.admin()).status)
    }

    @Test
    fun `the staff list filters by kind, dates and order`() = withApp {
        val all = call("/api/invoices/admin/documents", Tokens.admin()).json()
        assertEquals(listOf("INV-2026-000002", "CN-2026-000001", "INV-2026-000001"), all.numbers())
        val first = all.getValue("items").jsonArray[0].jsonObject
        assertEquals("8", first.getValue("userId").jsonPrimitive.content)
        assertEquals("demo.customer@example.com", first.getValue("customerEmail").jsonPrimitive.content)
        assertEquals("/api/invoices/admin/documents/INV-2026-000002/pdf", first.getValue("downloadUrl").jsonPrimitive.content)

        assertEquals(
            listOf("CN-2026-000001"),
            call("/api/invoices/admin/documents?kind=CREDIT_NOTE", Tokens.admin()).json().numbers(),
        )
        assertEquals(
            listOf("INV-2026-000002"),
            call("/api/invoices/admin/documents?orderId=50", Tokens.admin()).json().numbers(),
        )
        // Both days count, in India time.
        assertEquals(
            listOf("CN-2026-000001", "INV-2026-000001"),
            call("/api/invoices/admin/documents?from=2026-11-20&to=2026-11-21", Tokens.admin()).json().numbers(),
        )
        assertEquals(
            listOf("INV-2026-000002"),
            call("/api/invoices/admin/documents?from=2026-11-22", Tokens.admin()).json().numbers(),
        )
        val paged = call("/api/invoices/admin/documents?pageSize=2&page=2", Tokens.admin()).json()
        assertEquals(listOf("INV-2026-000001"), paged.numbers())
        assertEquals("2", paged.getValue("totalPages").jsonPrimitive.content)
    }

    @Test
    fun `wrong filters get 400 with a plain message, and customers get 403`() = withApp {
        val cases = mapOf(
            "kind=REFUND" to "kind must be INVOICE or CREDIT_NOTE",
            "from=29-11-2026" to "from must be a date such as 2026-11-29",
            "from=2026-11-30&to=2026-11-01" to "from must be on or before to",
            "orderId=-3" to "orderId must be a whole number",
            "page=0" to "page must be a whole number from 1",
            "pageSize=51" to "pageSize must be 1 to 50",
        )
        for ((query, message) in cases) {
            val response = call("/api/invoices/admin/documents?$query", Tokens.admin())
            assertEquals(HttpStatusCode.BadRequest, response.status, query)
            assertEquals(message, response.error())
        }
        assertEquals(HttpStatusCode.Forbidden, call("/api/invoices/admin/documents", Tokens.customer("7")).status)
    }

    @Test
    fun `a PDF gone from the folder or changed on disk gets 500 and a metric`() = withApp {
        Files.delete(folder.resolve("2026/11/INV-2026-000001.pdf"))
        val missing = call("/api/invoices/documents/INV-2026-000001/pdf", Tokens.customer("7"))
        assertEquals(HttpStatusCode.InternalServerError, missing.status)
        assertEquals("The PDF of INV-2026-000001 is missing", missing.error())

        Files.writeString(folder.resolve("2026/11/CN-2026-000001.pdf"), "%PDF changed")
        val changed = call("/api/invoices/documents/CN-2026-000001/pdf", Tokens.customer("7"))
        assertEquals(HttpStatusCode.InternalServerError, changed.status)
        assertContains(changed.error(), "has changed since it was made")

        val text = call("/metrics").bodyAsText()
        assertContains(text, """invoices_file_errors_total{problem="missing",service="invoices"} 1.0""")
        assertContains(text, """invoices_file_errors_total{problem="checksum",service="invoices"} 1.0""")
    }

    @Test
    fun `ready checks PostgreSQL and the folder`() = withApp {
        assertEquals(HttpStatusCode.OK, call("/health/live").status)
        val ready = call("/health/ready")
        assertEquals(HttpStatusCode.OK, ready.status)
        assertEquals("""{"status":"ok","postgres":"ok","invoiceDir":"ok"}""", ready.bodyAsText())

        store.down = true
        val noDatabase = call("/health/ready")
        assertEquals(HttpStatusCode.ServiceUnavailable, noDatabase.status)
        assertEquals("connection refused", noDatabase.json().getValue("postgres").jsonPrimitive.content)
        store.down = false

        Files.walk(folder).sorted(Comparator.reverseOrder()).forEach(Files::delete)
        val noFolder = call("/health/ready").json()
        assertEquals("not ready", noFolder.getValue("status").jsonPrimitive.content)
        assertContains(noFolder.getValue("invoiceDir").jsonPrimitive.content, "does not exist")
        assertEquals(HttpStatusCode.OK, call("/health/live").status)
    }

    @Test
    fun `unknown paths and methods answer in JSON`() = withApp {
        val unknown = call("/api/invoices/nothing-here", Tokens.customer("7"))
        assertEquals(HttpStatusCode.NotFound, unknown.status)
        assertEquals("Not found", unknown.error())

        val post = client.post("/api/invoices/me/documents") { header(HttpHeaders.Authorization, "Bearer ${Tokens.customer("7")}") }
        assertEquals(HttpStatusCode.MethodNotAllowed, post.status)
        assertEquals("Method not allowed", post.error())
    }

    @Test
    fun `metrics carry the service label and the route pattern`() = withApp {
        call("/api/invoices/documents/INV-2026-000001/pdf", Tokens.customer("7"))
        call("/api/invoices/documents/INV-2026-000001/pdf", Tokens.customer("8"))
        call("/nowhere")
        val text = call("/metrics").bodyAsText()
        assertContains(
            text,
            """http_requests_total{method="GET",route="/api/invoices/documents/{number}/pdf",service="invoices",status="200"} 1.0""",
        )
        assertContains(
            text,
            """http_requests_total{method="GET",route="/api/invoices/documents/{number}/pdf",service="invoices",status="404"} 1.0""",
        )
        assertContains(text, """http_requests_total{method="GET",route="unmatched",service="invoices",status="404"} 1.0""")
        assertContains(text, "http_request_duration_seconds_bucket{")
        assertContains(text, """invoices_downloads_total{kind="INVOICE",service="invoices"} 1.0""")
        assertContains(text, """invoices_dir_free_bytes{service="invoices"}""")
        assertContains(text, """jvm_memory_used_bytes{area="heap"""")
    }
}
