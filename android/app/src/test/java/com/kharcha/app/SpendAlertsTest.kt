package com.kharcha.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SpendAlertsTest {
    @Test fun hdfcCardUpiOnSeparateLines() {
        val s = SpendAlerts.parse("VM-HDFCBK-S", "Txn Rs.45.00\nOn HDFC Bank Card 5678\nAt *cnoz@paytm \nby UPI 436512345690\nOn 26-12\nNot You?")!!
        assertEquals(45.0, s.amount, 0.001)
        assertEquals("*cnoz@paytm", s.payee)
    }

    @Test fun namedPayee() {
        val s = SpendAlerts.parse("JD-HDFCBK", "Sent Rs.450.00\nFrom HDFC Bank A/C *1234\nTo APOLLO PHARMACY\nOn 26/12/26\nRef 123456789012")!!
        assertEquals(450.0, s.amount, 0.001)
        assertEquals("APOLLO PHARMACY", s.payee)
    }

    @Test fun axisUpiLine() {
        val s = SpendAlerts.parse("AX-AXISBK-S", "INR 70.00 debited\nA/c no. XX1234\n08-11-26, 16:20:43\nUPI/P2M/123456789012/GANESH TIFFIN CENTRE\nNot you? SMS BLOCKUPI")!!
        assertEquals("GANESH TIFFIN CENTRE", s.payee)
    }

    @Test fun ignoresOtpsMerchantsAndCredits() {
        assertNull(SpendAlerts.parse("VM-HDFCBK", "OTP for txn of Rs 500 is 123456"))
        assertNull(SpendAlerts.parse("VM-SWIGGY", "Your order of Rs 450 is paid"))
        assertNull(SpendAlerts.parse("AD-HDFCBK-S", "PAYMENT OF Rs. 5000.00 RECEIVED TOWARDS YOUR CREDIT CARD ENDING WITH 1234"))
        assertNull(SpendAlerts.parse("VM-HDFCBK", "Rs 5000 credited to your A/c *1234"))
    }
}
