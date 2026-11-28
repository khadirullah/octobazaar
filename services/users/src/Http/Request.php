<?php

declare(strict_types=1);

namespace Octobazaar\Users\Http;

final class Request
{
    private ?array $body = null;

    /** Values pulled from the path, such as the {id} in /addresses/{id}. */
    public array $params = [];

    /** Token claims, filled in once the caller has logged in. */
    public ?array $claims = null;

    public function __construct(
        public readonly string $method,
        public readonly string $path,
        public readonly array $query,
        private readonly array $server,
        private readonly string $rawBody,
    ) {
    }

    public static function fromGlobals(): self
    {
        $path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
        // Treat /api/users/me/ the same as /api/users/me
        if ($path !== '/') {
            $path = rtrim($path, '/');
        }

        return new self(
            strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET'),
            $path,
            $_GET,
            $_SERVER,
            (string) file_get_contents('php://input'),
        );
    }

    /**
     * Reads a request header. PHP stores X-Internal-Token as HTTP_X_INTERNAL_TOKEN.
     */
    public function header(string $name): ?string
    {
        $key = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
        return $this->server[$key] ?? null;
    }

    /**
     * Apache drops the Authorization header unless a rewrite copies it,
     * so it can arrive under either name.
     */
    public function bearerToken(): ?string
    {
        $header = $this->server['HTTP_AUTHORIZATION']
            ?? $this->server['REDIRECT_HTTP_AUTHORIZATION']
            ?? '';

        if (!str_starts_with($header, 'Bearer ')) {
            return null;
        }
        $token = trim(substr($header, strlen('Bearer ')));
        return $token === '' ? null : $token;
    }

    /**
     * The JSON body as an array. An empty body counts as {}.
     */
    public function json(): array
    {
        if ($this->body !== null) {
            return $this->body;
        }
        if (trim($this->rawBody) === '') {
            return $this->body = [];
        }

        $decoded = json_decode($this->rawBody, true);
        if (!is_array($decoded)) {
            throw HttpError::badRequest('Body is not valid JSON');
        }
        return $this->body = $decoded;
    }

    public function input(string $key): mixed
    {
        return $this->json()[$key] ?? null;
    }

    public function queryInt(string $key, int $default, int $min, int $max): int
    {
        $value = filter_var($this->query[$key] ?? null, FILTER_VALIDATE_INT);
        if ($value === false || $value === null) {
            return $default;
        }
        return max($min, min($max, $value));
    }
}
