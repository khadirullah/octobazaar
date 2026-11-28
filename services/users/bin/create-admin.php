<?php

declare(strict_types=1);

/**
 * Creates an admin with the email already confirmed, or promotes an existing user.
 * An existing user keeps their password.
 *
 * Usage: php bin/create-admin.php --email=admin@example.com --password=change-me-now --name="Shop Admin"
 */

use Octobazaar\Users\Database;
use Octobazaar\Users\Users\UserRepository;
use Octobazaar\Users\Validation;

require __DIR__ . '/../vendor/autoload.php';

$options = getopt('', ['email:', 'password:', 'name:']);
$email = Validation::normalizeEmail($options['email'] ?? '');
$password = $options['password'] ?? '';
$name = trim($options['name'] ?? '');

$users = new UserRepository(Database::connection());
$existing = $email === '' ? null : $users->findByEmail($email);

if ($existing !== null) {
    $users->makeAdmin((int) $existing['id']);
    $users->markEmailVerified((int) $existing['id']);
    fwrite(STDOUT, "{$email} is now an admin. Their password did not change.\n");
    exit(0);
}

$problems = array_merge(
    Validation::email($email),
    Validation::password($password, 'password'),
    Validation::name($name),
);
if ($problems !== []) {
    fwrite(STDERR, implode("\n", $problems) . "\n");
    fwrite(STDERR, "Usage: php bin/create-admin.php --email=... --password=... --name=...\n");
    exit(1);
}

$id = $users->create($email, password_hash($password, PASSWORD_DEFAULT), $name, null, 'admin', true);
fwrite(STDOUT, "Created admin {$email} with id {$id}.\n");
