package com.octobazaar.invoices

import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import kotlin.test.assertEquals

class MoneyTest {
    @Test
    fun `paise become rupees with two decimals`() {
        assertEquals("₹0.00", formatRupees(0))
        assertEquals("₹0.05", formatRupees(5))
        assertEquals("₹49.00", formatRupees(4900))
        assertEquals("₹799.50", formatRupees(79950))
    }

    @Test
    fun `digits are grouped the Indian way`() {
        assertEquals("₹24,999.00", formatRupees(2_499_900))
        assertEquals("₹1,00,000.00", formatRupees(10_000_000))
        assertEquals("₹12,34,567.89", formatRupees(123_456_789))
        assertEquals("₹1,23,45,678.00", formatRupees(1_234_567_800))
        assertEquals("999", groupIndian(999))
        assertEquals("1,000", groupIndian(1000))
        assertEquals("10,00,00,000", groupIndian(100_000_000))
    }

    @Test
    fun `a negative amount is refused`() {
        assertThrows<IllegalArgumentException> { formatRupees(-1) }
        assertThrows<IllegalArgumentException> { rupeesInWords(-1) }
    }

    @Test
    fun `amounts in words use thousand, lakh and crore`() {
        assertEquals("Rupees Zero Only", rupeesInWords(0))
        assertEquals("Rupees Forty Nine Only", rupeesInWords(4900))
        assertEquals(
            "Rupees Twenty Four Thousand Nine Hundred Ninety Nine and Fifty Paise Only",
            rupeesInWords(2_499_950),
        )
        assertEquals("Rupees One Lakh Only", rupeesInWords(10_000_000))
        assertEquals(
            "Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Eighty Nine Paise Only",
            rupeesInWords(123_456_789),
        )
        assertEquals("Rupees One Crore Ten Only", rupeesInWords(1_000_001_000))
        assertEquals("Rupees One Hundred Crore Only", rupeesInWords(100_000_000_000))
        assertEquals("Rupees Seventeen and One Paise Only", rupeesInWords(1701))
    }
}
