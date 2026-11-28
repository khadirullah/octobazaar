package com.octobazaar.orders.service;

import com.octobazaar.orders.api.ApiException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import org.springframework.http.HttpStatus;

/** Reads and checks the time sent to the return deadline test tool. */
public final class ReturnDeadlines {

    /** Far enough for any test, short enough to catch a typed year such as 2062. */
    static final Duration MAX_AHEAD = Duration.ofDays(365);

    private ReturnDeadlines() {
    }

    /**
     * Accepts an ISO time with a zone, such as 2026-11-28T08:30:00Z or 2026-11-28T14:00:00+05:30.
     * A time in the past is fine, because that is how a tester closes a window.
     */
    public static Instant parse(String raw, Instant now) {
        if (raw == null || raw.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "returnWindowEndsAt is required");
        }
        Instant deadline;
        try {
            deadline = OffsetDateTime.parse(raw.trim()).toInstant();
        } catch (DateTimeParseException unreadable) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "returnWindowEndsAt must be an ISO time with a zone, such as 2026-11-28T08:30:00Z");
        }
        if (deadline.isAfter(now.plus(MAX_AHEAD))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "returnWindowEndsAt can be at most 365 days from now");
        }
        return deadline;
    }
}
