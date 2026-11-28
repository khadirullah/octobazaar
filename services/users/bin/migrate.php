<?php

declare(strict_types=1);

/**
 * Applies every file in migrations/ that has not run yet, in name order,
 * and records each one in schema_migrations.
 *
 * Usage: php bin/migrate.php
 */

use Octobazaar\Users\Database;
use Octobazaar\Users\Logger;
use Octobazaar\Users\Time;

require __DIR__ . '/../vendor/autoload.php';

try {
    $db = Database::connection();
} catch (Throwable $error) {
    Logger::error('migrate could not connect to MySQL', ['error' => $error->getMessage()]);
    exit(1);
}

$db->exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(100) PRIMARY KEY,
        applied_at DATETIME NOT NULL
    ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4'
);

$applied = $db->query('SELECT version FROM schema_migrations')->fetchAll(PDO::FETCH_COLUMN);
$files = glob(__DIR__ . '/../migrations/*.sql');
sort($files);

$ranAny = false;
foreach ($files as $file) {
    $version = basename($file, '.sql');
    if (in_array($version, $applied, true)) {
        continue;
    }

    // A file can hold several statements, each ending with a semicolon at the end of a line.
    $statements = preg_split('/;\s*$/m', (string) file_get_contents($file));
    try {
        foreach ($statements as $statement) {
            if (trim($statement) !== '') {
                $db->exec($statement);
            }
        }
    } catch (Throwable $error) {
        Logger::error('migration failed', ['version' => $version, 'error' => $error->getMessage()]);
        exit(1);
    }

    $record = $db->prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)');
    $record->execute([$version, Time::toDatabase(Time::now())]);
    Logger::info('migration applied', ['version' => $version]);
    $ranAny = true;
}

if (!$ranAny) {
    Logger::info('database is up to date', ['migrations' => count($files)]);
}
