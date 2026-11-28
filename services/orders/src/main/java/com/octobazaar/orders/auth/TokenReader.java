package com.octobazaar.orders.auth;

import com.octobazaar.orders.OctobazaarProperties;
import com.octobazaar.orders.api.ApiException;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jws;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.JwtParser;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.nio.charset.StandardCharsets;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * Checks the login token the users service signed with the shared JWT_SECRET.
 * Orders never calls the users service to check a token.
 */
@Component
public class TokenReader {

    private static final String ISSUER = "octobazaar-users";
    private static final String BEARER = "Bearer ";

    private final JwtParser parser;

    public TokenReader(OctobazaarProperties properties) {
        this.parser = Jwts.parser()
                .verifyWith(Keys.hmacShaKeyFor(properties.jwtSecret().getBytes(StandardCharsets.UTF_8)))
                .requireIssuer(ISSUER)
                .build();
    }

    public CurrentUser requireUser(String authorizationHeader) {
        String token = tokenFrom(authorizationHeader);
        if (token.isEmpty()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Log in first");
        }
        Claims claims = checkedClaims(token);
        if (claims == null) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Your login has expired or is not valid, log in again");
        }
        return new CurrentUser(
                claims.getSubject(),
                claims.get("email", String.class),
                claims.get("name", String.class),
                claims.get("role", String.class),
                Boolean.TRUE.equals(claims.get("emailVerified", Boolean.class)),
                token);
    }

    public CurrentUser requireAdmin(String authorizationHeader) {
        CurrentUser user = requireUser(authorizationHeader);
        if (!user.isAdmin()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Admins only");
        }
        return user;
    }

    // The claims of a token with a good signature, issuer and expiry, or null.
    private Claims checkedClaims(String token) {
        Jws<Claims> signed;
        try {
            signed = parser.parseSignedClaims(token);
        } catch (JwtException | IllegalArgumentException error) {
            return null;
        }
        // HS256 only. A longer secret would also verify HS384 or HS512, which
        // the users service never signs with.
        if (!"HS256".equals(signed.getHeader().getAlgorithm())) {
            return null;
        }
        // The parser checks exp only when it is there, and every token the
        // users service signs has one.
        Claims claims = signed.getPayload();
        return claims.getExpiration() == null ? null : claims;
    }

    // "Bearer " with nothing after it carries no token, so it counts as none.
    private static String tokenFrom(String authorizationHeader) {
        if (authorizationHeader == null || !authorizationHeader.startsWith(BEARER)) {
            return "";
        }
        return authorizationHeader.substring(BEARER.length()).trim();
    }
}
