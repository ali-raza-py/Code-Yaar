# Code Yaar production environment

Cloudflare Workers runs the Next.js frontend. The Python host runs Django and owns the Supabase PostgreSQL connection, authentication, and email delivery. The Oracle service in this checkout runs Django with `config.production`. The instructions below use that module and the intended frontend origin `https://codeyaar.tech`.

## Hostnames and rollout blockers

| Role | Repository target | Public check on November 28, 2026 (PKT) |
| --- | --- | --- |
| Frontend | `https://codeyaar.tech` | Returned a 308 to `https://www.codeyaar.tech/`. The `www` hostname did not resolve from the verification environment. Make the apex serve the Worker and update the existing redirect before cutover. If both hosts serve the app, add both exact origins to Django's CORS and CSRF allowlists. |
| Django API | `https://api.codeyaar.tech`, from `backend/deploy/oracle/Caddyfile` | The intended hostname did not resolve. Its DNS, TLS, and Django readiness are deployment blockers. |
| Existing hosted API | `https://code-yaar.ethiodeploy.app`, from frontend image configuration and the local Django configuration | `/api/health/ready/` returned 200. Login preflights for the apex and `www` returned 200 without `Access-Control-Allow-Origin`. This host is unsuitable for browser login from either origin as currently configured. |

Use the intended API values below once the API checks pass. For an approved alternate API, substitute its origin for `BACKEND_URL`, its hostname for `ALLOWED_HOSTS`, and its origin plus `/api` for `NEXT_PUBLIC_API_URL`. A different registrable domain also requires an authentication review for cross-site cookies.

## Cloudflare Workers Builds

Open **Workers & Pages → the frontend Worker → Settings → Build** and enter these settings. The locked Wrangler version requires Node.js `>=22.12.0`. The build instructions pin `24.22.1`, which is available on the Workers Builds image. [Workers Builds configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) · [Build image](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/)

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Root directory | `frontend` |
| Build command | `npm run cf:build` |
| Deploy command | `npm run cf:deploy` |
| Build Node.js version | `24.22.1` |

### Cloudflare build variables

Open **Settings → Build → Build variables and secrets**. Add each row as a plaintext build variable for the production branch. Use separate staging values on preview builds. The two `NEXT_PUBLIC_*` URLs are embedded by Next.js at build time. Build a new Worker version whenever either URL changes. [OpenNext environment variables](https://opennext.js.org/cloudflare/howtos/env-vars)

| Variable name | Production value or placeholder | Type | Required | Purpose | Configuration location |
| --- | --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `https://api.codeyaar.tech/api` once confirmed | Public build variable | Yes | API base for the browser, server rendering, and course prerendering. Use `/api` without a trailing slash. | Cloudflare → Settings → Build → Build variables and secrets |
| `NEXT_PUBLIC_SITE_URL` | `https://codeyaar.tech` | Public build variable | Yes | Frontend origin for server-generated share links. | Cloudflare → Settings → Build → Build variables and secrets |
| `NODE_VERSION` | `24.22.1` | Build toolchain variable | Recommended pin | Selects the build image's Node.js version. | Cloudflare → Settings → Build → Build variables and secrets |

`NODE_ENV` is set by Next.js for standard `dev` and `build` commands. Workers Builds manages its own deployment API token by default. Backend signing keys, database credentials, SMTP credentials, and the runner token belong on the Python host. [Workers Builds deployment credentials](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)

### Cloudflare runtime variables

| Variable name | Production value or placeholder | Type | Required | Purpose | Configuration location |
| --- | --- | --- | --- | --- | --- |
| None required | Leave dashboard entries empty for this app | Worker runtime text | No | The Next.js app uses the build-time public URLs. | Cloudflare → Settings → Variables & Secrets |

`ASSETS`, `IMAGES`, `WORKER_SELF_REFERENCE`, `NEXT_INC_CACHE_R2_BUCKET`, and `NEXT_CACHE_DO_QUEUE` are resource bindings declared in `frontend/wrangler.jsonc`. Confirm the Worker name, R2 bucket, and Images availability as described in the [deployment guide](CLOUDFLARE_DEPLOYMENT.md#synchronize-the-worker-and-its-bindings).

The installed adapter supports optional `NEXT_INC_CACHE_R2_PREFIX` (default `incremental-cache`), `NEXT_CACHE_DO_QUEUE_MAX_REVALIDATION`, `NEXT_CACHE_DO_QUEUE_REVALIDATION_TIMEOUT_MS`, `NEXT_CACHE_DO_QUEUE_RETRY_INTERVAL_MS`, `NEXT_CACHE_DO_QUEUE_MAX_RETRIES`, and `NEXT_CACHE_DO_QUEUE_DISABLE_SQLITE`. The current configuration uses their defaults. If you set an R2 prefix, make the same value available to the OpenNext deploy CLI and the Worker, for example through Wrangler `vars`, so the cache writer and reader agree. `OPEN_NEXT_BUILD_ID` and `__OPEN_NEXT_BUILD_ID` come from the adapter and build output.

### Cloudflare runtime secrets

| Variable name | Production value or placeholder | Type | Required | Purpose | Configuration location |
| --- | --- | --- | --- | --- | --- |
| None required | Leave dashboard entries empty for this app | Worker runtime secret | No | Django handles signing, database access, and SMTP. | Cloudflare → Settings → Variables & Secrets |

## Django backend production variables

Enter these values on the Python host. The checked-in Oracle API service reads `/etc/codeyaar/api.env` and sets `DJANGO_SETTINGS_MODULE` in its unit. Configure secrets through the host's protected environment. The placeholders refer to existing service values. `BACKEND_URL` is the origin without `/api`; it is used for Django-owned links and media. `SITE_URL` and `FRONTEND_URL` serve distinct backend consumers and both use the canonical frontend origin here.

| Variable name | Production value or placeholder | Type | Required | Purpose | Configuration location |
| --- | --- | --- | --- | --- | --- |
| `DJANGO_SETTINGS_MODULE` | `config.production` | Text | Yes | Loads production validation and hardening. | API systemd unit or Python process environment |
| `DEBUG` | `False` | Boolean | Set explicitly | Keeps development tooling off when Django imports base settings. | Django host |
| `SECRET_KEY` | `<EXISTING_DJANGO_SIGNING_SECRET>` | Secret | Yes, or alias | Signs JWTs, sessions, and email actions. Production requires a strong value of at least 50 characters. | Django host |
| `ALLOWED_HOSTS` | `api.codeyaar.tech,127.0.0.1` | CSV hostnames | Yes, or alias | Allows the API hostname and the local API probe. | Django host |
| `SITE_URL` | `https://codeyaar.tech` | HTTPS origin | Yes | Builds public verification and certificate links. | Django host |
| `FRONTEND_URL` | `https://codeyaar.tech` | HTTPS origin | Yes | Builds learner links, verification email links, and reset links. | Django host |
| `BACKEND_URL` | `https://api.codeyaar.tech` once confirmed | HTTPS origin | Yes | Builds public Django links, campaign banners and opt-outs, and legacy media links. | Django host |
| `ALLOWED_ORIGINS` | `https://codeyaar.tech` | CSV HTTPS origins | Yes, or alias | Allows credentialed browser API requests. | Django host |
| `CSRF_TRUSTED_ORIGINS` | `https://codeyaar.tech` | CSV HTTPS origins | Yes | Trusts the frontend for Django's CSRF origin checks. | Django host |
| `DATABASE_URL` | `<EXISTING_SUPABASE_POSTGRES_URL>` | Secret | Choose this or the `DB_*` connection fields below | Complete PostgreSQL connection string. Leave `DB_ENGINE` unset when using this form. | Django host |
| `DB_ENGINE` | `postgres` | Text | If using separate database fields | Selects PostgreSQL. | Django host |
| `DB_HOST` | `<SUPABASE_POOLER_HOST>` | Text | If using separate database fields | Supabase PostgreSQL host from its connection details. | Django host |
| `DB_PORT` | `5432` for the existing session pooler | Integer | Set for session pooling | Overrides the code's pooler port default of `6543` for the observed session-pooler setup. Use the port issued for the chosen connection mode. | Django host |
| `DB_NAME` | `<SUPABASE_DATABASE_NAME>` | Text | If using separate database fields | Existing database name. | Django host |
| `DB_USER` | `<SUPABASE_POOLER_USER>` | Text | If using separate database fields | Existing database or pooler login. | Django host |
| `DB_PASSWORD` | `<SUPABASE_DATABASE_PASSWORD>` | Secret | If using separate database fields | Database login password. | Django host |
| `DB_SSLMODE` | `require` | Text | Default | Requires PostgreSQL TLS. Set `verify-ca` or `verify-full` here when configured with trusted CA material. | Django host |
| `DB_CONN_MAX_AGE` | `0` | Integer, seconds | Default | Releases connections promptly, especially for limited session-pooler slots. | Django host |
| `EMAIL_BACKEND` | `django.core.mail.backends.smtp.EmailBackend` | Text | Yes | Sends account verification, reset, and campaign mail. | Django host |
| `EMAIL_HOST` | `<SMTP_HOST>` | Text | Yes | SMTP server. | Django host |
| `EMAIL_PORT` | `587` for STARTTLS, or the provider's port | Integer | Provider-dependent | SMTP transport port. | Django host |
| `EMAIL_HOST_USER` | `<SMTP_USERNAME>` | Text | Yes | SMTP login. | Django host |
| `EMAIL_HOST_PASSWORD` | `<SMTP_PASSWORD>` | Secret | Yes | SMTP credential, such as a provider-issued app password. | Django host |
| `EMAIL_USE_TLS` | `True` for STARTTLS | Boolean | Provider-dependent | Enables STARTTLS. | Django host |
| `EMAIL_USE_SSL` | `False` for STARTTLS | Boolean | Provider-dependent | Enables implicit TLS when the SMTP provider requires it. Enable only one transport mode. | Django host |
| `DEFAULT_FROM_EMAIL` | `<VERIFIED_SENDER_ADDRESS>` | Text | Yes | Sender identity approved by the SMTP provider. | Django host |
| `AUTH_REFRESH_COOKIE_SAMESITE` | `Lax` | Text | Recommended for the intended same-site hosts | Controls the API refresh cookie. The inherited default is `None` with `DEBUG=False`. | Django host |
| `AUTH_REFRESH_COOKIE_DOMAIN` | Unset | Text | No | Keeps the refresh cookie scoped to the API hostname. | Django host |
| `SANDBOX_RUNNER_URL` | `http://127.0.0.1:8765` | Text | Default | Internal address for the isolated runner on the Django host. | Django host |
| `SANDBOX_RUNNER_TOKEN` | `<SHARED_RUNNER_SECRET>` | Secret | Yes | Shared credential of at least 32 characters. Use the same value in the API and runner services. | Django host and `/etc/codeyaar/sandbox-runner.env` |

Production accepts `DJANGO_SECRET_KEY`, `DJANGO_ALLOWED_HOSTS`, and `CORS_ALLOWED_ORIGINS` as aliases with precedence over their corresponding rows. Set one name per setting. `DATABASE_URL` takes precedence over discrete fields and conflicts with `DB_ENGINE=sqlite`. The legacy `[YOUR-PASSWORD]` marker in a DSN is supported through `DB_PASSWORD`; use the full protected DSN for new configuration. The app connects to Supabase over PostgreSQL and uses no Supabase browser SDK keys.

### Optional Django variables and runner settings

| Variables | Defaults and scope |
| --- | --- |
| `EMAIL_TIMEOUT`, `REPLY_TO_EMAIL` | SMTP timeout `10` seconds and optional reply-to address for campaign mail. |
| `JWT_ACCESS_TOKEN_MINUTES`, `JWT_REFRESH_TOKEN_DAYS` | `15` minutes and `7` days. Django signs tokens using the Django signing key. |
| `AUTH_REFRESH_COOKIE_NAME`, `AUTH_REFRESH_COOKIE_PATH` | `cy_refresh` and `/`. The default path covers refresh and logout. |
| `AUTH_EMAIL_VERIFICATION_TTL_HOURS`, `AUTH_PASSWORD_RESET_TTL_MINUTES` | `24` hours and `60` minutes. |
| `THROTTLE_AUTH_LOGIN`, `THROTTLE_AUTH_REGISTER`, `THROTTLE_AUTH_VERIFY_EMAIL`, `THROTTLE_AUTH_RESEND_VERIFICATION`, `THROTTLE_AUTH_PASSWORD_RESET`, `THROTTLE_AUTH_PASSWORD_RESET_CONFIRM`, `THROTTLE_AUTH_CHANGE_PASSWORD`, `THROTTLE_AUTH_REFRESH` | Respectively `10/min`, `10/hour`, `20/min`, `5/hour`, `5/hour`, `10/hour`, `10/hour`, and `120/min`. |
| `THROTTLE_AVATAR_UPLOAD`, `THROTTLE_PORTFOLIO_MEDIA_UPLOAD`, `THROTTLE_EMAIL_CAMPAIGN_SEND` | `10/min`, `20/min`, and `60/hour`, respectively. |
| `REDIS_URL`, `CACHE_KEY_PREFIX` | Optional shared Django cache connection string, which may carry credentials, and the prefix `cy:v1:`. Without Redis the cache and rate-limit counters are per process. |
| `CERT_PASSING_SCORE`, `LOG_LEVEL`, `SECURE_HSTS_SECONDS` | `70`, `INFO`, and `31536000` respectively. |
| `STATIC_ROOT`, `MEDIA_ROOT` | `backend/staticfiles` and `/srv/codeyaar/media` under the Oracle layout. Keep these paths aligned with Caddy. |
| `SANDBOX_RUNNER_HOST`, `SANDBOX_RUNNER_PORT`, `SANDBOX_MAX_CONCURRENCY`, `SANDBOX_WORK_ROOT`, `SANDBOX_DOCKER_IMAGE` | Separate runner service environment. Defaults are `127.0.0.1`, `8765`, `2`, `/srv/codeyaar/sandbox`, and `codeyaar-sandbox:latest`. |

### Local, legacy, and inactive settings

| Variables | Scope |
| --- | --- |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SITE_URL` | Local example values are `http://localhost:8000/api` and `http://localhost:3000`. `dev.cmd` derives them and the Django origins from the chosen ports. The Next.js production build rejects loopback values. |
| `DJANGO_SETTINGS_MODULE`, `DEBUG`, `INTERNAL_IPS`, `SILK_ENABLED`, `PGCONNECT_TIMEOUT`, `CXX` | Local Django defaults to `config.settings`; the example enables `DEBUG`. `INTERNAL_IPS` and `SILK_ENABLED` control local diagnostics. The launcher defaults the libpq timeout to `5` seconds. `CXX` is for the standalone Windows C++ probe. |
| `SESSION_COOKIE_SECURE`, `AUTH_REFRESH_COOKIE_SECURE`, `AUTH_REQUIRE_EMAIL_VERIFICATION`, `USE_X_FORWARDED_PROTO` | Read by base Django settings for local or legacy hosting. `config.production` enforces secure session and refresh cookies, requires email verification, and trusts HTTPS from the configured reverse proxy. |
| `NEXTJS_ENV` | Optional OpenNext local dev selector. Omit it for a production build and production-style preview. |
| `CLOUDFLARE_ACCESS_CLIENT_ID`, `CLOUDFLARE_ACCESS_CLIENT_SECRET` | Optional deploy-time adapter credentials if Cloudflare Access protects the remote cache-population helper. The repository does not configure that workflow. |
| `DJANGO_DEBUG` | Mentioned in historical backend audit notes. The active settings use `DEBUG`. |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Historical Django-on-Workers migration proposal. The current frontend uses its Wrangler R2 binding and the separate Django host uses filesystem media storage. |

No active Google OAuth provider, callback route, or credential variables were found. SMTP app passwords apply to mail delivery only. Existing Next.js source reads only the two public URLs and framework-managed `NODE_ENV`. The local frontend file contained only the local API setting, and no frontend credential variables appeared in the tracked env templates. Real `.env`, `.env.local`, and `.dev.vars` files are Git-ignored.

## Before production cutover

1. On the Django host, verify `manage.py check --deploy --settings=config.production` with the actual host environment. Check `/api/health/ready/` and public course data over HTTPS.
2. Verify CORS using a preflight with `Origin: https://codeyaar.tech`, `Access-Control-Request-Method: POST`, and `Access-Control-Request-Headers: content-type,x-csrftoken` against `/api/auth/login/`. The response should include `Access-Control-Allow-Origin: https://codeyaar.tech` and `Access-Control-Allow-Credentials: true`.
3. Use a staging test account to verify sign-in, reload, refresh and sign-out in a browser. The browser client keeps access tokens in memory and sends credentials to Django for the HttpOnly refresh cookie. Refresh and logout use a CSRF cookie and header. `config.production` sets secure, host-only CSRF and session cookies with `SameSite=Lax`, which fits the intended same-site HTTPS domains. A hosted API on another registrable domain can fail even with correct CORS if the browser withholds third-party cookies.
4. Verify a staged build with `npm run cf:build` and `npx wrangler deploy --dry-run` from `frontend/`. Check email delivery separately through the configured SMTP provider. Use the [deployment guide](CLOUDFLARE_DEPLOYMENT.md) for the framework versions, local preview, cutover checklist, and rollback.

Learner login issues a short-lived access JWT to browser memory and rotates a JWT in the API's HttpOnly `cy_refresh` cookie. Django's admin uses `sessionid` and DRF also registers `SessionAuthentication`. A production-settings check using a local test database verified an exact credentialed CORS response for the apex, login, CSRF enforcement, refresh rotation, logout, and the admin session. The refresh and admin session cookies were Secure, HttpOnly, `SameSite=Lax`, and host-only. The CSRF cookie was Secure, `SameSite=Lax`, host-only, and readable by JavaScript. The live EthioDeploy project returned a Secure, host-only CSRF cookie with `SameSite=None` and omitted the apex CORS headers. Live authenticated cookie attributes still need verification on the final host pair.
