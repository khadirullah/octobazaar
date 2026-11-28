<?php

declare(strict_types=1);

namespace Octobazaar\Users\Controllers;

use Octobazaar\Users\Auth\Guard;
use Octobazaar\Users\Http\HttpError;
use Octobazaar\Users\Http\Request;
use Octobazaar\Users\Http\Response;
use Octobazaar\Users\Users\AddressRepository;

/**
 * Routes for other services. Orders reads the shipping address here at checkout.
 */
final class InternalController
{
    public function __construct(
        private readonly AddressRepository $addresses,
        private readonly Guard $guard,
    ) {
    }

    public function address(Request $request): Response
    {
        $this->guard->requireInternal($request);

        $address = $this->addresses->find((int) $request->params['userId'], (int) $request->params['addressId']);
        if ($address === null) {
            throw HttpError::notFound('Address not found for this user');
        }
        return Response::json(AddressRepository::toApi($address));
    }
}
