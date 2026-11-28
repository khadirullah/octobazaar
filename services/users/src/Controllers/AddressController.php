<?php

declare(strict_types=1);

namespace Octobazaar\Users\Controllers;

use Octobazaar\Users\Auth\Guard;
use Octobazaar\Users\Http\HttpError;
use Octobazaar\Users\Http\Request;
use Octobazaar\Users\Http\Response;
use Octobazaar\Users\Users\AddressRepository;
use Octobazaar\Users\Validation;

final class AddressController
{
    private const MAX_ADDRESSES = 10;

    public function __construct(
        private readonly AddressRepository $addresses,
        private readonly Guard $guard,
    ) {
    }

    public function list(Request $request): Response
    {
        $userId = $this->userId($request);
        $rows = $this->addresses->listForUser($userId);
        return Response::json(array_map([AddressRepository::class, 'toApi'], $rows));
    }

    public function create(Request $request): Response
    {
        $userId = $this->userId($request);
        $input = $request->json();
        Validation::failIfAny(Validation::address($input));

        $count = $this->addresses->countForUser($userId);
        if ($count >= self::MAX_ADDRESSES) {
            throw HttpError::badRequest('You can save up to ' . self::MAX_ADDRESSES . ' addresses. Delete one first.');
        }

        $id = $this->addresses->create($userId, AddressRepository::fieldsFromInput($input), $count === 0);
        return Response::created(AddressRepository::toApi($this->addresses->find($userId, $id)));
    }

    /**
     * Fields left out of the body keep their saved values.
     */
    public function update(Request $request): Response
    {
        $userId = $this->userId($request);
        $addressId = (int) $request->params['id'];
        $existing = $this->findOrFail($userId, $addressId);

        $merged = array_merge(AddressRepository::toApi($existing), $request->json());
        Validation::failIfAny(Validation::address($merged));

        $this->addresses->update($userId, $addressId, AddressRepository::fieldsFromInput($merged));
        return Response::json(AddressRepository::toApi($this->addresses->find($userId, $addressId)));
    }

    public function delete(Request $request): Response
    {
        $userId = $this->userId($request);
        $addressId = (int) $request->params['id'];
        $existing = $this->findOrFail($userId, $addressId);

        $this->addresses->delete($userId, $addressId);

        if ($existing['is_default']) {
            $next = $this->addresses->oldestForUser($userId);
            if ($next !== null) {
                $this->addresses->setDefault($userId, (int) $next['id']);
            }
        }
        return Response::noContent();
    }

    public function makeDefault(Request $request): Response
    {
        $userId = $this->userId($request);
        $addressId = (int) $request->params['id'];
        $this->findOrFail($userId, $addressId);

        $this->addresses->setDefault($userId, $addressId);
        return Response::json(AddressRepository::toApi($this->addresses->find($userId, $addressId)));
    }

    private function userId(Request $request): int
    {
        return (int) $this->guard->requireUser($request)['sub'];
    }

    private function findOrFail(int $userId, int $addressId): array
    {
        $address = $this->addresses->find($userId, $addressId);
        if ($address === null) {
            throw HttpError::notFound('Address not found');
        }
        return $address;
    }
}
