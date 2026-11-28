package com.octobazaar.orders.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.octobazaar.orders.api.ApiException;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class ReturnDeadlinesTest {

    private static final Instant NOW = Instant.parse("2026-11-28T08:30:00Z");

    @Test
    void readsATimeInUtcOrInIndiaTime() {
        assertThat(ReturnDeadlines.parse("2026-11-28T08:30:00Z", NOW)).isEqualTo(NOW);
        assertThat(ReturnDeadlines.parse("2026-11-28T14:00:00+05:30", NOW)).isEqualTo(NOW);
    }

    @Test
    void acceptsATimeInThePastBecauseThatClosesTheWindow() {
        Instant yesterday = NOW.minus(Duration.ofDays(1));
        assertThat(ReturnDeadlines.parse(yesterday.toString(), NOW)).isEqualTo(yesterday);
    }

    @Test
    void acceptsExactly365DaysAheadAndRefusesMore() {
        Instant limit = NOW.plus(Duration.ofDays(365));
        assertThat(ReturnDeadlines.parse(limit.toString(), NOW)).isEqualTo(limit);

        assertThatThrownBy(() -> ReturnDeadlines.parse(limit.plusSeconds(1).toString(), NOW))
                .isInstanceOfSatisfying(ApiException.class,
                        error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST))
                .hasMessage("returnWindowEndsAt can be at most 365 days from now");
    }

    @Test
    void refusesAMissingOrUnreadableTime() {
        assertThatThrownBy(() -> ReturnDeadlines.parse(null, NOW))
                .isInstanceOf(ApiException.class)
                .hasMessage("returnWindowEndsAt is required");
        assertThatThrownBy(() -> ReturnDeadlines.parse("  ", NOW))
                .hasMessage("returnWindowEndsAt is required");
        assertThatThrownBy(() -> ReturnDeadlines.parse("next friday", NOW))
                .isInstanceOfSatisfying(ApiException.class,
                        error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        // A time with no zone is ambiguous, so it is refused rather than guessed.
        assertThatThrownBy(() -> ReturnDeadlines.parse("2026-11-28T14:00", NOW))
                .isInstanceOf(ApiException.class);
    }
}
