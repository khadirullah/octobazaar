<?php

declare(strict_types=1);

namespace Octobazaar\Users;

use PDO;

final class Database
{
    private static ?PDO $connection = null;

    /**
     * Opens one connection per request and reuses it.
     * Every time is stored in UTC, so the session time zone is set to UTC too.
     */
    public static function connection(): PDO
    {
        if (self::$connection === null) {
            $dsn = sprintf(
                'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
                Config::required('DB_HOST'),
                Config::optional('DB_PORT', '3306'),
                Config::required('DB_NAME'),
            );

            self::$connection = new PDO($dsn, Config::required('DB_USER'), Config::required('DB_PASSWORD'), [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
                PDO::ATTR_TIMEOUT => 5,
            ]);
            self::$connection->exec("SET time_zone = '+00:00'");
        }

        return self::$connection;
    }
}
