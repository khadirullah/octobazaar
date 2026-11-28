<?php

declare(strict_types=1);

namespace Octobazaar\Users\Controllers;

use Octobazaar\Users\Auth\Guard;
use Octobazaar\Users\Http\HttpError;
use Octobazaar\Users\Http\Request;
use Octobazaar\Users\Http\Response;
use Octobazaar\Users\Logger;
use Octobazaar\Users\Time;
use Octobazaar\Users\Users\UserRepository;

final class AdminController
{
    public function __construct(
        private readonly UserRepository $users,
        private readonly Guard $guard,
    ) {
    }

    public function listUsers(Request $request): Response
    {
        $this->guard->requireAdmin($request);

        $query = trim((string) ($request->query['q'] ?? ''));
        $page = $request->queryInt('page', 1, 1, 10_000);
        $pageSize = $request->queryInt('pageSize', 20, 1, 100);

        $result = $this->users->search(mb_substr($query, 0, 100), $page, $pageSize);

        return Response::json([
            'items' => array_map([UserRepository::class, 'toApi'], $result['items']),
            'page' => $page,
            'pageSize' => $pageSize,
            'total' => $result['total'],
            'totalPages' => (int) ceil($result['total'] / $pageSize),
        ]);
    }

    public function stats(Request $request): Response
    {
        $this->guard->requireAdmin($request);

        return Response::json([
            'totalCustomers' => $this->users->countCustomers(),
            'newCustomersToday' => $this->users->countCustomersCreatedSince(Time::startOfTodayInIndia()),
        ]);
    }

    public function makeAdmin(Request $request): Response
    {
        $admin = $this->guard->requireAdmin($request);

        $userId = (int) $request->params['id'];
        $user = $this->users->findById($userId);
        if ($user === null) {
            throw HttpError::notFound('User not found');
        }

        $this->users->makeAdmin($userId);
        Logger::info('user made admin', ['userId' => $userId, 'by' => $admin['sub']]);

        return Response::json(UserRepository::toApi($this->users->findById($userId)));
    }
}
