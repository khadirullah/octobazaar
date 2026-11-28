<?php

declare(strict_types=1);

namespace Octobazaar\Users\Otp;

use DateTimeImmutable;
use Octobazaar\Users\Time;
use PDO;

/**
 * One row per user and purpose. A new code overwrites the old one.
 */
final class OtpRepository
{
    public function __construct(private readonly PDO $db)
    {
    }

    /**
     * @return array{code_hash: string, expires_at: DateTimeImmutable, attempts: int, created_at: DateTimeImmutable}|null
     */
    public function find(int $userId, string $purpose): ?array
    {
        $statement = $this->db->prepare(
            'SELECT code_hash, expires_at, attempts, created_at FROM otps WHERE user_id = ? AND purpose = ?'
        );
        $statement->execute([$userId, $purpose]);
        $row = $statement->fetch();
        if ($row === false) {
            return null;
        }

        return [
            'code_hash' => $row['code_hash'],
            'expires_at' => Time::fromDatabase($row['expires_at']),
            'attempts' => (int) $row['attempts'],
            'created_at' => Time::fromDatabase($row['created_at']),
        ];
    }

    public function save(int $userId, string $purpose, string $codeHash, DateTimeImmutable $expiresAt, DateTimeImmutable $now): void
    {
        $statement = $this->db->prepare(
            'INSERT INTO otps (user_id, purpose, code_hash, expires_at, attempts, created_at)
             VALUES (?, ?, ?, ?, 0, ?)
             ON DUPLICATE KEY UPDATE
                code_hash = VALUES(code_hash),
                expires_at = VALUES(expires_at),
                attempts = 0,
                created_at = VALUES(created_at)'
        );
        $statement->execute([$userId, $purpose, $codeHash, Time::toDatabase($expiresAt), Time::toDatabase($now)]);
    }

    public function recordWrongAttempt(int $userId, string $purpose): void
    {
        $statement = $this->db->prepare('UPDATE otps SET attempts = attempts + 1 WHERE user_id = ? AND purpose = ?');
        $statement->execute([$userId, $purpose]);
    }

    public function delete(int $userId, string $purpose): void
    {
        $statement = $this->db->prepare('DELETE FROM otps WHERE user_id = ? AND purpose = ?');
        $statement->execute([$userId, $purpose]);
    }
}
