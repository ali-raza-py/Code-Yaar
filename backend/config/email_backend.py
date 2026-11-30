"""Resend transactional email backend for Django 6.

Set ``EMAIL_BACKEND=config.email_backend.ResendEmailBackend`` and provide
``RESEND_API_KEY`` to send existing Django mail through Resend. The Rest of the
application (verification, password reset, campaigns, admin composer) keeps
using ``EmailMultiAlternatives`` unchanged: this class only replaces the
transport, exactly as the built-in SMTP backend does.

Secrets and the From identity come exclusively from environment-backed Django
settings. Nothing here logs the API key or message bodies.
"""

import json
import urllib.error
import urllib.request

from django.conf import settings
from django.core.mail.backends.base import BaseEmailBackend


RESEND_API_URL = "https://api.resend.com/emails"


class ResendEmailBackend(BaseEmailBackend):
    """Send Django EmailMessages through the Resend HTTP API."""

    def __init__(self, *, api_key=None, timeout=None, **kwargs):
        super().__init__(**kwargs)
        self.api_key = (
            api_key
            if api_key is not None
            else getattr(settings, "RESEND_API_KEY", "")
        )
        self.timeout = timeout if timeout is not None else int(
            getattr(settings, "RESEND_TIMEOUT", 15)
        )

    def send_messages(self, email_messages):
        if not email_messages:
            return 0
        sent = 0
        for message in email_messages:
            if self._send_one(message):
                sent += 1
        return sent

    def _send_one(self, message):
        key = str(self.api_key or "").strip()
        if not key:
            if not self.fail_silently:
                raise ValueError(
                    "RESEND_API_KEY is empty. Set it in the backend environment."
                )
            return False

        recipients = list(message.to) + list(message.cc) + list(message.bcc)
        if not recipients:
            return False

        payload = {
            "from": getattr(
                settings, "DEFAULT_FROM_EMAIL", "Code Yaar <noreply@codeyaar.tech>"
            ),
            "to": recipients,
            "subject": str(message.subject or ""),
        }
        text = message.body or ""
        if text:
            payload["text"] = str(text)
        html = ""
        for alternative in getattr(message, "alternatives", []) or []:
            content_type = getattr(alternative, "mimetype", None)
            body = getattr(alternative, "content", None)
            if content_type is None and isinstance(alternative, (tuple, list)):
                content_type, body = alternative[0], alternative[1]
            if content_type == "text/html":
                html = body or ""
                break
        if html:
            payload["html"] = str(html)
        reply_to = list(getattr(message, "reply_to", []) or [])
        if reply_to:
            payload["reply_to"] = reply_to

        data = json.dumps(payload).encode("utf-8")
        request = urllib.request.Request(
            RESEND_API_URL,
            data=data,
            method="POST",
            headers={
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
                "User-Agent": "code-yaar-django-resend/1.0",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                # A 2xx is an accepted send; delivery is confirmed by Resend
                # webhooks/dashboard, never by this response alone.
                return 200 <= response.status < 300
        except urllib.error.HTTPError as exc:
            # Log status only: the body may echo message content or identifiers.
            if not self.fail_silently:
                raise RuntimeError(
                    f"Resend rejected an email (HTTP {exc.code})."
                ) from None
            return False
        except (urllib.error.URLError, TimeoutError, OSError):
            if not self.fail_silently:
                raise
            return False
