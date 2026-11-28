<?php

declare(strict_types=1);

namespace Octobazaar\Users\Auth;

use Firebase\JWT\JWT;
use Firebase\JWT\Key;
use Throwable;

/**
 * Signs and checks login tokens. Every other service checks the same
 * signature with the shared JWT_SECRET, so the claims here are the contract.
 */
final class TokenService
{
    public const ISSUER = 'octobazaar-users';
    public const LIFETIME_SECONDS = 24 * 60 * 60;

    public function __construct(private readonly string $secret)
    {
    }

    /**
     * @param array{id: string|int, email: string, name: string, role: string, email_verified_at: ?string} $user
     */
    public function issue(array $user, ?int $now = null): string
    {
        $now ??= time();

        return JWT::encode($this->claimsFor($user, $now), $this->secret, 'HS256');
    }

    public function claimsFor(array $user, int $now): array
    {
        return [
            'sub' => (string) $user['id'],
            'email' => $user['email'],
            'name' => $user['name'],
            'role' => $user['role'],
            'emailVerified' => $user['email_verified_at'] !== null,
            'iss' => self::ISSUER,
            'iat' => $now,
            'exp' => $now + self::LIFETIME_SECONDS,
        ];
    }

    /**
     * Returns the claims of a valid token, or null for a missing, expired,
     * badly signed or foreign token, or one with no expiry.
     */
    public function verify(string $token): ?array
    {
        try {
            // The key is HS256 only, so a token signed another way is refused.
            $claims = (array) JWT::decode($token, new Key($this->secret, 'HS256'));
        } catch (Throwable) {
            return null;
        }

        if (($claims['iss'] ?? null) !== self::ISSUER || !isset($claims['sub'])) {
            return null;
        }
        // JWT::decode checks exp only when it is there, and every token
        // issued here has one.
        if (!isset($claims['exp'])) {
            return null;
        }
        return $claims;
    }
}
