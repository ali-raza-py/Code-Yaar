"""Tests for the Resend transport: payload, sender, and failure handling.

The HTTP call is mocked, so no real email is sent by the test suite.
"""

from unittest.mock import MagicMock, patch

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.test import SimpleTestCase, override_settings

from .email_backend import ResendEmailBackend


class ResendBackendTests(SimpleTestCase):
    def _message(self):
        message = EmailMultiAlternatives(
            'Subject',
            'plain body',
            'ignored@example.test',
            ['learner@example.test'],
        )
        message.attach_alternative('<p>html body</p>', 'text/html')
        return message

    @override_settings(
        DEFAULT_FROM_EMAIL='Code Yaar <noreply@codeyaar.tech>',
        RESEND_API_KEY='test-key-not-a-real-secret',
    )
    def test_payload_uses_configured_sender_and_bodies(self):
        response = MagicMock()
        response.__enter__.return_value.status = 200
        backend = ResendEmailBackend()

        with patch('urllib.request.urlopen', return_value=response) as urlopen:
            sent = backend.send_messages([self._message()])

        self.assertEqual(sent, 1)
        request = urlopen.call_args.args[0]
        self.assertNotIn(b'test-key-not-a-real-secret', request.data)
        self.assertEqual(request.get_header('Authorization'), 'Bearer test-key-not-a-real-secret')
        # The API key must never appear in the message payload.
        self.assertNotIn(b'Bearer', request.data)
        body = __import__('json').loads(request.data)
        self.assertEqual(body['from'], 'Code Yaar <noreply@codeyaar.tech>')
        self.assertEqual(body['to'], ['learner@example.test'])
        self.assertEqual(body['text'], 'plain body')
        self.assertEqual(body['html'], '<p>html body</p>')

    @override_settings(RESEND_API_KEY='')
    def test_missing_key_raises_without_network(self):
        backend = ResendEmailBackend()
        with patch('urllib.request.urlopen') as urlopen:
            with self.assertRaises(ValueError):
                backend.send_messages([self._message()])
        urlopen.assert_not_called()

    @override_settings(RESEND_API_KEY='test-key')
    def test_fail_silently_returns_zero_on_http_error(self):
        backend = ResendEmailBackend(fail_silently=True)
        with patch(
            'urllib.request.urlopen',
            side_effect=__import__('urllib.error', fromlist=['HTTPError']).HTTPError(
                'https://api.resend.com/emails', 429, 'rate limited', {}, None
            ),
        ):
            self.assertEqual(backend.send_messages([self._message()]), 0)

    def test_sender_identity_comes_from_settings_not_code(self):
        # The backend must use whatever DEFAULT_FROM_EMAIL the environment
        # configured, never a hardcoded address.
        with patch.object(settings, 'DEFAULT_FROM_EMAIL', 'Sender <from@settings.test>'):
            response = MagicMock()
            response.__enter__.return_value.status = 202
            with patch('urllib.request.urlopen', return_value=response) as urlopen:
                self.assertEqual(
                    ResendEmailBackend(api_key='test-key').send_messages([self._message()]),
                    1,
                )
        import json
        payload = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual(payload['from'], 'Sender <from@settings.test>')
