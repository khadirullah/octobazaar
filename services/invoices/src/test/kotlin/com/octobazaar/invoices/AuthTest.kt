package com.octobazaar.invoices

import io.jsonwebtoken.Jwts
import io.jsonwebtoken.security.Keys
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import java.util.Date
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class AuthTest {
    private val checker = TokenChecker(SECRET)

    private fun problemOf(work: () -> Unit): AuthProblem = assertThrows<AuthException> { work() }.problem

    @Test
    fun `reads the user from a good token`() {
        val user = checker.userFrom("Bearer ${Tokens.customer("7")}")
        assertEquals("7", user.id)
        assertEquals("user7@example.com", user.email)
        assertEquals("Demo Customer", user.name)
        assertFalse(user.isAdmin)
        assertTrue(checker.check(Tokens.admin()).isAdmin)
    }

    @Test
    fun `a missing header or another scheme is no token`() {
        assertEquals(AuthProblem.NO_TOKEN, problemOf { checker.userFrom(null) })
        assertEquals(AuthProblem.NO_TOKEN, problemOf { checker.userFrom("Basic abc") })
        assertEquals(AuthProblem.NO_TOKEN, problemOf { checker.userFrom("Bearer ") })
    }

    @Test
    fun `refuses a token signed with another secret`() {
        val token = Tokens.sign("7", secret = "another-secret-that-is-also-32-characters")
        assertEquals(AuthProblem.BAD_TOKEN, problemOf { checker.check(token) })
    }

    @Test
    fun `refuses an expired token at once`() {
        assertEquals(AuthProblem.BAD_TOKEN, problemOf { checker.check(Tokens.sign("7", expiresIn = -5)) })
    }

    @Test
    fun `refuses a token from another issuer or without an expiry`() {
        assertEquals(AuthProblem.BAD_TOKEN, problemOf { checker.check(Tokens.sign("7", issuer = "someone-else")) })

        val noExpiry = Jwts.builder().subject("7").issuer(TOKEN_ISSUER).issuedAt(Date())
            .signWith(Tokens.signingKey, Jwts.SIG.HS256).compact()
        assertEquals(AuthProblem.BAD_TOKEN, problemOf { checker.check(noExpiry) })

        val noSubject = Jwts.builder().issuer(TOKEN_ISSUER).expiration(Date(System.currentTimeMillis() + 60_000))
            .signWith(Tokens.signingKey, Jwts.SIG.HS256).compact()
        assertEquals(AuthProblem.BAD_TOKEN, problemOf { checker.check(noSubject) })
    }

    @Test
    fun `refuses another algorithm, an unsigned token and garbage`() {
        // A 64-character secret is long enough for HS512, so only the algorithm check stops it.
        val longSecret = "x".repeat(64)
        val hs512 = Jwts.builder().subject("7").issuer(TOKEN_ISSUER)
            .expiration(Date(System.currentTimeMillis() + 60_000))
            .signWith(Keys.hmacShaKeyFor(longSecret.toByteArray()), Jwts.SIG.HS512).compact()
        assertEquals(AuthProblem.BAD_TOKEN, problemOf { TokenChecker(longSecret).check(hs512) })

        val unsigned = Jwts.builder().subject("7").issuer(TOKEN_ISSUER)
            .expiration(Date(System.currentTimeMillis() + 60_000)).compact()
        assertEquals(AuthProblem.BAD_TOKEN, problemOf { checker.check(unsigned) })

        assertEquals(AuthProblem.BAD_TOKEN, problemOf { checker.check("not.a.token") })
    }
}
