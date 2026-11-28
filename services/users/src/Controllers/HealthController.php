<?php

declare(strict_types=1);

namespace Octobazaar\Users\Controllers;

use Octobazaar\Users\Database;
use Octobazaar\Users\Http\Request;
use Octobazaar\Users\Http\Response;
use Throwable;

final class HealthController
{
    /** The process answers. */
    public function live(Request $request): Response
    {
        return Response::json(['status' => 'ok']);
    }

    /** The database answers too. */
    public function ready(Request $request): Response
    {
        try {
            Database::connection()->query('SELECT 1');
            return Response::json(['status' => 'ok', 'mysql' => 'ok']);
        } catch (Throwable $error) {
            return Response::json(['status' => 'not ready', 'mysql' => $error->getMessage()], 503);
        }
    }
}
