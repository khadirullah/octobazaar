<?php

declare(strict_types=1);

namespace Octobazaar\Users\Otp;

use DateTimeImmutable;

/**
 * The rules for one-time codes, kept free of the database so they are easy to test.
 *
 * A code has 6 digits, works for 5 minutes, dies after 5 wrong tries,
 * and a new one can be asked for at most every 60 seconds.
 */
final class OtpRules
{
    public const CODE_LENGTH = 6;
    public const LIFETIME_MINUTES = 5;
    public const MAX_ATTEMPTS = 5;
    public const RESEND_COOLDOWN_SECONDS = 60;

    public const VERIFY_EMAIL = 'VERIFY_EMAIL';
    public const RESET_PASSWORD = 'RESET_PASSWORD';
    public const ADMIN_LOGIN = 'ADMIN_LOGIN';

    public const RESULT_OK = 'ok';
    public const RESULT_MISSING = 'missing';
    public const RESULT_EXPIRED = 'expired';
    public const RESULT_TOO_MANY_ATTEMPTS = 'too_many_attempts';
    public const RESULT_WRONG_CODE = 'wrong_code';

    public function __construct(private readonly string $hashKey)
    {
    }

    public static function generateCode(): string
    {
        return str_pad((string) random_int(0, 999_999), self::CODE_LENGTH, '0', STR_PAD_LEFT);
    }

    /**
     * Codes are stored as a keyed hash. Someone who reads the table
     * still cannot try all million codes without the key.
     */
    public function hash(string $code): string
    {
        return hash_hmac('sha256', $code, $this->hashKey);
    }

    public static function expiresAt(DateTimeImmutable $now): DateTimeImmutable
    {
        return $now->modify('+' . self::LIFETIME_MINUTES . ' minutes');
    }

    /**
     * How many seconds the caller must still wait before a new code, 0 when they can have one.
     */
    public static function secondsUntilResend(?DateTimeImmutable $lastSentAt, DateTimeImmutable $now): int
    {
        if ($lastSentAt === null) {
            return 0;
        }
        $waited = $now->getTimestamp() - $lastSentAt->getTimestamp();
        return max(0, self::RESEND_COOLDOWN_SECONDS - $waited);
    }

    /**
     * Checks a typed code against the stored one.
     *
     * @param array{code_hash: string, expires_at: DateTimeImmutable, attempts: int}|null $stored
     */
    public function check(?array $stored, string $typedCode, DateTimeImmutable $now): string
    {
        if ($stored === null) {
            return self::RESULT_MISSING;
        }
        if ($stored['attempts'] >= self::MAX_ATTEMPTS) {
            return self::RESULT_TOO_MANY_ATTEMPTS;
        }
        if ($now >= $stored['expires_at']) {
            return self::RESULT_EXPIRED;
        }
        if (!preg_match('/^\d{6}$/', $typedCode) || !hash_equals($stored['code_hash'], $this->hash($typedCode))) {
            return self::RESULT_WRONG_CODE;
        }
        return self::RESULT_OK;
    }

    /**
     * The message a user sees when a code does not work.
     */
    public static function messageFor(string $result, int $attemptsUsed): string
    {
        return match ($result) {
            self::RESULT_MISSING => 'No code is waiting. Ask for a new one.',
            self::RESULT_EXPIRED => 'This code has expired. Ask for a new one.',
            self::RESULT_TOO_MANY_ATTEMPTS => 'Too many wrong tries. Ask for a new code.',
            self::RESULT_WRONG_CODE => self::wrongCodeMessage($attemptsUsed),
            default => 'The code did not work.',
        };
    }

    private static function wrongCodeMessage(int $attemptsUsed): string
    {
        $left = self::MAX_ATTEMPTS - $attemptsUsed;
        if ($left <= 0) {
            return 'Wrong code. That was the last try, so ask for a new code.';
        }
        return $left === 1 ? 'Wrong code. 1 try left.' : "Wrong code. {$left} tries left.";
    }
}
