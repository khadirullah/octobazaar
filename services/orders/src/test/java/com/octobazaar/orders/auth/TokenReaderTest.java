package com.octobazaar.orders.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.octobazaar.orders.OctobazaarProperties;
import com.octobazaar.orders.api.ApiException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import io.jsonwebtoken.security.MacAlgorithm;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import javax.crypto.SecretKey;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class TokenReaderTest {

    private static final String SECRET = "test-secret-that-is-at-least-32-characters";

    // Long enough that the key could also verify HS384 and HS512.
    private static final String LONG_SECRET = SECRET + "-and-long-enough-for-hs512-signatures-too";

    private final TokenReader reader = readerFor(SECRET);

    private static TokenReader readerFor(String secret) {
        return new TokenReader(new OctobazaarProperties(secret, "internal",
                "http://catalog", "http://users", "http://cart", false));
    }

    private static String token(String secret, Instant expires) {
        return Jwts.builder()
                .subject("7")
                .issuer("octobazaar-users")
                .claim("role", "customer")
                .expiration(Date.from(expires))
                .signWith(Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8)), Jwts.SIG.HS256)
                .compact();
    }

    private static void assertRefusedWith(Runnable call, String message) {
        assertThatThrownBy(call::run)
                .isInstanceOfSatisfying(ApiException.class,
                        error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED))
                .hasMessage(message);
    }

    @Test
    void noTokenAsksTheCallerToLogIn() {
        for (String header : new String[] {null, "", "Basic abc"}) {
            assertRefusedWith(() -> reader.requireUser(header), "Log in first");
        }
    }

    @Test
    void aBearerHeaderWithNothingAfterItCountsAsNoToken() {
        for (String header : new String[] {"Bearer", "Bearer ", "Bearer    "}) {
            assertRefusedWith(() -> reader.requireUser(header), "Log in first");
        }
    }

    @Test
    void aRefusedTokenAsksTheCallerToLogInAgain() {
        String otherSecret = token("another-secret-that-is-also-32-characters", Instant.now().plusSeconds(3600));
        String expired = token(SECRET, Instant.now().minusSeconds(60));

        for (String bad : new String[] {otherSecret, expired, "not.a.token"}) {
            assertRefusedWith(() -> reader.requireUser("Bearer " + bad),
                    "Your login has expired or is not valid, log in again");
        }
    }

    @Test
    void aTokenWithNoExpiryIsRefused() {
        String noExpiry = Jwts.builder()
                .subject("7")
                .issuer("octobazaar-users")
                .claim("role", "customer")
                .signWith(Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8)), Jwts.SIG.HS256)
                .compact();

        assertRefusedWith(() -> reader.requireUser("Bearer " + noExpiry),
                "Your login has expired or is not valid, log in again");
    }

    @Test
    void onlyHs256IsAcceptedEvenWithTheRightSecret() {
        TokenReader longSecretReader = readerFor(LONG_SECRET);
        SecretKey key = Keys.hmacShaKeyFor(LONG_SECRET.getBytes(StandardCharsets.UTF_8));

        for (MacAlgorithm algorithm : new MacAlgorithm[] {Jwts.SIG.HS384, Jwts.SIG.HS512}) {
            String token = Jwts.builder()
                    .subject("7")
                    .issuer("octobazaar-users")
                    .expiration(Date.from(Instant.now().plusSeconds(3600)))
                    .signWith(key, algorithm)
                    .compact();

            assertRefusedWith(() -> longSecretReader.requireUser("Bearer " + token),
                    "Your login has expired or is not valid, log in again");
        }
        assertThat(longSecretReader.requireUser("Bearer " + token(LONG_SECRET, Instant.now().plusSeconds(3600))).id())
                .isEqualTo("7");
    }

    @Test
    void aGoodTokenGivesTheUser() {
        CurrentUser user = reader.requireUser("Bearer " + token(SECRET, Instant.now().plusSeconds(3600)));

        assertThat(user.id()).isEqualTo("7");
        assertThat(user.isAdmin()).isFalse();
    }
}
