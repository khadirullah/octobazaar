<?php

declare(strict_types=1);

namespace Octobazaar\Users\Otp;

use Octobazaar\Users\Http\HttpError;
use Octobazaar\Users\Time;
use RuntimeException;

/**
 * Creates, emails and checks one-time codes, using the rules in OtpRules.
 */
final class OtpService
{
    public function __construct(
        private readonly OtpRepository $otps,
        private readonly OtpRules $rules,
        private readonly Notifier $notifier,
    ) {
    }

    /**
     * Makes a new code, stores its hash and emails it.
     *
     * @throws HttpError 429 when the last code went out less than 60 seconds ago
     * @throws RuntimeException when the email could not be sent; the code is removed so a retry works
     */
    public function issue(array $user, string $purpose): void
    {
        $userId = (int) $user['id'];
        $now = Time::now();

        $existing = $this->otps->find($userId, $purpose);
        $wait = OtpRules::secondsUntilResend($existing['created_at'] ?? null, $now);
        if ($wait > 0) {
            throw HttpError::tooManyRequests("Wait {$wait} seconds before asking for a new code.");
        }

        $code = OtpRules::generateCode();
        $this->otps->save($userId, $purpose, $this->rules->hash($code), OtpRules::expiresAt($now), $now);

        try {
            $this->notifier->sendOtp($user['email'], $user['name'], $code, $purpose, OtpRules::LIFETIME_MINUTES);
        } catch (RuntimeException $error) {
            $this->otps->delete($userId, $purpose);
            throw $error;
        }
    }

    /**
     * Checks a typed code. On success the code is used up.
     *
     * @throws HttpError 400 with a message the user can act on
     */
    public function verify(int $userId, string $purpose, mixed $typedCode): void
    {
        $code = is_string($typedCode) ? trim($typedCode) : '';
        $stored = $this->otps->find($userId, $purpose);
        $result = $this->rules->check($stored, $code, Time::now());

        if ($result === OtpRules::RESULT_OK) {
            $this->otps->delete($userId, $purpose);
            return;
        }

        $attemptsUsed = $stored['attempts'] ?? 0;
        if ($result === OtpRules::RESULT_WRONG_CODE) {
            $this->otps->recordWrongAttempt($userId, $purpose);
            $attemptsUsed++;
        }
        throw HttpError::badRequest(OtpRules::messageFor($result, $attemptsUsed));
    }
}
