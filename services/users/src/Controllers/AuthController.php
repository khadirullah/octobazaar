<?php

declare(strict_types=1);

namespace Octobazaar\Users\Controllers;

use Octobazaar\Users\Auth\Guard;
use Octobazaar\Users\Auth\TokenService;
use Octobazaar\Users\Http\HttpError;
use Octobazaar\Users\Http\Request;
use Octobazaar\Users\Http\Response;
use Octobazaar\Users\Logger;
use Octobazaar\Users\Otp\OtpRules;
use Octobazaar\Users\Otp\OtpService;
use Octobazaar\Users\Users\UserRepository;
use Octobazaar\Users\Validation;
use RuntimeException;

/**
 * Sign up, email check, login, admin second step and password reset.
 */
final class AuthController
{
    public function __construct(
        private readonly UserRepository $users,
        private readonly OtpService $otps,
        private readonly TokenService $tokens,
        private readonly Guard $guard,
    ) {
    }

    public function register(Request $request): Response
    {
        $input = $request->json();
        Validation::failIfAny(Validation::registration($input));

        $email = Validation::normalizeEmail($input['email']);
        if ($this->users->findByEmail($email) !== null) {
            throw HttpError::conflict('An account with this email already exists. Log in instead.');
        }

        $phone = ($input['phone'] ?? '') === '' ? null : $input['phone'];
        $id = $this->users->create(
            $email,
            password_hash($input['password'], PASSWORD_DEFAULT),
            trim($input['name']),
            $phone,
            'customer',
            false,
        );
        $user = $this->users->findById($id);
        Logger::info('user registered', ['userId' => $id]);

        // The account works even if the email fails. The user can ask for the code again.
        try {
            $this->otps->issue($user, OtpRules::VERIFY_EMAIL);
        } catch (RuntimeException $error) {
            Logger::error('could not send the sign-up code', ['userId' => $id, 'error' => $error->getMessage()]);
        }

        return Response::created($this->session($user));
    }

    public function verifyEmail(Request $request): Response
    {
        $claims = $this->guard->requireUser($request);
        $user = $this->currentUser($claims);

        if ($user['email_verified_at'] === null) {
            $this->otps->verify((int) $user['id'], OtpRules::VERIFY_EMAIL, $request->input('otp'));
            $this->users->markEmailVerified((int) $user['id']);
            $user = $this->users->findById((int) $user['id']);
            Logger::info('email verified', ['userId' => $user['id']]);
        }

        return Response::json($this->session($user));
    }

    public function resendVerification(Request $request): Response
    {
        $claims = $this->guard->requireUser($request);
        $user = $this->currentUser($claims);

        if ($user['email_verified_at'] !== null) {
            return Response::json(['message' => 'Your email is already confirmed.']);
        }

        $this->issueOrFail($user, OtpRules::VERIFY_EMAIL);
        return Response::json(['message' => "We sent a new code to {$user['email']}."]);
    }

    public function login(Request $request): Response
    {
        $email = Validation::normalizeEmail($request->input('email'));
        $password = $request->input('password');
        $password = is_string($password) ? $password : '';

        $user = $email === '' ? null : $this->users->findByEmail($email);
        $hash = $user['password_hash'] ?? self::dummyHash();
        if (!password_verify($password, $hash) || $user === null) {
            Logger::info('login failed', ['email' => $email]);
            throw HttpError::unauthorized('Wrong email or password');
        }

        // Admins prove they own the email on every login.
        if ($user['role'] === 'admin') {
            $this->issueOrFail($user, OtpRules::ADMIN_LOGIN);
            return Response::json([
                'otpRequired' => true,
                'message' => "We sent a login code to {$user['email']}.",
            ]);
        }

        Logger::info('user logged in', ['userId' => $user['id']]);
        return Response::json($this->session($user));
    }

    public function loginVerifyOtp(Request $request): Response
    {
        $email = Validation::normalizeEmail($request->input('email'));
        $user = $email === '' ? null : $this->users->findByEmail($email);
        if ($user === null || $user['role'] !== 'admin') {
            throw HttpError::badRequest('No code is waiting. Ask for a new one.');
        }

        $this->otps->verify((int) $user['id'], OtpRules::ADMIN_LOGIN, $request->input('otp'));
        Logger::info('admin logged in', ['userId' => $user['id']]);
        return Response::json($this->session($user));
    }

    /**
     * Always answers the same way, so nobody can use this to find out which emails have accounts.
     */
    public function forgotPassword(Request $request): Response
    {
        $email = Validation::normalizeEmail($request->input('email'));
        $user = $email === '' ? null : $this->users->findByEmail($email);

        if ($user !== null) {
            try {
                $this->otps->issue($user, OtpRules::RESET_PASSWORD);
            } catch (HttpError $error) {
                Logger::info('password reset code asked for too soon', ['userId' => $user['id']]);
            } catch (RuntimeException $error) {
                Logger::error('could not send the password reset code', ['userId' => $user['id'], 'error' => $error->getMessage()]);
            }
        }

        return Response::json(['message' => 'If an account uses this email, we sent it a code to reset the password.']);
    }

    public function resetPassword(Request $request): Response
    {
        $input = $request->json();
        Validation::failIfAny(Validation::password($input['newPassword'] ?? null, 'newPassword'));

        $email = Validation::normalizeEmail($input['email'] ?? null);
        $user = $email === '' ? null : $this->users->findByEmail($email);
        if ($user === null) {
            throw HttpError::badRequest('No code is waiting. Ask for a new one.');
        }

        $this->otps->verify((int) $user['id'], OtpRules::RESET_PASSWORD, $input['otp'] ?? null);
        $this->users->updatePassword((int) $user['id'], password_hash($input['newPassword'], PASSWORD_DEFAULT));

        // Getting the code by email also proves the address works.
        $this->users->markEmailVerified((int) $user['id']);
        Logger::info('password reset', ['userId' => $user['id']]);

        return Response::json(['message' => 'Your password is changed. Log in with the new one.']);
    }

    /**
     * Checked when the email is unknown, so a wrong email takes as long as a wrong password
     * and nobody can time the answer to find out which emails have accounts.
     */
    private static function dummyHash(): string
    {
        static $hash = null;
        return $hash ??= password_hash('no account uses this email', PASSWORD_DEFAULT);
    }

    private function issueOrFail(array $user, string $purpose): void
    {
        try {
            $this->otps->issue($user, $purpose);
        } catch (HttpError $error) {
            throw $error;
        } catch (RuntimeException $error) {
            Logger::error('could not send a code', ['userId' => $user['id'], 'purpose' => $purpose, 'error' => $error->getMessage()]);
            throw HttpError::badGateway('We could not send the code email. Try again in a minute.');
        }
    }

    private function currentUser(array $claims): array
    {
        $user = $this->users->findById((int) $claims['sub']);
        // The token is valid but its account is gone, so it is refused like any other bad token.
        if ($user === null) {
            throw HttpError::loginNotValid();
        }
        return $user;
    }

    private function session(array $user): array
    {
        return [
            'token' => $this->tokens->issue($user),
            'user' => UserRepository::toApi($user),
        ];
    }
}
