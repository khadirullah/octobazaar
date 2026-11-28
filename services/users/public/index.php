<?php

declare(strict_types=1);

use Octobazaar\Users\App;
use Octobazaar\Users\Http\Request;

require __DIR__ . '/../vendor/autoload.php';

App::handle(Request::fromGlobals())->send();
