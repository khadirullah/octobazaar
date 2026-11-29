package com.octobazaar.invoices

import ch.qos.logback.classic.Level
import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.classic.spi.ThrowableProxyUtil
import ch.qos.logback.core.encoder.EncoderBase
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.slf4j.LoggerFactory
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

// Logs one JSON object per line on stdout, in the same shape as the other
// services: time, level, service, message, then the fields of the event.
//
// {"time":"2026-11-29T10:15:00.123Z","level":"info","service":"invoices","message":"invoice made","orderId":42}

const val OWN_LOGGERS = "com.octobazaar.invoices"

/** Logs this service's own lines from `level` up, and only warnings and errors from the libraries. */
fun setLogLevel(level: String) {
    (LoggerFactory.getLogger(OWN_LOGGERS) as Logger).level = Level.toLevel(level, Level.INFO)
}

/** logback.xml names this class as the encoder for stdout. */
class JsonLogEncoder : EncoderBase<ILoggingEvent>() {
    override fun headerBytes(): ByteArray? = null

    override fun footerBytes(): ByteArray? = null

    override fun encode(event: ILoggingEvent): ByteArray {
        val fields = linkedMapOf<String, JsonElement>()
        for (pair in event.keyValuePairs.orEmpty()) {
            fields[pair.key] = jsonValue(pair.value)
        }
        if (!event.loggerName.startsWith(OWN_LOGGERS)) {
            fields["logger"] = JsonPrimitive(event.loggerName)
        }
        event.throwableProxy?.let { thrown ->
            fields["error"] = JsonPrimitive("${thrown.className}: ${thrown.message}")
            fields["stackTrace"] = JsonPrimitive(ThrowableProxyUtil.asString(thrown))
        }
        val line = jsonLine(event.level.toString(), Instant.ofEpochMilli(event.timeStamp), event.formattedMessage, fields)
        return (line + "\n").toByteArray(Charsets.UTF_8)
    }
}

private val TIME = DateTimeFormatter.ISO_INSTANT

/** Builds one log line. Kept apart from logback so it can be tested. */
fun jsonLine(level: String, time: Instant, message: String?, fields: Map<String, JsonElement>): String {
    val line = linkedMapOf<String, JsonElement>(
        "time" to JsonPrimitive(TIME.format(time.truncatedTo(ChronoUnit.MILLIS))),
        "level" to JsonPrimitive(level.lowercase()),
        "service" to JsonPrimitive("invoices"),
        "message" to JsonPrimitive(message.orEmpty()),
    )
    for ((key, value) in fields) {
        if (key !in line) line[key] = value
    }
    return JsonObject(line).toString()
}

private fun jsonValue(value: Any?): JsonElement =
    when (value) {
        null -> JsonPrimitive(null as String?)
        is Number -> JsonPrimitive(value)
        is Boolean -> JsonPrimitive(value)
        else -> JsonPrimitive(value.toString())
    }
