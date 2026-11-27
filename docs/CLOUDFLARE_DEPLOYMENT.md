# Deploy Code Yaar to Cloudflare Workers

Cloudflare Workers runs the Next.js frontend. Django stays on its Python host and connects to Supabase PostgreSQL. Next.js renders public pages with data from Django, and the browser calls Django for authentication and student features.

## Workers Builds setup

In Cloudflare, open **Workers & Pages**, select the existing frontend Worker, and go to **Settings → Build**. Connect the Code Yaar Git repository and set the following values.

| Setting | Value |
| --- | --- |
| Root directory | `frontend` |
| Build command | `npm run cf:build` |
| Deploy command | `npm run cf:deploy` |
| Production branch | `main` (the repository's default branch) |
| Node.js | Add `NODE_VERSION=24.22.1` as a build variable |

Allow the default dependency install and keep development dependencies available so Workers Builds can invoke Wrangler. The npm lockfile is in `frontend/`. The build runs Next.js once and produces `.open-next/worker.js` and `.open-next/assets/`. The OpenNext deploy command copies prerendered payloads into the static assets directory before Wrangler uploads it. `npm run deploy` is the combined command for intentional deployments from a workstation. [Workers Builds configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) · [Build image and Node.js version](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/)

### Synchronize the Worker and its bindings

- Confirm the dashboard Worker's name matches `name` in `frontend/wrangler.jsonc`. The repository uses `code-yaar`.
- The final Wrangler config uses `.open-next/worker.js`, compatibility date `2026-11-27`, `nodejs_compat`, `ASSETS` at `.open-next/assets`, and `IMAGES` for `next/image`. Observability and `keep_vars` are enabled. [Wrangler configuration](../frontend/wrangler.jsonc)
- The old `v1` migration created the `DOQueueHandler` class and is recorded in Git at `a6c2c6d`. This configuration submits no Durable Object migration, including no deletion migration. If the dashboard already shows an applied `v1`, leave that namespace and its data in place. [Legacy Durable Object migrations](https://developers.cloudflare.com/durable-objects/reference/durable-object-class-migrations-legacy/)
- `IMAGES` optimizes images from public assets and the API. Images Free includes 5,000 unique external-image transformations per month. Requests for new transformations after that allowance can fail with `9422`. Keep the account on Images Free for a no-billing deployment. [OpenNext image optimization](https://opennext.js.org/cloudflare/howtos/image) · [Images pricing](https://developers.cloudflare.com/images/pricing/)
- Cloudflare manages the frontend domains and routes in the dashboard. Keep a record of the current values before configuring the new build. If `workers.dev` is disabled on the existing Worker, add `"workers_dev": false` to Wrangler to retain that setting, since Wrangler defaults to enabling it when no routes are declared. [Wrangler configuration and dashboard synchronization](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth)

### Set frontend build variables

See the [environment reference](CLOUDFLARE_ENVIRONMENT.md) for the current hostname checks and the complete Django configuration.

Under **Settings → Build → Build Variables and Secrets**, add the following public values. Next.js embeds them during `next build`, so changing them requires a fresh Worker build. Runtime variables alone cannot change them.

| Build variable | Value |
| --- | --- |
| `NODE_VERSION` | `24.22.1` |
| `NEXT_PUBLIC_SITE_URL` | `https://codeyaar.tech` |
| `NEXT_PUBLIC_API_URL` | `https://api.codeyaar.tech/api` after DNS, TLS, and Django readiness are confirmed, or the approved public HTTPS Django origin followed by `/api` |

Use an API URL without a trailing slash. Both URLs require HTTPS and a DNS hostname for production builds. Check the backend's `/api/health/ready/` and `/api/courses/` before releasing. The Worker needs Django at runtime for public SSR. The frontend requires no server-only runtime secret. Keep the Django secret key, database URL and credentials, SMTP credentials, and any provider secrets on the backend. [OpenNext environment variables](https://opennext.js.org/cloudflare/howtos/env-vars)

## Caching on Workers Free

OpenNext stores build-time page payloads in read-only Workers Static Assets. The queue and tag cache use the adapter defaults. Preview and deployment copy the payloads locally and upload them with the other assets. Course details render on request using a `no-store` Django fetch. The earlier 10-minute ISR policy was the only runtime revalidation policy. Public course changes now appear on the next request, with one Django fetch on the normal course-detail path. An unavailable API can affect the course response immediately. Build-time pages refresh with the next build. [OpenNext caching](https://opennext.js.org/cloudflare/caching)

```ts
import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
  enableCacheInterception: true,
});
```

The Worker can cache a prerendered sign-in page or an anonymous dashboard shell. Authenticated data comes from Django after the browser authenticates, and public verification and portfolio lookups keep their existing `no-store` behavior. The deployment needs no R2 bucket, Durable Object namespace, or Worker self-reference binding.

Workers Free allows a 64 MiB uncompressed Worker bundle, 20,000 static assets per version, and 25 MiB per asset. Wrangler prints the gzip size for reference. Free runtime limits also include 100,000 Worker requests per day and 10 ms of CPU per request. Local previews and bundle validation cannot establish production CPU or traffic usage. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Bundle-size limit change](https://developers.cloudflare.com/changelog/post/2026-09-04-increased-worker-size-limit/)

### Attach `codeyaar.tech`

1. Confirm `codeyaar.tech` is an active zone in the Worker's Cloudflare account and check its current DNS and Worker routes. A conflicting CNAME or existing Worker attachment must be resolved as part of the authorized cutover.
2. In **Workers & Pages → the frontend Worker → Settings → Domains & Routes**, choose **Add → Custom Domain** and enter `codeyaar.tech`. Cloudflare creates the necessary DNS records and provisions TLS. Add `www.codeyaar.tech` only if it is needed, and configure it to redirect to the canonical origin or add it to Django's browser-origin settings if it serves the application.
3. Leave `api.codeyaar.tech` directed to the separate Python host. After cutover, confirm HTTPS on both origins and smoke-test the Worker. Decide whether to keep the `workers.dev` endpoint enabled for your deployment workflow. [Cloudflare Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

## Django connectivity and authentication

On the Python host, configure `FRONTEND_URL=https://codeyaar.tech` for email and frontend redirects. Use the deployed public API origin in `BACKEND_URL` and its hostname in `ALLOWED_HOSTS` or `DJANGO_ALLOWED_HOSTS`, depending on the active Django settings module. Confirm the existing `SITE_URL` setting matches how the backend generates public links. Include `https://codeyaar.tech` in `ALLOWED_ORIGINS` (or `CORS_ALLOWED_ORIGINS` when using `config.production`) and in `CSRF_TRUSTED_ORIGINS`. Add any dedicated preview origin only to its staging backend's allowlists. Serve the API over HTTPS with credentials enabled and confirm the API returns an exact `Access-Control-Allow-Origin` plus `Access-Control-Allow-Credentials: true`.

The frontend uses the existing Django authentication flow, including its HttpOnly refresh cookie and CSRF requests. Keep `AUTH_REFRESH_COOKIE_SECURE=True`. `codeyaar.tech` and `api.codeyaar.tech` are same-site over HTTPS, so `SameSite=Lax` works. A different registrable domain, such as an `ethiodeploy.app` API, may require `SameSite=None; Secure` for every cookie used by the flow and can still be affected by browser third-party cookie blocking. Verify sign-in, reload, refresh, and sign-out on the actual frontend and backend origins. The inspected sign-in flow has no Google OAuth integration or frontend Google environment variables. [Project authentication settings](AUTHENTICATION.md) · [Django host setup](../backend/BACKEND_DEPLOYMENT.md)

To check API readiness and the production frontend's CORS preflight without signing in:

```bash
curl -fsS https://api.codeyaar.tech/api/health/ready/
curl -i -X OPTIONS https://api.codeyaar.tech/api/auth/login/ \
  -H 'Origin: https://codeyaar.tech' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type,x-csrftoken'
```

## Local production verification

Use a staging Django API with public HTTPS for a Worker preview that exercises browser authentication. Add the exact local Worker origin printed by the preview to that staging API's CORS and CSRF settings. Use a disposable test account. Use `dev.cmd` and local Django for ordinary Next.js development.

On Linux or WSL2, keep the checkout on the Linux filesystem and use Node.js 24. Install dependencies with `npm ci` in that checkout to get the Linux runtime packages. Native Windows support for OpenNext is limited. Run from the repository root in Bash and substitute your staging API hostname.

```bash
cd frontend
export NEXT_PUBLIC_API_URL=https://api-staging.example.com/api
export NEXT_PUBLIC_SITE_URL=https://codeyaar.tech
npm ci
npm run lint
npx tsc --noEmit
npm run build
npm run cf:build
test -s .open-next/worker.js && test -d .open-next/assets
npx opennextjs-cloudflare populateCache local
npx wrangler deploy --dry-run
npm run cf-typegen
npx opennextjs-cloudflare preview
```

The last command reuses the bundle that the dry run checked. For a combined build and preview, run `npm run preview` in place of those separate build and preview steps. Use the printed URL to check the landing page, static assets and optimized images, course pages, lessons, quizzes, competitions, practicals, progress, certificates, and responsive layouts. With a staging test account, also check registration, sign-in, the student dashboard, persistence across reloads, and sign-out. Verify that API calls target the chosen Django origin and inspect the browser network panel for CORS and cookies. [OpenNext local preview](https://opennext.js.org/cloudflare/howtos/dev-deploy)

## Troubleshooting and rollback

| Symptom | Checks |
| --- | --- |
| Missing entry point or assets | Confirm the root directory is `frontend` and the build command is `npm run cf:build`. Inspect the build log for the first error and verify `.open-next/worker.js` and `.open-next/assets` exist before deployment. |
| Unexpected `observability.issue_detection` | Confirm the build checked out a commit with the corrected `frontend/wrangler.jsonc` and is running the locked Wrangler version. |
| Missing dependency or cache output | Check that the dependency install ran in `frontend` using `package-lock.json`. If the build failed, resolve that failure before investigating cache notices. |
| R2 error `10042` or `DOQueueHandler` warning | Confirm Workers Builds checked out the static-assets cache configuration. In the old configuration, OpenNext tried to seed a remote R2 bucket before upload. Its call to Wrangler's temporary platform proxy also warned about an internal Durable Object even though the generated Worker exported the class. |
| Courses fail to load or browser authentication fails | Confirm the embedded API URL, DNS, TLS, API readiness, exact CORS and CSRF origins, and cookie attributes. Compare server requests in Worker logs with browser requests in DevTools. |
| Cloudflare Error 1101 | This indicates a Worker exception. Reproduce the exact route while tailing logs. Start with the earliest reported exception and check the stack, bindings, upstream fetch, and runtime compatibility. |

View runtime logs under the Worker's **Observability → Logs**, or run `npx wrangler tail --format json` from `frontend/` with Cloudflare access. Search for `$metadata.error EXISTS` in Workers Logs. Build logs are available under **Settings → Build**. [Workers errors and exceptions](https://developers.cloudflare.com/workers/observability/errors/) · [Real-time logs](https://developers.cloudflare.com/workers/observability/logs/real-time-logs/)

For a rollback, choose a known-good Worker version in **Deployments** or run `npx wrangler rollback <version-id>` from `frontend/`. Keep its bindings available and smoke-test the custom domain after rollback. A Worker rollback does not revert dashboard build settings, DNS, Django, or the database. Fix or revert the faulty source or build configuration before the next automatic deployment. [Workers rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)

## Framework version

The lockfile pins Next.js and `eslint-config-next` to `16.4.6`. Vercel lists `16.4.5` as the first Next.js 16 release with the November fixes. OpenNext `1.20.19` requires Next.js `>=16.4.5` on the 16.x line and Wrangler `^4.148.0`. The repository uses Wrangler `4.169.0`. The OpenNext update and targeted transitive updates cleared the additional findings reported by `npm audit`. [Next.js November 2026 security release](https://nextjs.org/blog/november-2026-security-release) · [Next.js 16.4.6 release](https://github.com/vercel/next.js/releases/tag/v16.4.6) · [OpenNext package metadata](https://registry.npmjs.org/@opennextjs%2fcloudflare/1.20.19)

For the static-assets configuration, `npm ci`, `npm audit`, `npx tsc --noEmit`, `npm run cf:build`, and the Wrangler dry run passed. Wrangler reported 10,809.34 KiB uncompressed and 2,012.59 KiB gzip. The largest local asset was 1,027,403 bytes. The local startup profile was about 525 ms. Preview loaded static assets, optimized an image, rendered a public course from Django with `private, no-store`, and sent signed-out dashboard and admin visitors to sign-in. Sixteen focused Django authentication tests passed. The frontend has no configured test suite, and ESLint reports 14 remaining errors and 57 warnings. Backend responses and authentication on the intended live domains still need verification.

## Production cutover checklist

As of November 28, 2026 (PKT), the apex was delegated to `ns1.dns.host` through `ns4.dns.host`. `api.codeyaar.tech` and `www.codeyaar.tech` returned NXDOMAIN from the verification environment. `codeyaar.tech` passed TLS and returned a 308 to `www`. The EthioDeploy project URL passed TLS and returned 200 for `/api/health/ready/`. Its browser preflights for the apex and `www` omitted `Access-Control-Allow-Origin` and `Access-Control-Allow-Credentials`. The intended host pair still needs a real browser authentication check.

### EthioDeploy and API DNS

- [ ] Open the existing Django project that serves `code-yaar.ethiodeploy.app`. Confirm the hosting plan includes custom domains. EthioDeploy lists them as a paid-plan feature. Check that the production start command runs the expected settings module. If using `config.production`, verify the separate, isolated runner is reachable from the Django process at the configured loopback URL and the media volume persists. The [Oracle deployment runbook](../backend/BACKEND_DEPLOYMENT.md) describes the intended API and runner layout. [EthioDeploy plans](https://ethiodeploy.com/docs/billing) · [EthioDeploy Django guide](https://ethiodeploy.com/deploy/django)
- [ ] In the project's custom-domain settings, add `api.codeyaar.tech`. At the authoritative DNS provider, add the `api` CNAME to `cname.ethiodeploy.app` and the `_ethiodeploy.api` TXT with the verification value from EthioDeploy. Use the values displayed for this project. When managing the records in Cloudflare, set the CNAME to DNS only. Wait for domain verification and TLS issuance. [EthioDeploy custom domains](https://ethiodeploy.com/docs/custom-domains)
- [ ] In EthioDeploy's environment settings, keep the existing secrets in runtime-only scope. Set `BACKEND_URL=https://api.codeyaar.tech`, `SITE_URL=https://codeyaar.tech`, and `FRONTEND_URL=https://codeyaar.tech`. Add `api.codeyaar.tech` and the EthioDeploy project hostname to the effective allowed-hosts list so the project URL and health checks continue to work. Add `https://codeyaar.tech` to the effective CORS and CSRF origin lists and keep the refresh cookie host-only with `AUTH_REFRESH_COOKIE_SAMESITE=Lax` for the two HTTPS subdomains. If `www` serves the app, add its HTTPS origin to both lists. [Environment matrix and aliases](CLOUDFLARE_ENVIRONMENT.md#django-backend-production-variables) · [EthioDeploy environment variables](https://ethiodeploy.com/docs/env-vars)
- [ ] With an approved configuration rollout, confirm the API serves TLS and passes `/api/health/ready/`. Verify that the login preflight for `https://codeyaar.tech` returns the exact allowed origin, credentials enabled, and the requested headers. Check the platform's start command for any migration step before restarting or deploying the backend.

### Cloudflare frontend

- [ ] Confirm the `codeyaar.tech` Cloudflare zone is active. For a standard Cloudflare zone setup, import and compare the existing DNS records, including mail and verification records, before changing registrar delegation to the two nameservers assigned by Cloudflare. Check that the EthioDeploy API records exist in the Cloudflare zone before the authorized switch. [Cloudflare full DNS setup](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/)
- [ ] Confirm the frontend Worker name, `ASSETS` and `IMAGES` bindings, and Images Free availability. Leave existing remote storage resources and migration history intact.
- [ ] Under **Settings → Build**, confirm branch `main`, root `frontend`, build command `npm run cf:build`, and deploy command `npm run cf:deploy`. Set `NODE_VERSION=24.22.1`, `NEXT_PUBLIC_SITE_URL=https://codeyaar.tech`, and `NEXT_PUBLIC_API_URL=https://api.codeyaar.tech/api` in **Build variables and secrets**. The Worker requires no application runtime secrets. [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)
- [ ] During the authorized cutover, attach `codeyaar.tech` under **Domains & Routes**. Resolve the existing apex redirect to `www`. If both domains are needed, configure `www` to redirect to the apex or configure both as app origins. Keep the API DNS records and other zone records in place. [Cloudflare Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- [ ] Keep the last known-good Worker version available. After an authorized deployment, check the landing and course pages, API target in browser DevTools, and login, reload, refresh, and logout with an approved test account. Verify cookie attributes without recording values and verify SMTP on the intended backend. Roll back the Worker if the release fails its smoke checks.
