<?php

declare(strict_types=1);

namespace Octobazaar\Users\Tests;

use DateTimeImmutable;
use DateTimeZone;
use Octobazaar\Users\Otp\OtpRules;
use PHPUnit\Framework\TestCase;

final class OtpRulesTest extends TestCase
{
    private OtpRules $rules;
    private DateTimeImmutable $now;

    protected function setUp(): void
    {
        $this->rules = new OtpRules('test-key-that-is-long-enough-for-hmac');
        $this->now = new DateTimeImmutable('2026-11-28 10:00:00', new DateTimeZone('UTC'));
    }

    private function stored(string $code, int $attempts = 0, string $expiresIn = '+5 minutes'): array
    {
        return [
            'code_hash' => $this->rules->hash($code),
            'expires_at' => $this->now->modify($expiresIn),
            'attempts' => $attempts,
        ];
    }

    public function testGeneratesSixDigits(): void
    {
        for ($i = 0; $i < 50; $i++) {
            $this->assertMatchesRegularExpression('/^\d{6}$/', OtpRules::generateCode());
        }
    }

    public function testNeverStoresTheCodeItself(): void
    {
        $this->assertNotSame('123456', $this->rules->hash('123456'));
        $this->assertSame(64, strlen($this->rules->hash('123456')));
    }

    public function testAcceptsTheRightCode(): void
    {
        $this->assertSame(OtpRules::RESULT_OK, $this->rules->check($this->stored('123456'), '123456', $this->now));
    }

    public function testRejectsAWrongCode(): void
    {
        $this->assertSame(OtpRules::RESULT_WRONG_CODE, $this->rules->check($this->stored('123456'), '654321', $this->now));
    }

    public function testRejectsAnExpiredCode(): void
    {
        $stored = $this->stored('123456', 0, '-1 second');

        $this->assertSame(OtpRules::RESULT_EXPIRED, $this->rules->check($stored, '123456', $this->now));
    }

    public function testTheRightCodeFailsAfterFiveWrongTries(): void
    {
        $stored = $this->stored('123456', OtpRules::MAX_ATTEMPTS);

        $this->assertSame(OtpRules::RESULT_TOO_MANY_ATTEMPTS, $this->rules->check($stored, '123456', $this->now));
    }

    public function testReportsMissingWhenNoCodeWaits(): void
    {
        $this->assertSame(OtpRules::RESULT_MISSING, $this->rules->check(null, '123456', $this->now));
    }

    public function testCodesLastFiveMinutes(): void
    {
        $this->assertEquals($this->now->modify('+5 minutes'), OtpRules::expiresAt($this->now));
    }

    public function testNewCodeWaitsSixtySeconds(): void
    {
        $this->assertSame(0, OtpRules::secondsUntilResend(null, $this->now));
        $this->assertSame(45, OtpRules::secondsUntilResend($this->now->modify('-15 seconds'), $this->now));
        $this->assertSame(0, OtpRules::secondsUntilResend($this->now->modify('-60 seconds'), $this->now));
    }

    public function testWrongCodeMessageCountsDown(): void
    {
        $this->assertSame('Wrong code. 4 tries left.', OtpRules::messageFor(OtpRules::RESULT_WRONG_CODE, 1));
        $this->assertSame('Wrong code. 1 try left.', OtpRules::messageFor(OtpRules::RESULT_WRONG_CODE, 4));
        $this->assertStringContainsString('last try', OtpRules::messageFor(OtpRules::RESULT_WRONG_CODE, 5));
    }
}
