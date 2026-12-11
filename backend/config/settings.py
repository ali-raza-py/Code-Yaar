"""
Django settings for config project.
"""

import os
import sys
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit

from dotenv import load_dotenv

# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent.parent

# Load environment variables from .env file
load_dotenv(BASE_DIR / '.env')

# SECURITY WARNING: keep the secret key used in production secret!
# Fall back to an insecure dev key when the variable is unset *or* empty, so a
# blank SECRET_KEY= line in .env does not crash cookie/session signing.
SECRET_KEY = os.getenv('SECRET_KEY') or 'django-insecure-dev-key-change-in-production'

# SECURITY WARNING: don't run with debug turned on in production!
DEBUG = os.getenv('DEBUG', 'False') == 'True'

# django-silk writes every SQL statement it records back to the database, so it
# must stay out of the test run: it would slow the suite and inflate the
# query-count assertions in learning/tests_performance.py. The test runner only
# flips settings.DEBUG off after this module is imported, hence the argv check.
_RUNNING_TESTS = len(sys.argv) > 1 and sys.argv[1] == 'test'
# django-silk is a development-only request/SQL profiler. It is never enabled
# automatically by DEBUG alone: an explicit SILK_ENABLED=true is required, so a
# production deployment that forgets to set DEBUG=False cannot silently turn the
# profiler (and its per-request database writes) on.
SILK_ENABLED = (
    os.getenv('SILK_ENABLED', '').strip().lower() in {'1', 'true', 'yes', 'on'}
    and DEBUG
    and not _RUNNING_TESTS
)

ALLOWED_HOSTS = os.getenv('ALLOWED_HOSTS', 'localhost,127.0.0.1').split(',')


# Application definition

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    # Third party
    'rest_framework',
    'rest_framework_simplejwt',
    # Enables refresh-token rotation/revocation (OutstandingToken/BlacklistedToken).
    'rest_framework_simplejwt.token_blacklist',
    'corsheaders',
    *(['debug_toolbar'] if DEBUG else []),
    # Dev-only request/SQL profiler (django-silk); never installed when DEBUG is off.
    *(['silk'] if SILK_ENABLED else []),
    # Local
    'learning',
    'certificates',
]

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    # Dev-only profiler; placed high so it times the full request. DEBUG-gated.
    *(['silk.middleware.SilkyMiddleware'] if SILK_ENABLED else []),
    'corsheaders.middleware.CorsMiddleware',
    # Cache-Control headers for public API responses + server response cache.
    'learning.middleware.PublicCacheControlMiddleware',
    'learning.middleware.ResponseCacheMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    *(['debug_toolbar.middleware.DebugToolbarMiddleware'] if DEBUG else []),
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'learning.middleware.MaintenanceModeMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

# The toolbar is intentionally available only while Django DEBUG is enabled.
# Keep the allowlist configurable for local containers and remote development.
if DEBUG:
    INTERNAL_IPS = [
        address.strip()
        for address in os.getenv('INTERNAL_IPS', '127.0.0.1,::1').split(',')
        if address.strip()
    ]

# ─── django-silk (development request/SQL profiler) ───
# A local debugging aid only: installed and configured solely while DEBUG is on,
# so it is never active in production. Its UI at /silk/ requires an
# authenticated *staff* login (SILKY_PERMISSIONS defaults to user.is_staff) and
# silk redacts sensitive keys (password/token/secret/...) from recorded
# payloads. Stored history is bounded so the local database cannot grow forever.
if SILK_ENABLED:
    # Health probes must stay fast and must not generate profiler database
    # writes; the dev launcher gives the liveness probe a short timeout.
    SILKY_IGNORE_PATHS = ['/api/health/', '/api/health/ready/']
    SILKY_AUTHENTICATION = True
    SILKY_AUTHORISATION = True
    SILKY_MAX_RECORDED_REQUESTS = 500
    SILKY_PYTHON_PROFILER = False

# Reverse-proxy awareness (set behind nginx/traefik in production so
# is_secure() honours the client-facing scheme).
if os.getenv('USE_X_FORWARDED_PROTO') == 'True':
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')

ROOT_URLCONF = 'config.urls'

# Auth backends — allow signing in with email or username

AUTHENTICATION_BACKENDS = [
    'learning.authentication.EmailOrUsernameModelBackend',
    'django.contrib.auth.backends.ModelBackend',
]

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [BASE_DIR / 'templates'],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'config.wsgi.application'


# Database resolution order:
#   1. DATABASE_URL                 - full PostgreSQL connection string, parsed
#                                     with dj-database-url.
#   2. DB_ENGINE=postgres + DB_*    - discrete PostgreSQL settings.
#   3. DB_ENGINE=sqlite             - explicit local-development override.
#   4. sqlite file fallback         - keeps an unconfigured checkout usable.
# https://docs.djangoproject.com/en/6.1/ref/settings/#databases

_database_url = os.getenv('DATABASE_URL', '').strip()
# Older local examples used a [YOUR-PASSWORD] marker. Retain support for it
# while keeping the real password out of source code and allowing characters
# such as @, /, and : in DB_PASSWORD.
if '[YOUR-PASSWORD]' in _database_url:
    from urllib.parse import quote

    _database_url = _database_url.replace(
        '[YOUR-PASSWORD]', quote(os.getenv('DB_PASSWORD', ''), safe='')
    )
_db_engine = os.getenv('DB_ENGINE', '').strip().lower()

if _database_url and _db_engine == 'sqlite':
    raise RuntimeError(
        'DATABASE_URL is configured for PostgreSQL, but DB_ENGINE=sqlite. '
        'Remove DB_ENGINE=sqlite or remove DATABASE_URL intentionally.'
    )

if _database_url:
    import dj_database_url

    if _database_url.startswith('sqlite'):
        raise RuntimeError(
            'DATABASE_URL must be a PostgreSQL URL. Use DB_ENGINE=sqlite '
            'for an explicit local SQLite configuration.'
        )

    DATABASES = {
        'default': dj_database_url.parse(
            _database_url,
            # Supabase Session Pooler caps client slots (15 on the plan in use).
            # Persistent Django connections hold a pooler client slot open for
            # the whole CONN_MAX_AGE window even when idle, so they exhaust the
            # pool under concurrent load. Short-lived connections (CONN_MAX_AGE=0)
            # return each slot to the pooler as soon as the request ends. Override
            # with DB_CONN_MAX_AGE only if a transaction pooler or dedicated
            # connection is in use.
            conn_max_age=int(os.getenv('DB_CONN_MAX_AGE', '0')),
            conn_health_checks=True,
        )
    }
    DATABASES['default'].setdefault('ENGINE', 'django.db.backends.postgresql')
    _opts = DATABASES['default'].setdefault('OPTIONS', {})
    _opts['sslmode'] = os.getenv('DB_SSLMODE', 'require')
elif _db_engine == 'sqlite':
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.sqlite3',
            'NAME': BASE_DIR / 'db.sqlite3',
        }
    }
else:
    _db_host = os.getenv('DB_HOST', 'localhost')
    # Hosted Postgres (Supabase and similar) reject non-TLS connections and
    # require sslmode; a local server does not. Default to 'require' for any
    # remote host, '' (server preference) for localhost so local dev still works.
    _default_sslmode = '' if _db_host in ('', 'localhost', '127.0.0.1', '::1') else 'require'
    _is_supabase_pooler = '.pooler.supabase.com' in _db_host
    # Supabase transaction pooler (6543) multiplexes many clients onto a small
    # pool; the session pooler (5432) caps clients (often 15) and is easily
    # exhausted by dev server workers/migrations. Prefer transaction mode when a
    # pooler host is configured unless the port is explicitly overridden.
    _default_db_port = '6543' if _is_supabase_pooler else '5432'
    _db_port = os.getenv('DB_PORT', _default_db_port)
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.postgresql',
            'NAME': os.getenv('DB_NAME', 'code_yaar'),
            'USER': os.getenv('DB_USER', 'postgres'),
            'PASSWORD': os.getenv('DB_PASSWORD', ''),
            'HOST': _db_host,
            'PORT': _db_port,
            # Short-lived connections by default for hosted Postgres behind a
            # pooler: each request returns its client slot to the pooler
            # immediately instead of holding it for CONN_MAX_AGE seconds.
            # Reconnecting costs a TCP+TLS handshake, but that is cheaper than
            # exhausting a small pool with idle persistent connections.
            # Override with DB_CONN_MAX_AGE only when a dedicated connection
            # makes persistent connections safe.
            'CONN_MAX_AGE': int(os.getenv('DB_CONN_MAX_AGE', '0')),
            'OPTIONS': {
                'sslmode': os.getenv('DB_SSLMODE', _default_sslmode),
            },
        }
    }
    # Transaction poolers do not support server-side cursors/prepared statement
    # reuse across pooled backends; disabling avoids failures in pooled mode.
    if _is_supabase_pooler or _db_port == '6543':
        DATABASES['default']['DISABLE_SERVER_SIDE_CURSORS'] = True

if DATABASES['default']['ENGINE'] != 'django.db.backends.sqlite3':
    # Pool-safety for hosted Postgres: validate a reused connection before it
    # is handed to a request, and cap how long one lives so a pooler-side kill
    # can never strand a stale server-side connection.
    DATABASES['default']['CONN_HEALTH_CHECKS'] = True
    DATABASES['default']['CONN_MAX_AGE'] = int(os.getenv('DB_CONN_MAX_AGE', '0'))


# Password validation
# https://docs.djangoproject.com/en/6.1/ref/settings/#auth-password-validators

AUTH_PASSWORD_VALIDATORS = [
    {
        'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator',
    },
]


# Internationalization
# https://docs.djangoproject.com/en/6.1/topics/i18n/

LANGUAGE_CODE = 'en-us'

TIME_ZONE = 'UTC'

USE_I18N = True

USE_TZ = True


# Static files (CSS, JavaScript, Images)
# https://docs.djangoproject.com/en/6.1/howto/static-files/

STATIC_URL = 'static/'
# Where `manage.py collectstatic` gathers files for production serving.
STATIC_ROOT = BASE_DIR / 'staticfiles'

# Media files (generated certificate PDFs, uploads)
MEDIA_URL = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'

# Public base URL used to build certificate verification links embedded in QR
# codes. Must be set to the real site origin in production (.env SITE_URL).
def _base_url(name: str, default: str) -> str:
    value = os.getenv(name, default).strip().rstrip('/')
    parsed = urlsplit(value)
    if (
        parsed.scheme not in {'http', 'https'}
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.path not in ('', '/')
        or parsed.query
        or parsed.fragment
    ):
        raise RuntimeError(f'{name} must be an absolute application origin.')
    return value

# Canonical application origin. APP_BASE_URL is preferred; legacy
# FRONTEND_URL/SITE_URL remain supported for existing deployments.
_default_app_base = os.getenv('FRONTEND_URL') or os.getenv('SITE_URL') or (
    'http://localhost:3000' if DEBUG else 'https://codeyaar.tech'
)
APPLICATION_BASE_URL = _base_url('APP_BASE_URL', _default_app_base)
SITE_URL = APPLICATION_BASE_URL

# Certificate issuance defaults (per-course values override these in the DB).
CERTIFICATE_DEFAULT_PASSING_SCORE = float(os.getenv('CERT_PASSING_SCORE', '70'))

# Origins used to build links inside transactional emails. `FRONTEND_URL`
# must point at the Next.js app; verification/reset links are frontend routes
# that exchange their token for an API call.
FRONTEND_URL = APPLICATION_BASE_URL
BACKEND_URL = _base_url(
    'BACKEND_URL',
    os.getenv('BACKEND_URL', 'http://127.0.0.1:8000'),
)

# Email
# https://docs.djangoproject.com/en/6.1/topics/email/#topic-email-configuration
# Django 6 configures transports through `MAILERS`; the legacy EMAIL_* settings
# are rejected when MAILERS exists, so transport options live under OPTIONS.
# The console backend is the safe default (nothing leaves the machine); set
# EMAIL_BACKEND to smtp.EmailBackend plus the EMAIL_HOST* values to deliver real
# mail. For Gmail: EMAIL_HOST=smtp.gmail.com, EMAIL_PORT=587, EMAIL_USE_TLS=True
# and EMAIL_HOST_PASSWORD set to a 16-character App Password (not the account
# password - Google no longer accepts those for SMTP).


def _env_flag(name, default=False):
    """Read a boolean env var; `True`, `1`, `yes` and `on` all mean true."""
    return os.getenv(name, str(default)).strip().lower() in {
        '1',
        'true',
        'yes',
        'on',
    }


EMAIL_BACKEND_PATH = os.getenv(
    'EMAIL_BACKEND', 'django.core.mail.backends.console.EmailBackend'
)
DEFAULT_FROM_EMAIL = os.getenv('DEFAULT_FROM_EMAIL', 'Code Yaar <no-reply@codeyaar.dev>')
# Resend transport (config.email_backend.ResendEmailBackend). Never a secret
# in code: the key is read from RESEND_API_KEY in the backend environment.
RESEND_API_KEY = os.getenv('RESEND_API_KEY', '')
RESEND_FROM_EMAIL = os.getenv('RESEND_FROM_EMAIL', '').strip()
RESEND_FROM_NAME = os.getenv('RESEND_FROM_NAME', '').strip()
RESEND_TIMEOUT = int(os.getenv('RESEND_TIMEOUT') or 15)
if RESEND_FROM_EMAIL and RESEND_FROM_NAME:
    DEFAULT_FROM_EMAIL = f'{RESEND_FROM_NAME} <{RESEND_FROM_EMAIL}>'
elif RESEND_FROM_EMAIL:
    DEFAULT_FROM_EMAIL = RESEND_FROM_EMAIL
# Reply-to for admin-composed campaign mail only; empty means mail replies go
# back to the sender address itself. The composer never lets a caller override
# the From identity — this is the only knob, and it lives here server-side.
REPLY_TO_EMAIL = os.getenv('REPLY_TO_EMAIL', '').strip()

MAILERS = {
    'default': {
        'BACKEND': EMAIL_BACKEND_PATH,
    },
}

# SMTP options are only passed to the SMTP backend: other backends (console,
# file, locmem) reject unknown options.
if EMAIL_BACKEND_PATH.endswith('smtp.EmailBackend'):
    MAILERS['default']['OPTIONS'] = {
        'host': os.getenv('EMAIL_HOST', 'localhost').strip(),
        'port': int(os.getenv('EMAIL_PORT') or 25),
        'username': os.getenv('EMAIL_HOST_USER', '').strip(),
        # Google shows App Passwords in four groups of four characters. The
        # spaces are presentation only and make the SMTP login fail when sent
        # verbatim, so they are stripped here instead of relying on the user.
        'password': os.getenv('EMAIL_HOST_PASSWORD', '').replace(' ', ''),
        'use_tls': _env_flag('EMAIL_USE_TLS'),
        'use_ssl': _env_flag('EMAIL_USE_SSL'),
        'timeout': int(os.getenv('EMAIL_TIMEOUT') or 10),
    }

# ─── Django cache framework ──────────────────────────────────────────────
# LocMemCache in development (one process, no shared state — fine for `runserver`).
# Production: set REDIS_URL to use Redis as a shared cache backend. Redis is
# optional; the cache degrades gracefully to per-process memory when absent.
# Cache keys are prefixed so multiple environments/projects never collide.
# Never cache authenticated/personalized responses here — cache keys include
# the caller's scope only when explicitly chosen by a view.
_CACHE_LOCATION = os.getenv('REDIS_URL', '').strip()
CACHES = {
    'default': {
        'BACKEND': 'django.core.cache.backends.redis.RedisCache'
        if _CACHE_LOCATION
        else 'django.core.cache.backends.locmem.LocMemCache',
        'LOCATION': _CACHE_LOCATION or 'code-yaar-locmem',
        'KEY_PREFIX': os.getenv('CACHE_KEY_PREFIX', 'cy:v1:'),
        'TIMEOUT': 300,
        'OPTIONS': {
            'CLIENT_CLASS': 'redis.ConnectionPool'
            if _CACHE_LOCATION
            else None,
        } if _CACHE_LOCATION else {},
    }
}

# Default primary key field type
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# CORS Configuration
# `localhost` and `127.0.0.1` are two different origins, and Next.js answers on
# both. Allowing only one of them makes every request from the other fail as an
# opaque "Failed to fetch" in the browser, so both are allowed in development.
DEV_FRONTEND_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000']

CORS_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        'ALLOWED_ORIGINS',
        ','.join(DEV_FRONTEND_ORIGINS if DEBUG else DEV_FRONTEND_ORIGINS[:1]),
    ).split(',')
    if origin.strip()
]

CORS_ALLOW_CREDENTIALS = True

# CSRF: trust the site origin (used by admin/API sessions) in addition to
# any comma-separated origins provided via env.
_csrf_origins = [SITE_URL, *os.getenv('CSRF_TRUSTED_ORIGINS', '').split(',')]
if DEBUG:
    _csrf_origins += DEV_FRONTEND_ORIGINS
CSRF_TRUSTED_ORIGINS = [origin.strip() for origin in _csrf_origins if origin.strip()]

# Hardening applied whenever DEBUG is off — never weaken these in prod.
if not DEBUG:
    SECURE_CONTENT_TYPE_NOSNIFF = True
    # Production is served over HTTPS (client-facing). SameSite=None cookies
    # require Secure, so both default on in production. The reverse proxy
    # (EthioDeploy) terminates HTTPS; SECURE_PROXY_SSL_HEADER above keeps
    # is_secure() honest for Django internals.
    SESSION_COOKIE_SECURE = os.getenv('SESSION_COOKIE_SECURE', 'True') == 'True'
    CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE
    # Cross-site credentialed requests (Vercel frontend -> EthioDeploy backend)
    # need SameSite=None so the HttpOnly refresh and CSRF cookies are actually
    # sent with fetch(..., credentials: 'include'). SameSite=Lax is withheld by
    # browsers on cross-site subresource requests, which silently broke token
    # refresh after a browser refresh and logged users out.
    SESSION_COOKIE_SAMESITE = 'None'
    CSRF_COOKIE_SAMESITE = 'None'
    SECURE_HSTS_SECONDS = int(os.getenv('SECURE_HSTS_SECONDS', '31536000'))
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True

# ─── Authentication: JWT access + HttpOnly refresh cookie ───
#
# Access tokens are short-lived and only ever held in frontend memory.
# Refresh tokens live in an HttpOnly cookie so they are never readable by
# JavaScript, are rotated on every refresh, and are blacklisted on rotation,
# logout, password change, and password reset.

SIMPLE_JWT = {
    'ACCESS_TOKEN_LIFETIME': timedelta(
        minutes=int(os.getenv('JWT_ACCESS_TOKEN_MINUTES') or 15)
    ),
    'REFRESH_TOKEN_LIFETIME': timedelta(
        days=int(os.getenv('JWT_REFRESH_TOKEN_DAYS') or 7)
    ),
    'ROTATE_REFRESH_TOKENS': True,
    'BLACKLIST_AFTER_ROTATION': True,
    'AUTH_HEADER_TYPES': ('Bearer',),
    'UPDATE_LAST_LOGIN': False,
}

# Refresh cookie. SameSite=Lax in development (same-site localhost pair);
# SameSite=None in production so the HttpOnly cookie survives cross-site
# credentialed requests from the Vercel frontend to the EthioDeploy backend.
# Re-validated by a CSRF double-submit check on every cookie-based endpoint
# (`/auth/token/refresh/`, `/auth/logout/`).
# SameSite=None additionally requires Secure=True, which is on by default in
# production (AUTH_REFRESH_COOKIE_SECURE).
AUTH_REFRESH_COOKIE_NAME = os.getenv('AUTH_REFRESH_COOKIE_NAME', 'cy_refresh')
AUTH_REFRESH_COOKIE_PATH = os.getenv('AUTH_REFRESH_COOKIE_PATH', '/')
AUTH_REFRESH_COOKIE_DOMAIN = os.getenv('AUTH_REFRESH_COOKIE_DOMAIN') or None
AUTH_REFRESH_COOKIE_SAMESITE = os.getenv(
    'AUTH_REFRESH_COOKIE_SAMESITE', 'Lax' if DEBUG else 'None'
)
# Override with AUTH_REFRESH_COOKIE_SAMESITE=None in the production deployment
# environment only if you intentionally want Lax (e.g. same-site frontend/API).
AUTH_REFRESH_COOKIE_SECURE = os.getenv(
    'AUTH_REFRESH_COOKIE_SECURE', 'False' if DEBUG else 'True'
) == 'True'

# Email verification / password reset token lifetimes.
AUTH_EMAIL_VERIFICATION_TTL_HOURS = int(
    os.getenv('AUTH_EMAIL_VERIFICATION_TTL_HOURS') or 24
)
AUTH_PASSWORD_RESET_TTL_MINUTES = int(
    os.getenv('AUTH_PASSWORD_RESET_TTL_MINUTES') or 60
)
# When True, unverified accounts cannot sign in, and endpoints guarded by
# `IsEmailVerified` reject them. Left unset it follows the mail transport: a
# platform that demands verification it cannot deliver would lock every new
# account out, so the gate arms itself only once SMTP has a password. Set
# AUTH_REQUIRE_EMAIL_VERIFICATION=True/False to force the policy either way.
_verification_flag = os.getenv('AUTH_REQUIRE_EMAIL_VERIFICATION', '').strip().lower()
if _verification_flag:
    AUTH_REQUIRE_EMAIL_VERIFICATION = _verification_flag in {'1', 'true', 'yes', 'on'}
else:
    AUTH_REQUIRE_EMAIL_VERIFICATION = bool(
        EMAIL_BACKEND_PATH.endswith('smtp.EmailBackend')
        and os.getenv('EMAIL_HOST_PASSWORD', '').strip()
    )

# Django REST Framework
REST_FRAMEWORK = {
    # The `format` query parameter is reserved by the download endpoints
    # (certificates/badges use `?format=pdf|png|svg`) to pick a file type, so it
    # must NOT double as DRF's content-negotiation override — otherwise DRF tries
    # to find a renderer named "pdf", fails, and returns 404 before the view
    # runs. Representation is negotiated purely via the Accept header instead.
    'URL_FORMAT_OVERRIDE': None,
    'DEFAULT_AUTHENTICATION_CLASSES': [
        'rest_framework_simplejwt.authentication.JWTAuthentication',
        'rest_framework.authentication.SessionAuthentication',
    ],
    'DEFAULT_PERMISSION_CLASSES': [
        'rest_framework.permissions.IsAuthenticatedOrReadOnly',
    ],
    'DEFAULT_PAGINATION_CLASS': 'learning.pagination.FlexiblePagination',
    'PAGE_SIZE': 100,
    # Scoped throttles guard credential endpoints against brute force and
    # email-bombing. Views opt in through `throttle_scope`.
    'DEFAULT_THROTTLE_CLASSES': [
        'rest_framework.throttling.ScopedRateThrottle',
    ],
    'DEFAULT_THROTTLE_RATES': {
        'auth_login': os.getenv('THROTTLE_AUTH_LOGIN', '10/min'),
        'auth_register': os.getenv('THROTTLE_AUTH_REGISTER', '10/hour'),
        'auth_verify_email': os.getenv('THROTTLE_AUTH_VERIFY_EMAIL', '20/min'),
        'auth_resend_verification': os.getenv(
            'THROTTLE_AUTH_RESEND_VERIFICATION', '5/hour'
        ),
        'auth_password_reset': os.getenv('THROTTLE_AUTH_PASSWORD_RESET', '5/hour'),
        'auth_password_reset_confirm': os.getenv(
            'THROTTLE_AUTH_PASSWORD_RESET_CONFIRM', '10/hour'
        ),
        'auth_change_password': os.getenv(
            'THROTTLE_AUTH_CHANGE_PASSWORD', '10/hour'
        ),
        'auth_refresh': os.getenv('THROTTLE_AUTH_REFRESH', '120/min'),
        'avatar_upload': os.getenv('THROTTLE_AVATAR_UPLOAD', '10/min'),
        'portfolio_media_upload': os.getenv('THROTTLE_PORTFOLIO_MEDIA_UPLOAD', '20/min'),
        # Admin composer sends (send / test / resend) per administrator.
        'email_campaign_send': os.getenv('THROTTLE_EMAIL_CAMPAIGN_SEND', '60/hour'),
    },
}

