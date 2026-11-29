package com.octobazaar.invoices

import io.jsonwebtoken.JwtException
import io.jsonwebtoken.JwtParser
import io.jsonwebtoken.Jwts
import io.jsonwebtoken.security.Keys

// Checks the login tokens the users service signs. The signature, the issuer,
// the algorithm and the expiry are checked here with the shared JWT_SECRET.
// This service never calls users to check a token.

const val TOKEN_ISSUER = "octobazaar-users"

data class User(val id: String, val email: String, val name: String, val role: String) {
    val isAdmin: Boolean get() = role == "admin"
}

enum class AuthProblem { NO_TOKEN, BAD_TOKEN }

class AuthException(val problem: AuthProblem) : RuntimeException(problem.name)

class TokenChecker(secret: String) {
    private val parser: JwtParser = Jwts.parser()
        .verifyWith(Keys.hmacShaKeyFor(secret.toByteArray(Charsets.UTF_8)))
        .requireIssuer(TOKEN_ISSUER)
        // An expired token is refused at once, the same as in the other services.
        .clockSkewSeconds(0)
        .build()

    /** Reads `Authorization: Bearer <token>` and checks it. */
    fun userFrom(authorizationHeader: String?): User {
        val token = authorizationHeader
            ?.takeIf { it.startsWith("Bearer ") }
            ?.removePrefix("Bearer ")
            ?.trim()
            .orEmpty()
        if (token.isEmpty()) throw AuthException(AuthProblem.NO_TOKEN)
        return check(token)
    }

    fun check(token: String): User {
        val signed = try {
            parser.parseSignedClaims(token)
        } catch (problem: JwtException) {
            throw AuthException(AuthProblem.BAD_TOKEN)
        } catch (problem: IllegalArgumentException) {
            throw AuthException(AuthProblem.BAD_TOKEN)
        }
        // HS256 only. A longer secret would also verify HS384 or HS512, which
        // the users service never signs with.
        if (signed.header.algorithm != "HS256") throw AuthException(AuthProblem.BAD_TOKEN)

        val claims = signed.payload
        if (claims.expiration == null) throw AuthException(AuthProblem.BAD_TOKEN)
        val subject = claims.subject?.trim().orEmpty()
        if (subject.isEmpty()) throw AuthException(AuthProblem.BAD_TOKEN)

        return User(
            id = subject,
            email = claims["email"] as? String ?: "",
            name = claims["name"] as? String ?: "",
            role = claims["role"] as? String ?: "",
        )
    }
}
