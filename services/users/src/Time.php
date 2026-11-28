<?php

declare(strict_types=1);

namespace Octobazaar\Users;

use DateTimeImmutable;
use DateTimeZone;

/**
 * MySQL DATETIME columns hold UTC times as 'Y-m-d H:i:s'. The API sends ISO 8601 in UTC.
 */
final class Time
{
    public const DATABASE_FORMAT = 'Y-m-d H:i:s';

    public static function now(): DateTimeImmutable
    {
        return new DateTimeImmutable('now', new DateTimeZone('UTC'));
    }

    public static function toDatabase(DateTimeImmutable $time): string
    {
        return $time->setTimezone(new DateTimeZone('UTC'))->format(self::DATABASE_FORMAT);
    }

    public static function fromDatabase(string $value): DateTimeImmutable
    {
        return new DateTimeImmutable($value, new DateTimeZone('UTC'));
    }

    public static function toIso(?string $databaseValue): ?string
    {
        if ($databaseValue === null) {
            return null;
        }
        return self::fromDatabase($databaseValue)->format('Y-m-d\TH:i:s\Z');
    }

    /**
     * Start of today in India time, returned as a UTC database value.
     */
    public static function startOfTodayInIndia(): string
    {
        $india = new DateTimeImmutable('today', new DateTimeZone('Asia/Kolkata'));
        return self::toDatabase($india);
    }
}
