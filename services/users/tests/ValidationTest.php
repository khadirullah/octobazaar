<?php

declare(strict_types=1);

namespace Octobazaar\Users\Tests;

use Octobazaar\Users\Validation;
use PHPUnit\Framework\TestCase;

final class ValidationTest extends TestCase
{
    private function goodAddress(): array
    {
        return [
            'label' => 'Home',
            'fullName' => 'Demo Customer',
            'phone' => '9000000000',
            'line1' => '123 Demo Street',
            'line2' => '',
            'city' => 'Demo City',
            'state' => 'Karnataka',
            'pincode' => '123456',
        ];
    }

    public function testAcceptsAGoodRegistration(): void
    {
        $problems = Validation::registration([
            'name' => 'Demo Customer',
            'email' => 'Demo.Customer@Example.com',
            'password' => 'long enough',
            'phone' => '9000000000',
        ]);

        $this->assertSame([], $problems);
    }

    public function testPhoneIsOptionalOnRegistration(): void
    {
        $problems = Validation::registration(['name' => 'Demo', 'email' => 'demo.customer@example.com', 'password' => '12345678']);

        $this->assertSame([], $problems);
    }

    public function testReportsEveryBadRegistrationField(): void
    {
        $problems = Validation::registration(['name' => 'A', 'email' => 'not-an-email', 'password' => 'short', 'phone' => '123']);

        $this->assertCount(4, $problems);
    }

    public function testRejectsAPasswordBcryptWouldCut(): void
    {
        $this->assertSame([], Validation::password(str_repeat('a', 72), 'password'));
        $this->assertNotSame([], Validation::password(str_repeat('a', 73), 'password'));
    }

    public function testRejectsAPasswordMadeOnlyOfSpaces(): void
    {
        $this->assertSame(['password cannot be only spaces'], Validation::password('        ', 'password'));
        $this->assertSame(['newPassword cannot be only spaces'], Validation::password("\t \n     ", 'newPassword'));
        $this->assertSame(['password cannot be only spaces'], Validation::password(str_repeat("\u{00A0}", 8), 'password'));
        $this->assertSame([], Validation::password('  my secret  ', 'password'));
    }

    public function testNormalizesEmailToLowerCase(): void
    {
        $this->assertSame('demo.customer@example.com', Validation::normalizeEmail('  Demo.Customer@Example.COM '));
    }

    public function testAcceptsAGoodAddress(): void
    {
        $this->assertSame([], Validation::address($this->goodAddress()));
    }

    public function testRejectsAShortPincode(): void
    {
        $address = $this->goodAddress();
        $address['pincode'] = '56001';

        $this->assertSame(['pincode must be 6 digits'], Validation::address($address));
    }

    public function testRejectsAnAddressWithoutACity(): void
    {
        $address = $this->goodAddress();
        unset($address['city']);

        $this->assertCount(1, Validation::address($address));
    }

    public function testAddressPhoneNeedsTenDigits(): void
    {
        $address = $this->goodAddress();
        $address['phone'] = '90000 00000';

        $this->assertSame(['phone must be 10 digits'], Validation::address($address));
    }
}
