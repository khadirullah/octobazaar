<?php

declare(strict_types=1);

namespace Octobazaar\Users;

use RuntimeException;

/**
 * Reads settings from environment variables, so the same code runs on a laptop,
 * in Docker and in Kubernetes without changes.
 */
final class Config
{
    public static function required(string $name): string
    {
        $value = getenv($name);
        if ($value === false || $value === '') {
            throw new RuntimeException("Missing environment variable {$name}");
        }
        return $value;
    }

    public static function optional(string $name, string $default): string
    {
        $value = getenv($name);
        return ($value === false || $value === '') ? $default : $value;
    }

    public static function jwtSecret(): string
    {
        return self::required('JWT_SECRET');
    }

    public static function internalToken(): string
    {
        return self::required('INTERNAL_TOKEN');
    }

    public static function notificationsUrl(): string
    {
        return rtrim(self::required('NOTIFICATIONS_URL'), '/');
    }

    public static function logLevel(): string
    {
        return strtolower(self::optional('LOG_LEVEL', 'info'));
    }
}
