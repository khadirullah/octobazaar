"""Sends plain text email over SMTP.

The same code works with Mailpit on a laptop, Gmail with an app password,
Amazon SES or any other SMTP server. Only the settings change.
"""

import smtplib
from email.message import EmailMessage
from email.utils import make_msgid

from app.config import Settings


class MailError(Exception):
    """The mail server could not be reached or refused the email."""


class Mailer:
    def __init__(self, settings: Settings):
        self._settings = settings

    def send(self, to: str, subject: str, body: str) -> None:
        message = EmailMessage()
        message["From"] = self._settings.mail_from
        message["To"] = to
        message["Subject"] = subject
        message["Message-ID"] = make_msgid(domain="octobazaar.test")
        message.set_content(body)

        try:
            with smtplib.SMTP(self._settings.smtp_host, self._settings.smtp_port, timeout=10) as smtp:
                if self._settings.smtp_starttls:
                    smtp.starttls()
                if self._settings.smtp_user:
                    smtp.login(self._settings.smtp_user, self._settings.smtp_password)
                smtp.send_message(message)
        except (smtplib.SMTPException, OSError) as error:
            raise MailError(str(error)) from error
