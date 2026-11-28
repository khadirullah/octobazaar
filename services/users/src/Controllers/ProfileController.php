<?php

declare(strict_types=1);

namespace Octobazaar\Users\Controllers;

use Octobazaar\Users\Auth\Guard;
use Octobazaar\Users\Http\HttpError;
use Octobazaar\Users\Http\Request;
use Octobazaar\Users\Http\Response;
use Octobazaar\Users\Logger;
use Octobazaar\Users\Users\UserRepository;
use Octobazaar\Users\Validation;

final class ProfileController
{
    public function __construct(
        private readonly UserRepository $users,
        private readonly Guard $guard,
    ) {
    }

    public function show(Request $request): Response
    {
        return Response::json(UserRepository::toApi($this->currentUser($request)));
    }

    public function update(Request $request): Response
    {
        $user = $this->currentUser($request);
        $input = $request->json();
        Validation::failIfAny(Validation::profile($input));

        $phone = ($input['phone'] ?? '') === '' ? null : $input['phone'];
        $this->users->updateProfile((int) $user['id'], trim($input['name']), $phone);

        return Response::json(UserRepository::toApi($this->users->findById((int) $user['id'])));
    }

    public function changePassword(Request $request): Response
    {
        $user = $this->currentUser($request);
        $input = $request->json();

        $current = $input['currentPassword'] ?? '';
        if (!is_string($current) || !password_verify($current, $user['password_hash'])) {
            throw HttpError::badRequest('Your current password is wrong');
        }
        Validation::failIfAny(Validation::password($input['newPassword'] ?? null, 'newPassword'));

        $this->users->updatePassword((int) $user['id'], password_hash($input['newPassword'], PASSWORD_DEFAULT));
        Logger::info('password changed', ['userId' => $user['id']]);

        return Response::json(['message' => 'Your password is changed.']);
    }

    private function currentUser(Request $request): array
    {
        $claims = $this->guard->requireUser($request);
        $user = $this->users->findById((int) $claims['sub']);
        // The token is valid but its account is gone, so it is refused like any other bad token.
        if ($user === null) {
            throw HttpError::loginNotValid();
        }
        return $user;
    }
}
