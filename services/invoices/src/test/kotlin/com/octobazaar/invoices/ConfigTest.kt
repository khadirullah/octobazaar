package com.octobazaar.invoices

import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import java.nio.file.Path
import kotlin.test.assertEquals

class ConfigTest {
    private fun envOf(vararg pairs: Pair<String, String>): (String) -> String? = mapOf(*pairs)::get

    private val database = arrayOf("DB_URL" to "jdbc:postgresql://db:5432/invoices", "DB_USER" to "invoices")

    @Test
    fun `migrate needs only the database`() {
        val config = configForMigrate(envOf(*database))
        assertEquals("jdbc:postgresql://db:5432/invoices", config.dbUrl)
        assertEquals("", config.dbPassword)
        assertThrows<ConfigException> { configForMigrate(envOf("DB_URL" to "jdbc:postgresql://db/x")) }
    }

    @Test
    fun `the server reads every setting with defaults`() {
        val config = configForServer(
            envOf(*database, "KAFKA_BROKERS" to " a:9092 , b:9092 ,", "JWT_SECRET" to SECRET, "INVOICE_DIR" to "/data/invoices"),
        )
        assertEquals(8008, config.port)
        assertEquals("a:9092,b:9092", config.kafkaBrokers)
        assertEquals(Path.of("/data/invoices"), config.invoiceDir)
        assertEquals("info", config.logLevel)

        val custom = configForServer(
            envOf(
                *database, "KAFKA_BROKERS" to "k:9092", "JWT_SECRET" to SECRET, "INVOICE_DIR" to "/data/../pdf",
                "PORT" to "9000", "LOG_LEVEL" to "DEBUG",
            ),
        )
        assertEquals(9000, custom.port)
        assertEquals("debug", custom.logLevel)
        assertEquals(Path.of("/pdf"), custom.invoiceDir)
    }

    @Test
    fun `the server refuses a short secret, a bad port, no brokers or no folder`() {
        val good = arrayOf(*database, "KAFKA_BROKERS" to "k:9092", "JWT_SECRET" to SECRET, "INVOICE_DIR" to "/data")
        configForServer(envOf(*good))
        assertThrows<ConfigException> { configForServer(envOf(*good, "JWT_SECRET" to "short")) }
        assertThrows<ConfigException> { configForServer(envOf(*good, "PORT" to "web")) }
        assertThrows<ConfigException> { configForServer(envOf(*good, "PORT" to "70000")) }
        assertThrows<ConfigException> { configForServer(envOf(*good, "KAFKA_BROKERS" to " ")) }
        assertThrows<ConfigException> { configForServer(envOf(*good, "INVOICE_DIR" to "")) }
    }
}
