<?php

declare(strict_types=1);

namespace Octobazaar\Users\Otp;

use GuzzleHttp\Client;
use GuzzleHttp\Exception\GuzzleException;
use Octobazaar\Users\Config;
use RuntimeException;

/**
 * Asks the notifications service to email a code. Users never talks to a mail server itself.
 */
class Notifier
{
    private Client $client;

    public function __construct(string $baseUrl, private readonly string $internalToken)
    {
        $this->client = new Client([
            'base_uri' => $baseUrl,
            'timeout' => 10,
            'connect_timeout' => 3,
        ]);
    }

    public static function fromConfig(): self
    {
        return new self(Config::notificationsUrl(), Config::internalToken());
    }

    /**
     * @throws RuntimeException when the email could not be handed over
     */
    public function sendOtp(string $to, string $name, string $code, string $purpose, int $expiresInMinutes): void
    {
        try {
            $this->client->post('/internal/emails/otp', [
                'headers' => ['X-Internal-Token' => $this->internalToken],
                'json' => [
                    'to' => $to,
                    'name' => $name,
                    'code' => $code,
                    'purpose' => $purpose,
                    'expiresInMinutes' => $expiresInMinutes,
                ],
            ]);
        } catch (GuzzleException $error) {
            throw new RuntimeException('notifications did not send the email: ' . $error->getMessage(), 0, $error);
        }
    }
}
