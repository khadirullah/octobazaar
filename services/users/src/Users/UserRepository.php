<?php

declare(strict_types=1);

namespace Octobazaar\Users\Users;

use Octobazaar\Users\Time;
use PDO;

final class UserRepository
{
    private const COLUMNS = 'id, email, password_hash, name, phone, role, email_verified_at, created_at, updated_at';

    public function __construct(private readonly PDO $db)
    {
    }

    public function findById(int $id): ?array
    {
        $statement = $this->db->prepare('SELECT ' . self::COLUMNS . ' FROM users WHERE id = ?');
        $statement->execute([$id]);
        return $statement->fetch() ?: null;
    }

    public function findByEmail(string $email): ?array
    {
        $statement = $this->db->prepare('SELECT ' . self::COLUMNS . ' FROM users WHERE email = ?');
        $statement->execute([$email]);
        return $statement->fetch() ?: null;
    }

    /**
     * @return int the new user id
     */
    public function create(string $email, string $passwordHash, string $name, ?string $phone, string $role, bool $emailVerified): int
    {
        $now = Time::toDatabase(Time::now());
        $statement = $this->db->prepare(
            'INSERT INTO users (email, password_hash, name, phone, role, email_verified_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $statement->execute([$email, $passwordHash, $name, $phone, $role, $emailVerified ? $now : null, $now, $now]);
        return (int) $this->db->lastInsertId();
    }

    public function markEmailVerified(int $id): void
    {
        $now = Time::toDatabase(Time::now());
        $statement = $this->db->prepare(
            'UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?'
        );
        $statement->execute([$now, $now, $id]);
    }

    public function updateProfile(int $id, string $name, ?string $phone): void
    {
        $statement = $this->db->prepare('UPDATE users SET name = ?, phone = ?, updated_at = ? WHERE id = ?');
        $statement->execute([$name, $phone, Time::toDatabase(Time::now()), $id]);
    }

    public function updatePassword(int $id, string $passwordHash): void
    {
        $statement = $this->db->prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?');
        $statement->execute([$passwordHash, Time::toDatabase(Time::now()), $id]);
    }

    public function makeAdmin(int $id): void
    {
        $statement = $this->db->prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?");
        $statement->execute([Time::toDatabase(Time::now()), $id]);
    }

    /**
     * @return array{items: list<array>, total: int}
     */
    public function search(string $query, int $page, int $pageSize): array
    {
        $where = '';
        $params = [];
        if ($query !== '') {
            // Staff may paste part of a name, an email or a phone number into the same box.
            $where = 'WHERE name LIKE ? OR email LIKE ? OR phone LIKE ?';
            $pattern = '%' . addcslashes($query, '%_\\') . '%';
            $phone = self::phoneDigits($query);
            $phonePattern = $phone === null ? $pattern : '%' . $phone . '%';
            $params = [$pattern, $pattern, $phonePattern];
        }

        $count = $this->db->prepare("SELECT COUNT(*) FROM users {$where}");
        $count->execute($params);

        // LIMIT and OFFSET are bound as integers, never pasted into the SQL.
        $list = $this->db->prepare('SELECT ' . self::COLUMNS . " FROM users {$where} ORDER BY id DESC LIMIT ? OFFSET ?");
        $position = 1;
        foreach ($params as $param) {
            $list->bindValue($position++, $param);
        }
        $list->bindValue($position++, $pageSize, PDO::PARAM_INT);
        $list->bindValue($position, ($page - 1) * $pageSize, PDO::PARAM_INT);
        $list->execute();

        return ['items' => $list->fetchAll(), 'total' => (int) $count->fetchColumn()];
    }

    /**
     * The digits of a phone number written the way people write it, such as
     * "90000 00000", "+91 90000-00000" or "090000 00000". Phones are stored as
     * 10 digits, so the +91 country code and a leading 0 are dropped. Null when
     * the text is not a phone number, such as a name or an email.
     */
    private static function phoneDigits(string $query): ?string
    {
        if (preg_match('/^\+?[\d\s().-]+$/', $query) !== 1) {
            return null;
        }
        $digits = preg_replace('/\D/', '', $query);
        if (str_starts_with(ltrim($query), '+91') || (strlen($digits) === 12 && str_starts_with($digits, '91'))) {
            $digits = substr($digits, 2);
        } elseif (strlen($digits) === 11 && str_starts_with($digits, '0')) {
            $digits = substr($digits, 1);
        }
        return $digits === '' ? null : $digits;
    }

    /**
     * Customers only. Staff accounts are not shoppers, so they stay out of shop numbers.
     */
    public function countCustomers(): int
    {
        return (int) $this->db->query("SELECT COUNT(*) FROM users WHERE role = 'customer'")->fetchColumn();
    }

    public function countCustomersCreatedSince(string $since): int
    {
        $statement = $this->db->prepare("SELECT COUNT(*) FROM users WHERE role = 'customer' AND created_at >= ?");
        $statement->execute([$since]);
        return (int) $statement->fetchColumn();
    }

    /**
     * The shape the API returns. The password hash never leaves this class.
     */
    public static function toApi(array $row): array
    {
        return [
            'id' => (string) $row['id'],
            'email' => $row['email'],
            'name' => $row['name'],
            'phone' => $row['phone'],
            'role' => $row['role'],
            'emailVerified' => $row['email_verified_at'] !== null,
            'createdAt' => Time::toIso($row['created_at']),
        ];
    }
}
