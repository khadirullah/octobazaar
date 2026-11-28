<?php

declare(strict_types=1);

namespace Octobazaar\Users\Tests;

use Octobazaar\Users\Users\UserRepository;
use PDO;
use PHPUnit\Framework\TestCase;

final class UserSearchTest extends TestCase
{
    private UserRepository $users;

    protected function setUp(): void
    {
        // An in-memory SQLite table with the same columns as MySQL is enough to run the search query,
        // so the test needs no database server.
        $db = new PDO('sqlite::memory:', options: [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        $db->exec(
            'CREATE TABLE users (
                id INTEGER PRIMARY KEY,
                email TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                name TEXT NOT NULL,
                phone TEXT NULL,
                role TEXT NOT NULL,
                email_verified_at TEXT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )'
        );

        $this->users = new UserRepository($db);
        $this->users->create('demo.customer@example.com', 'hash', 'Demo Customer', '9000000000', 'customer', true);
        $this->users->create('sample.buyer@example.com', 'hash', 'Sample Buyer', '9111111111', 'customer', true);
        $this->users->create('test.shopper@example.com', 'hash', 'Test Shopper', null, 'customer', true);
    }

    private function namesFound(string $query): array
    {
        return array_column($this->users->search($query, 1, 20)['items'], 'name');
    }

    public function testFindsAUserByTheirFullPhoneNumber(): void
    {
        $this->assertSame(['Demo Customer'], $this->namesFound('9000000000'));
    }

    public function testFindsAUserByPartOfTheirPhoneNumber(): void
    {
        $result = $this->users->search('1111', 1, 20);

        $this->assertSame(['Sample Buyer'], array_column($result['items'], 'name'));
        $this->assertSame(1, $result['total']);
    }

    public function testStillFindsUsersByNameAndEmail(): void
    {
        $this->assertSame(['Test Shopper'], $this->namesFound('Test'));
        $this->assertSame(['Sample Buyer'], $this->namesFound('sample.buyer@'));
    }

    public function testAnEmptySearchListsEveryoneNewestFirst(): void
    {
        $this->assertSame(['Test Shopper', 'Sample Buyer', 'Demo Customer'], $this->namesFound(''));
    }

    public function testFindsAPhoneNumberWrittenWithSpacesDashesOrBrackets(): void
    {
        $this->assertSame(['Demo Customer'], $this->namesFound('90000 00000'));
        $this->assertSame(['Demo Customer'], $this->namesFound('90000-00000'));
        $this->assertSame(['Demo Customer'], $this->namesFound('(90000) 00000'));
        $this->assertSame(['Demo Customer'], $this->namesFound('900 00'));
    }

    public function testDropsTheCountryCodeAndALeadingZero(): void
    {
        $this->assertSame(['Demo Customer'], $this->namesFound('+91 90000 00000'));
        $this->assertSame(['Demo Customer'], $this->namesFound('+91-9000000000'));
        $this->assertSame(['Demo Customer'], $this->namesFound('919000000000'));
        $this->assertSame(['Demo Customer'], $this->namesFound('090000 00000'));
        $this->assertSame(['Demo Customer'], $this->namesFound('+91 90000'));
    }

    public function testAnEmailOrNameIsNotTreatedAsAPhoneNumber(): void
    {
        $this->assertSame(['Sample Buyer'], $this->namesFound('sample.buyer@example.com'));
        $this->assertSame(['Demo Customer'], $this->namesFound('Demo Customer'));
    }

    public function testANumberNobodyHasFindsNoOne(): void
    {
        $result = $this->users->search('5550001111', 1, 20);

        $this->assertSame([], $result['items']);
        $this->assertSame(0, $result['total']);
    }
}
