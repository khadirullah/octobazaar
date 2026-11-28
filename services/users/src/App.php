<?php

declare(strict_types=1);

namespace Octobazaar\Users;

use Octobazaar\Users\Auth\Guard;
use Octobazaar\Users\Auth\TokenService;
use Octobazaar\Users\Controllers\AddressController;
use Octobazaar\Users\Controllers\AdminController;
use Octobazaar\Users\Controllers\AuthController;
use Octobazaar\Users\Controllers\HealthController;
use Octobazaar\Users\Controllers\InternalController;
use Octobazaar\Users\Controllers\ProfileController;
use Octobazaar\Users\Http\HttpError;
use Octobazaar\Users\Http\Request;
use Octobazaar\Users\Http\Response;
use Octobazaar\Users\Http\Router;
use Octobazaar\Users\Otp\Notifier;
use Octobazaar\Users\Otp\OtpRepository;
use Octobazaar\Users\Otp\OtpRules;
use Octobazaar\Users\Otp\OtpService;
use Octobazaar\Users\Users\AddressRepository;
use Octobazaar\Users\Users\UserRepository;
use Throwable;

/**
 * Builds the routes and turns every request into a JSON response.
 */
final class App
{
    public static function handle(Request $request): Response
    {
        $startedAt = microtime(true);

        try {
            $response = self::router($request)->dispatch($request);
        } catch (HttpError $error) {
            $response = Response::json(['error' => $error->getMessage()], $error->status);
        } catch (Throwable $error) {
            Logger::error('request failed', [
                'error' => $error->getMessage(),
                'file' => $error->getFile() . ':' . $error->getLine(),
            ]);
            $response = Response::json(['error' => 'Something went wrong'], 500);
        }

        if (!str_starts_with($request->path, '/health')) {
            Logger::info('request', [
                'method' => $request->method,
                'path' => $request->path,
                'status' => $response->status,
                'durationMs' => (int) round((microtime(true) - $startedAt) * 1000),
            ]);
        }

        return $response;
    }

    /**
     * Health routes come first and need nothing but the database,
     * so a missing JWT_SECRET still lets /health/live answer.
     */
    private static function router(Request $request): Router
    {
        $router = new Router();

        $health = new HealthController();
        $router->get('/health/live', [$health, 'live']);
        $router->get('/health/ready', [$health, 'ready']);

        if (str_starts_with($request->path, '/health')) {
            return $router;
        }

        $db = Database::connection();
        $tokens = new TokenService(Config::jwtSecret());
        $guard = new Guard($tokens, Config::internalToken());
        $users = new UserRepository($db);
        $addresses = new AddressRepository($db);
        $otps = new OtpService(new OtpRepository($db), new OtpRules(Config::jwtSecret()), Notifier::fromConfig());

        $auth = new AuthController($users, $otps, $tokens, $guard);
        $router->post('/api/users/register', [$auth, 'register']);
        $router->post('/api/users/verify-email', [$auth, 'verifyEmail']);
        $router->post('/api/users/verify-email/resend', [$auth, 'resendVerification']);
        $router->post('/api/users/login', [$auth, 'login']);
        $router->post('/api/users/login/verify-otp', [$auth, 'loginVerifyOtp']);
        $router->post('/api/users/password/forgot', [$auth, 'forgotPassword']);
        $router->post('/api/users/password/reset', [$auth, 'resetPassword']);

        $profile = new ProfileController($users, $guard);
        $router->get('/api/users/me', [$profile, 'show']);
        $router->put('/api/users/me', [$profile, 'update']);
        $router->post('/api/users/me/password', [$profile, 'changePassword']);

        $addressBook = new AddressController($addresses, $guard);
        $router->get('/api/users/me/addresses', [$addressBook, 'list']);
        $router->post('/api/users/me/addresses', [$addressBook, 'create']);
        $router->put('/api/users/me/addresses/{id}', [$addressBook, 'update']);
        $router->delete('/api/users/me/addresses/{id}', [$addressBook, 'delete']);
        $router->post('/api/users/me/addresses/{id}/default', [$addressBook, 'makeDefault']);

        $admin = new AdminController($users, $guard);
        $router->get('/api/users/admin/users', [$admin, 'listUsers']);
        $router->get('/api/users/admin/stats', [$admin, 'stats']);
        $router->post('/api/users/admin/users/{id}/make-admin', [$admin, 'makeAdmin']);

        $internal = new InternalController($addresses, $guard);
        $router->get('/internal/users/{userId}/addresses/{addressId}', [$internal, 'address']);

        return $router;
    }
}
