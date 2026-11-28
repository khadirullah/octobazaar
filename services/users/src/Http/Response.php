<?php

declare(strict_types=1);

namespace Octobazaar\Users\Http;

final class Response
{
    public function __construct(
        public readonly int $status,
        public readonly mixed $body = null,
    ) {
    }

    public static function json(mixed $body, int $status = 200): self
    {
        return new self($status, $body);
    }

    public static function created(mixed $body): self
    {
        return new self(201, $body);
    }

    public static function noContent(): self
    {
        return new self(204);
    }

    public function send(): void
    {
        http_response_code($this->status);
        if ($this->status === 204) {
            return;
        }
        header('Content-Type: application/json');
        echo json_encode($this->body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }
}
