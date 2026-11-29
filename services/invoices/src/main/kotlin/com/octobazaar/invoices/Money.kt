package com.octobazaar.invoices

// Every amount is a whole number of paise. ₹24,999.00 is 2499900.

const val RUPEE = "₹"

/**
 * "₹24,999.00". India groups digits as 1,23,45,678: the last three together,
 * then groups of two. The shop and the admin panel show the same text.
 */
fun formatRupees(paise: Long): String {
    require(paise >= 0) { "an amount on a document is never negative" }
    val rupees = paise / 100
    val rest = paise % 100
    return "$RUPEE${groupIndian(rupees)}.${rest.toString().padStart(2, '0')}"
}

fun groupIndian(number: Long): String {
    val digits = number.toString()
    if (digits.length <= 3) return digits
    val lastThree = digits.takeLast(3)
    val front = digits.dropLast(3)
    // Pairs from the right: "1234" becomes "12,34".
    val pairs = front.reversed().chunked(2).map { it.reversed() }.reversed()
    return pairs.joinToString(",") + "," + lastThree
}

private val ONES = listOf(
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
    "Seventeen", "Eighteen", "Nineteen",
)
private val TENS = listOf("", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety")

/**
 * The amount in words, the way Indian invoices print it, with lakh and crore.
 * 2499950 becomes "Rupees Twenty Four Thousand Nine Hundred Ninety Nine and Fifty Paise Only".
 */
fun rupeesInWords(paise: Long): String {
    require(paise >= 0) { "an amount on a document is never negative" }
    val rupees = paise / 100
    val rest = (paise % 100).toInt()
    val rupeeWords = if (rupees == 0L) "Zero" else wholeNumberInWords(rupees)
    val paiseWords = if (rest == 0) "" else " and ${belowHundred(rest)} Paise"
    return "Rupees $rupeeWords$paiseWords Only"
}

private fun wholeNumberInWords(number: Long): String {
    val parts = mutableListOf<String>()
    var left = number
    val crores = left / 1_00_00_000
    left %= 1_00_00_000
    val lakhs = left / 1_00_000
    left %= 1_00_000
    val thousands = left / 1_000
    left %= 1_000
    val hundreds = left / 100
    val belowHundred = (left % 100).toInt()

    // Anything over 99 crore is still read in crores, such as "One Hundred Crore".
    if (crores > 0) parts += "${wholeNumberInWords(crores)} Crore"
    if (lakhs > 0) parts += "${belowHundred(lakhs.toInt())} Lakh"
    if (thousands > 0) parts += "${belowHundred(thousands.toInt())} Thousand"
    if (hundreds > 0) parts += "${ONES[hundreds.toInt()]} Hundred"
    if (belowHundred > 0) parts += belowHundred(belowHundred)
    return parts.joinToString(" ")
}

private fun belowHundred(number: Int): String =
    if (number < 20) {
        ONES[number]
    } else {
        listOf(TENS[number / 10], ONES[number % 10]).filter { it.isNotEmpty() }.joinToString(" ")
    }
