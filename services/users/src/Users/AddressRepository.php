<?php

declare(strict_types=1);

namespace Octobazaar\Users\Users;

use Octobazaar\Users\Time;
use PDO;

/**
 * Every query here filters by user id as well as address id,
 * so one user can never read or change another user's address.
 */
final class AddressRepository
{
    private const COLUMNS = 'id, user_id, label, full_name, phone, line1, line2, city, state, pincode, is_default';

    public function __construct(private readonly PDO $db)
    {
    }

    public function listForUser(int $userId): array
    {
        $statement = $this->db->prepare(
            'SELECT ' . self::COLUMNS . ' FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id ASC'
        );
        $statement->execute([$userId]);
        return $statement->fetchAll();
    }

    public function find(int $userId, int $addressId): ?array
    {
        $statement = $this->db->prepare('SELECT ' . self::COLUMNS . ' FROM addresses WHERE id = ? AND user_id = ?');
        $statement->execute([$addressId, $userId]);
        return $statement->fetch() ?: null;
    }

    public function countForUser(int $userId): int
    {
        $statement = $this->db->prepare('SELECT COUNT(*) FROM addresses WHERE user_id = ?');
        $statement->execute([$userId]);
        return (int) $statement->fetchColumn();
    }

    public function create(int $userId, array $fields, bool $isDefault): int
    {
        $now = Time::toDatabase(Time::now());
        $statement = $this->db->prepare(
            'INSERT INTO addresses (user_id, label, full_name, phone, line1, line2, city, state, pincode, is_default, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $statement->execute([
            $userId, $fields['label'], $fields['fullName'], $fields['phone'], $fields['line1'], $fields['line2'],
            $fields['city'], $fields['state'], $fields['pincode'], $isDefault ? 1 : 0, $now, $now,
        ]);
        return (int) $this->db->lastInsertId();
    }

    public function update(int $userId, int $addressId, array $fields): void
    {
        $statement = $this->db->prepare(
            'UPDATE addresses
             SET label = ?, full_name = ?, phone = ?, line1 = ?, line2 = ?, city = ?, state = ?, pincode = ?, updated_at = ?
             WHERE id = ? AND user_id = ?'
        );
        $statement->execute([
            $fields['label'], $fields['fullName'], $fields['phone'], $fields['line1'], $fields['line2'],
            $fields['city'], $fields['state'], $fields['pincode'], Time::toDatabase(Time::now()), $addressId, $userId,
        ]);
    }

    public function delete(int $userId, int $addressId): void
    {
        $statement = $this->db->prepare('DELETE FROM addresses WHERE id = ? AND user_id = ?');
        $statement->execute([$addressId, $userId]);
    }

    /**
     * Clears the old default and sets the new one in a single transaction,
     * so a user never ends up with two defaults or none.
     */
    public function setDefault(int $userId, int $addressId): void
    {
        $this->db->beginTransaction();
        try {
            $clear = $this->db->prepare('UPDATE addresses SET is_default = 0 WHERE user_id = ?');
            $clear->execute([$userId]);
            $set = $this->db->prepare('UPDATE addresses SET is_default = 1, updated_at = ? WHERE id = ? AND user_id = ?');
            $set->execute([Time::toDatabase(Time::now()), $addressId, $userId]);
            $this->db->commit();
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    /**
     * After the default address is deleted, the oldest remaining one takes over.
     */
    public function oldestForUser(int $userId): ?array
    {
        $statement = $this->db->prepare('SELECT ' . self::COLUMNS . ' FROM addresses WHERE user_id = ? ORDER BY id ASC LIMIT 1');
        $statement->execute([$userId]);
        return $statement->fetch() ?: null;
    }

    /**
     * Turns the request body into clean column values. Call Validation::address first.
     */
    public static function fieldsFromInput(array $input): array
    {
        return [
            'label' => trim((string) ($input['label'] ?? 'Home')),
            'fullName' => trim((string) $input['fullName']),
            'phone' => (string) $input['phone'],
            'line1' => trim((string) $input['line1']),
            'line2' => trim((string) ($input['line2'] ?? '')),
            'city' => trim((string) $input['city']),
            'state' => trim((string) $input['state']),
            'pincode' => (string) $input['pincode'],
        ];
    }

    public static function toApi(array $row): array
    {
        return [
            'id' => (string) $row['id'],
            'label' => $row['label'],
            'fullName' => $row['full_name'],
            'phone' => $row['phone'],
            'line1' => $row['line1'],
            'line2' => $row['line2'],
            'city' => $row['city'],
            'state' => $row['state'],
            'pincode' => $row['pincode'],
            'isDefault' => (bool) $row['is_default'],
        ];
    }
}
