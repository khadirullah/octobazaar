<?php

declare(strict_types=1);

namespace Octobazaar\Users\Tests;

use Firebase\JWT\JWT;
use Octobazaar\Users\Auth\TokenService;
use PHPUnit\Framework\TestCase;

final class TokenServiceTest extends TestCase
{
    private const SECRET = 'a-test-secret-with-at-least-32-characters';

    private function user(?string $verifiedAt = '2026-11-28 10:00:00'): array
    {
        return [
            'id' => 7,
            'email' => 'demo.customer@example.com',
            'name' => 'Demo Customer',
            'role' => 'customer',
            'email_verified_at' => $verifiedAt,
        ];
    }

    public function testClaimsMatchTheContract(): void
    {
        $claims = (new TokenService(self::SECRET))->claimsFor($this->user(), 1_000);

        $this->assertSame([
            'sub' => '7',
            'email' => 'demo.customer@example.com',
            'name' => 'Demo Customer',
            'role' => 'customer',
            'emailVerified' => true,
            'iss' => 'octobazaar-users',
            'iat' => 1_000,
            'exp' => 1_000 + 86_400,
        ], $claims);
    }

    public function testUnverifiedEmailShowsInTheToken(): void
    {
        $claims = (new TokenService(self::SECRET))->claimsFor($this->user(null), 1_000);

        $this->assertFalse($claims['emailVerified']);
    }

    public function testIssuedTokenVerifies(): void
    {
        $tokens = new TokenService(self::SECRET);

        $claims = $tokens->verify($tokens->issue($this->user()));

        $this->assertSame('7', $claims['sub']);
        $this->assertSame('customer', $claims['role']);
    }

    public function testRejectsATokenSignedWithAnotherSecret(): void
    {
        $other = new TokenService('another-secret-that-is-also-32-characters');

        $this->assertNull((new TokenService(self::SECRET))->verify($other->issue($this->user())));
    }

    public function testRejectsAnExpiredToken(): void
    {
        $tokens = new TokenService(self::SECRET);
        $issuedTwoDaysAgo = $tokens->issue($this->user(), time() - 2 * 86_400);

        $this->assertNull($tokens->verify($issuedTwoDaysAgo));
    }

    public function testRejectsATokenFromAnotherIssuer(): void
    {
        $foreign = JWT::encode(['sub' => '7', 'iss' => 'someone-else', 'exp' => time() + 60], self::SECRET, 'HS256');

        $this->assertNull((new TokenService(self::SECRET))->verify($foreign));
    }

    public function testRejectsGarbage(): void
    {
        $this->assertNull((new TokenService(self::SECRET))->verify('not.a.token'));
    }
}
