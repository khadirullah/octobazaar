<?php

declare(strict_types=1);

namespace Octobazaar\Users;

/**
 * Writes one JSON object per line to stderr.
 */
final class Logger
{
    private const LEVELS = ['debug' => 10, 'info' => 20, 'warning' => 30, 'error' => 40];

    public static function debug(string $message, array $context = []): void
    {
        self::write('debug', $message, $context);
    }

    public static function info(string $message, array $context = []): void
    {
        self::write('info', $message, $context);
    }

    public static function warning(string $message, array $context = []): void
    {
        self::write('warning', $message, $context);
    }

    public static function error(string $message, array $context = []): void
    {
        self::write('error', $message, $context);
    }

    private static function write(string $level, string $message, array $context): void
    {
        $minimum = self::LEVELS[Config::logLevel()] ?? self::LEVELS['info'];
        if (self::LEVELS[$level] < $minimum) {
            return;
        }

        $line = [
            'time' => gmdate('Y-m-d\TH:i:s\Z'),
            'level' => $level,
            'service' => 'users',
            'message' => $message,
        ] + $context;

        file_put_contents('php://stderr', json_encode($line, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n");
    }
}
