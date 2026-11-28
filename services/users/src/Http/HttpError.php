<?php

declare(strict_types=1);

namespace Octobazaar\Users\Http;

use RuntimeException;

/**
 * Thrown anywhere in a request to stop it with a status code and a plain message.
 * The front controller turns it into {"error": "..."}.
 */
final class HttpError extends RuntimeException
{
    public function __construct(public readonly int $status, string $message)
    {
        parent::__construct($message);
    }

    public static function badRequest(string $message): self
    {
        return new self(400, $message);
    }

    public static function unauthorized(string $message = 'Log in first'): self
    {
        return new self(401, $message);
    }

    /**
     * A login token came with the request but was refused, so the caller
     * knows logging in again will fix it.
     */
    public static function loginNotValid(): self
    {
        return new self(401, 'Your login has expired or is not valid, log in again');
    }

    public static function forbidden(string $message): self
    {
        return new self(403, $message);
    }

    public static function notFound(string $message = 'Not found'): self
    {
        return new self(404, $message);
    }

    public static function conflict(string $message): self
    {
        return new self(409, $message);
    }

    public static function tooManyRequests(string $message): self
    {
        return new self(429, $message);
    }

    public static function badGateway(string $message): self
    {
        return new self(502, $message);
    }
}
