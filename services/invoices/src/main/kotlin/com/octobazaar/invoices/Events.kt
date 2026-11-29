package com.octobazaar.invoices

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.time.Instant
import java.time.format.DateTimeParseException

// Reads order events. The envelope and the order snapshot in `data` are
// described in docs/events.md. Only ORDER_PAID and ORDER_REFUNDED matter here.

const val ORDER_EVENTS_TOPIC = "order-events"
const val CONSUMER_GROUP = "invoices"
const val ORDER_PAID = "ORDER_PAID"
const val ORDER_REFUNDED = "ORDER_REFUNDED"

/** A message that can never be applied, however often it is tried. */
class InvalidEvent(message: String) : RuntimeException(message)

/** The outer shape of every message on every topic. */
data class Envelope(
    val eventId: String,
    val type: String,
    val occurredAt: Instant?,
    val orderId: Long?,
    val data: JsonObject,
)

fun parseEnvelope(payload: ByteArray): Envelope {
    val root = try {
        Json.parseToJsonElement(payload.decodeToString())
    } catch (problem: Exception) {
        throw InvalidEvent("message is not a JSON event")
    }
    if (root !is JsonObject) throw InvalidEvent("message is not a JSON event")

    val eventId = text(root["eventId"])
    val type = text(root["type"])
    if (eventId == null || type == null) throw InvalidEvent("event has no eventId or type")

    val occurredAt = text(root["occurredAt"])?.let {
        try {
            Instant.parse(it)
        } catch (problem: DateTimeParseException) {
            throw InvalidEvent("occurredAt is not an ISO time")
        }
    }
    return Envelope(
        eventId = eventId,
        type = type,
        occurredAt = occurredAt,
        orderId = id(root["orderId"]),
        data = root["data"] as? JsonObject ?: JsonObject(emptyMap()),
    )
}

/** One line of an order, with the price it was sold at. */
data class OrderLine(val productId: String, val name: String, val quantity: Int, val unitPricePaise: Long) {
    val lineTotalPaise: Long get() = unitPricePaise * quantity
}

data class Address(
    val fullName: String,
    val phone: String,
    val line1: String,
    val line2: String,
    val city: String,
    val state: String,
    val pincode: String,
)

/** The order as the event saw it. Prices are the ones the customer paid. */
data class OrderSnapshot(
    val orderId: Long,
    val userId: String,
    val customerName: String,
    val customerEmail: String,
    val status: String,
    val totalPaise: Long,
    val items: List<OrderLine>,
    val shippingAddress: Address?,
) {
    val subtotalPaise: Long get() = items.sumOf { it.lineTotalPaise }

    /** The snapshot has no shipping field. The total is items plus shipping, so the difference is the shipping fee. */
    val shippingPaise: Long get() = totalPaise - subtotalPaise
}

/** Reads the order snapshot in `data`. Throws [InvalidEvent] for one that can never make a document. */
fun parseOrder(envelope: Envelope): OrderSnapshot {
    val data = envelope.data
    val orderId = id(data["orderId"]) ?: envelope.orderId ?: throw InvalidEvent("order event has no order id")
    val userId = text(data["userId"]) ?: throw InvalidEvent("order event has no userId")
    val totalPaise = whole(data["totalPaise"]) ?: throw InvalidEvent("order event has no totalPaise")
    if (totalPaise < 0) throw InvalidEvent("totalPaise is negative")

    val rawItems = data["items"] as? JsonArray ?: throw InvalidEvent("order event has no items")
    val items = rawItems.mapIndexed { index, element ->
        val item = element as? JsonObject ?: throw InvalidEvent("item ${index + 1} is not an object")
        val productId = text(item["productId"]) ?: throw InvalidEvent("item ${index + 1} has no productId")
        val quantity = whole(item["quantity"])
        if (quantity == null || quantity < 1 || quantity > Int.MAX_VALUE) {
            throw InvalidEvent("item ${index + 1} has no valid quantity")
        }
        val unitPrice = whole(item["unitPricePaise"])
        if (unitPrice == null || unitPrice < 0) throw InvalidEvent("item ${index + 1} has no valid unitPricePaise")
        OrderLine(
            productId = productId,
            name = text(item["name"]) ?: productId,
            quantity = quantity.toInt(),
            unitPricePaise = unitPrice,
        )
    }
    if (items.isEmpty()) throw InvalidEvent("order event has no items")

    val snapshot = OrderSnapshot(
        orderId = orderId,
        userId = userId,
        customerName = text(data["customerName"]) ?: "",
        customerEmail = text(data["customerEmail"]) ?: "",
        status = text(data["status"]) ?: "",
        totalPaise = totalPaise,
        items = items,
        shippingAddress = address(data["shippingAddress"]),
    )
    if (snapshot.shippingPaise < 0) throw InvalidEvent("totalPaise is less than the sum of the items")
    return snapshot
}

private fun address(element: JsonElement?): Address? {
    val fields = element as? JsonObject ?: return null
    return Address(
        fullName = text(fields["fullName"]) ?: "",
        phone = text(fields["phone"]) ?: "",
        line1 = text(fields["line1"]) ?: "",
        line2 = text(fields["line2"]) ?: "",
        city = text(fields["city"]) ?: "",
        state = text(fields["state"]) ?: "",
        pincode = text(fields["pincode"]) ?: "",
    )
}

/** A string or a number, as trimmed text. Null for anything else or blank text. */
private fun text(element: JsonElement?): String? {
    if (element == null || element is JsonNull || element !is JsonPrimitive) return null
    return element.content.trim().takeIf { it.isNotEmpty() }
}

/** An id sent either as a JSON number (42) or a string ("42"). Only positive ids count. */
private fun id(element: JsonElement?): Long? = text(element)?.toLongOrNull()?.takeIf { it > 0 }

/** A whole number sent as a JSON number. */
private fun whole(element: JsonElement?): Long? {
    val primitive = element as? JsonPrimitive ?: return null
    if (primitive.isString) return null
    return primitive.longOrNull
}
