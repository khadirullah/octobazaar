<?php

declare(strict_types=1);

namespace Octobazaar\Users;

use Octobazaar\Users\Http\HttpError;

/**
 * Checks what a caller sends. Each check returns a list of problems,
 * and an empty list means the input is fine.
 */
final class Validation
{
    public const MIN_PASSWORD_LENGTH = 8;
    // bcrypt, the default for password_hash, only reads the first 72 bytes.
    public const MAX_PASSWORD_BYTES = 72;

    public static function normalizeEmail(mixed $email): string
    {
        return is_string($email) ? strtolower(trim($email)) : '';
    }

    public static function registration(array $input): array
    {
        return array_merge(
            self::name($input['name'] ?? null),
            self::email($input['email'] ?? null),
            self::password($input['password'] ?? null, 'password'),
            self::optionalPhone($input['phone'] ?? null),
        );
    }

    public static function profile(array $input): array
    {
        return array_merge(
            self::name($input['name'] ?? null),
            self::optionalPhone($input['phone'] ?? null),
        );
    }

    public static function name(mixed $name): array
    {
        if (!is_string($name) || mb_strlen(trim($name)) < 2 || mb_strlen(trim($name)) > 100) {
            return ['name needs 2 to 100 characters'];
        }
        return [];
    }

    public static function email(mixed $email): array
    {
        $normalized = self::normalizeEmail($email);
        if ($normalized === '' || strlen($normalized) > 190 || filter_var($normalized, FILTER_VALIDATE_EMAIL) === false) {
            return ['email is not a valid email address'];
        }
        return [];
    }

    public static function password(mixed $password, string $field): array
    {
        if (!is_string($password) || mb_strlen($password) < self::MIN_PASSWORD_LENGTH) {
            return ["{$field} needs at least " . self::MIN_PASSWORD_LENGTH . ' characters'];
        }
        if (strlen($password) > self::MAX_PASSWORD_BYTES) {
            return ["{$field} can have at most " . self::MAX_PASSWORD_BYTES . ' characters'];
        }
        // Spaces count toward the length, so a pass phrase works, but a password made of
        // nothing else is too easy to guess. With the u flag, \s also matches Unicode
        // spaces, the same ones the shop's own check trims.
        if (preg_match('/^\s*$/u', $password) === 1) {
            return ["{$field} cannot be only spaces"];
        }
        return [];
    }

    /** A phone number on the profile is optional. When given, it must be 10 digits. */
    public static function optionalPhone(mixed $phone): array
    {
        if ($phone === null || $phone === '') {
            return [];
        }
        return self::phone($phone);
    }

    public static function phone(mixed $phone): array
    {
        if (!is_string($phone) || !preg_match('/^\d{10}$/', $phone)) {
            return ['phone must be 10 digits'];
        }
        return [];
    }

    public static function address(array $input): array
    {
        $problems = [];

        $label = $input['label'] ?? 'Home';
        if (!is_string($label) || mb_strlen(trim($label)) < 1 || mb_strlen(trim($label)) > 30) {
            $problems[] = 'label needs 1 to 30 characters';
        }
        $fullName = $input['fullName'] ?? null;
        if (!is_string($fullName) || mb_strlen(trim($fullName)) < 2 || mb_strlen(trim($fullName)) > 100) {
            $problems[] = 'fullName needs 2 to 100 characters';
        }
        $problems = array_merge($problems, self::phone($input['phone'] ?? null));

        foreach (['line1' => 200, 'city' => 100, 'state' => 100] as $field => $maxLength) {
            $value = $input[$field] ?? null;
            if (!is_string($value) || trim($value) === '' || mb_strlen($value) > $maxLength) {
                $problems[] = "{$field} is required, at most {$maxLength} characters";
            }
        }
        $line2 = $input['line2'] ?? '';
        if ($line2 !== null && (!is_string($line2) || mb_strlen($line2) > 200)) {
            $problems[] = 'line2 can have at most 200 characters';
        }
        $pincode = $input['pincode'] ?? null;
        if (!is_string($pincode) || !preg_match('/^\d{6}$/', $pincode)) {
            $problems[] = 'pincode must be 6 digits';
        }

        return $problems;
    }

    /**
     * Stops the request with 400 when there are problems.
     */
    public static function failIfAny(array $problems): void
    {
        if ($problems !== []) {
            throw HttpError::badRequest(implode('; ', $problems));
        }
    }
}
