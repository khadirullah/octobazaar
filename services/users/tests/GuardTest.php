<?php

declare(strict_types=1);

namespace Octobazaar\Users\Tests;

use Firebase\JWT\JWT;
use Octobazaar\Users\Auth\Guard;
use Octobazaar\Users\Auth\TokenService;
use Octobazaar\Users\Http\HttpError;
use Octobazaar\Users\Http\Request;
use PHPUnit\Framework\TestCase;

final class GuardTest extends TestCase
{
    private const SECRET = 'a-test-secret-with-at-least-32-characters';
    // php-jwt signs HS512 only with a key of 64 bytes or more.
    private const LONG_SECRET = self::SECRET . '-and-long-enough-for-hs512-signatures-too';

    private function user(): array
    {
        return [
            'id' => 7,
            'email' => 'demo.customer@example.com',
            'name' => 'Demo Customer',
            'role' => 'customer',
            'email_verified_at' => '2026-11-28 10:00:00',
        ];
    }

    private function requestWith(?string $authorization): Request
    {
        $server = $authorization === null ? [] : ['HTTP_AUTHORIZATION' => $authorization];
        return new Request('GET', '/api/users/me', [], $server, '');
    }

    private function refusal(?string $authorization, string $secret = self::SECRET): HttpError
    {
        $guard = new Guard(new TokenService($secret), 'internal-token');
        try {
            $guard->requireUser($this->requestWith($authorization));
        } catch (HttpError $error) {
            return $error;
        }
        $this->fail('requireUser let the request through');
    }

    public function testNoTokenAsksToLogIn(): void
    {
        foreach ([null, 'Basic abc', 'Bearer '] as $authorization) {
            $error = $this->refusal($authorization);

            $this->assertSame(401, $error->status);
            $this->assertSame('Log in first', $error->getMessage());
        }
    }

    public function testRefusedTokenAsksToLogInAgain(): void
    {
        $tokens = new TokenService(self::SECRET);
        $otherSecret = new TokenService('another-secret-that-is-also-32-characters');
        $refused = [
            $otherSecret->issue($this->user()),
            $tokens->issue($this->user(), time() - 2 * 86_400),
            'not.a.token',
        ];

        foreach ($refused as $token) {
            $error = $this->refusal("Bearer $token");

            $this->assertSame(401, $error->status);
            $this->assertSame('Your login has expired or is not valid, log in again', $error->getMessage());
        }
    }

    public function testTokenWithNoExpiryIsRefused(): void
    {
        $claims = (new TokenService(self::SECRET))->claimsFor($this->user(), time());
        unset($claims['exp']);

        $error = $this->refusal('Bearer ' . JWT::encode($claims, self::SECRET, 'HS256'));

        $this->assertSame(401, $error->status);
        $this->assertSame('Your login has expired or is not valid, log in again', $error->getMessage());
    }

    public function testOnlyHs256IsAcceptedEvenWithTheRightSecret(): void
    {
        $claims = (new TokenService(self::LONG_SECRET))->claimsFor($this->user(), time());

        foreach (['HS384', 'HS512'] as $algorithm) {
            $token = JWT::encode($claims, self::LONG_SECRET, $algorithm);
            $error = $this->refusal("Bearer $token", self::LONG_SECRET);

            $this->assertSame(401, $error->status);
            $this->assertSame('Your login has expired or is not valid, log in again', $error->getMessage());
        }
    }

    public function testValidTokenPasses(): void
    {
        $tokens = new TokenService(self::SECRET);
        $guard = new Guard($tokens, 'internal-token');

        $claims = $guard->requireUser($this->requestWith('Bearer ' . $tokens->issue($this->user())));

        $this->assertSame('7', $claims['sub']);
    }
}
