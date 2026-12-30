"""
LyriBotix - Optional SMTP email delivery.

Invites and password resets are sent by email when SMTP settings exist.
When SMTP is not configured, the caller decides how else to deliver
(see admin invite endpoint). Secrets are never logged.
"""

import logging
import smtplib
from email.message import EmailMessage

from app.config import get_settings

logger = logging.getLogger("lyribotix.email")


def smtp_configured() -> bool:
    settings = get_settings()
    return bool(settings.SMTP_HOST and settings.SMTP_FROM)


def send_email(to_email: str, subject: str, body: str) -> bool:
    settings = get_settings()
    if not smtp_configured():
        return False
    try:
        message = EmailMessage()
        message["From"] = settings.SMTP_FROM
        message["To"] = to_email
        message["Subject"] = subject
        message.set_content(body)
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as server:
            server.ehlo()
            if settings.SMTP_USE_TLS:
                server.starttls()
                server.ehlo()
            if settings.SMTP_USER and settings.SMTP_PASSWORD:
                server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            server.send_message(message)
        return True
    except Exception:
        logger.warning("Could not send email to %s", to_email, exc_info=True)
        return False
