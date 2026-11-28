<?php

declare(strict_types=1);

namespace Octobazaar\Users\Auth;

use Octobazaar\Users\Http\HttpError;
use Octobazaar\Users\Http\Request;

/**
 * Checks who is calling before a handler runs.
 */
final class Guard
{
    public function __construct(
        private readonly TokenService $tokens,
        private readonly string $internalToken,
    ) {
    }

    /**
     * @return array the token claims of the logged-in caller
     */
    public function requireUser(Request $request): array
    {
        $token = $request->bearerToken();
        if ($token === null) {
            throw HttpError::unauthorized();
        }
        $claims = $this->tokens->verify($token);
        if ($claims === null) {
            throw HttpError::loginNotValid();
        }
        $request->claims = $claims;
        return $claims;
    }

    public function requireAdmin(Request $request): array
    {
        $claims = $this->requireUser($request);
        if (($claims['role'] ?? null) !== 'admin') {
            throw HttpError::forbidden('Admins only');
        }
        return $claims;
    }

    /**
     * Calls between services carry the shared INTERNAL_TOKEN.
     */
    public function requireInternal(Request $request): void
    {
        $sent = $request->header('X-Internal-Token') ?? '';
        if (!hash_equals($this->internalToken, $sent)) {
            throw HttpError::unauthorized('Internal calls only');
        }
    }
}
