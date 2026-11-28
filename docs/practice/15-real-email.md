# Task 15: send real email

Switch notifications from Mailpit to a real mail server, so the codes and order emails land in a real inbox.

## What you'll learn

- SMTP settings, and what STARTTLS does.
- Keeping a mail password in a secret store.
- Why tests and production often need different mail servers.

## Before you start

- Task 12 helps, for the password.
- The email options in the [root README](../../README.md#email), and the notifications settings in [its README](../../services/notifications/README.md).
- Google's page on [app passwords](https://support.google.com/accounts/answer/185833), if you use Gmail.

## Hints

<details>
<summary>Hint 1, the settings</summary>

| Variable | Gmail value |
|---|---|
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `587` |
| `SMTP_STARTTLS` | `true` |
| `SMTP_USER` | your Gmail address |
| `SMTP_PASSWORD` | an app password, never your normal password |
| `MAIL_FROM` | your Gmail address, with a name in front |

The app password needs 2-step verification on the Google account.
</details>

<details>
<summary>Hint 2, the smoke test</summary>

The smoke test reads one-time codes from Mailpit's API. With real email it cannot find them. That is one reason to keep Mailpit in a test environment and real email in production. Task 18 sets that up.
</details>

<details>
<summary>Hint 3, Amazon SES</summary>

SES is the AWS option. A new SES account starts in sandbox mode and sends only to addresses you verified.
</details>

## Done when

- Signing up with your own address delivers the code to your inbox.
- The SMTP password is in a Secret, not in any file in git.
- `curl <notifications>/health/ready` still answers `200`.
