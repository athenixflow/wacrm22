# RelayOS — Sentry Setup (environment variables)

The code is integrated and does nothing until a DSN is set. **Nothing is hard-coded.** Every value below is configured outside the repository.

## 1. Create in Sentry (owner)

1. One organisation and **one project**, platform "Next.js". The same project serves the web app (server, edge, browser) and, later, the background worker. Environments keep development, staging and production apart.
2. Copy the project's **DSN** (Settings → Client Keys). A DSN is not a secret: it can only *send* events and ships to browsers by design.
3. Optional, for readable stack traces: an **organisation auth token** with source-map upload scope (Settings → Auth Tokens). This *is* a secret.
4. Recommended settings: choose the data region (EU or US) your privacy obligations require; turn on Settings → Security & Privacy → "Data Scrubber" and "Use Default Scrubbers" as a second layer behind the app's own scrubbing; create alert rules per environment.

## 2. Variables

| Variable | Required? | Secret? | When it is read | Value |
|---|---|---|---|---|
| `SENTRY_DSN` | Yes, to enable server/edge reporting | No | **Runtime** (server) | DSN |
| `NEXT_PUBLIC_SENTRY_DSN` | Yes, to enable browser reporting | No (public) | **Build time** (inlined into the browser bundle) | same DSN |
| `SENTRY_ENVIRONMENT` | Recommended | No | Runtime | `development`, `staging` or `production` |
| `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | Recommended | No | Build time | same value as above |
| `SENTRY_TRACES_SAMPLE_RATE` | Optional (default `0`, errors only) | No | Runtime | e.g. `0.1` |
| `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` | Optional (default `0`) | No | Build time | e.g. `0.1` |
| `SENTRY_RELEASE` | Optional | No | Runtime | e.g. the deployed git SHA |
| `SENTRY_ORG` | Optional (source maps) | No | **Build time only** | organisation slug |
| `SENTRY_PROJECT` | Optional (source maps) | No | Build time only | project slug |
| `SENTRY_AUTH_TOKEN` | Optional (source maps) | **Yes** | Build time only | auth token. Source maps upload only when all three are set, and are then deleted from the build output |

The environment value defaults to `production` for production builds and `development` otherwise, so **staging must be set explicitly**.

## 3. Where to configure them

| Where | What to set |
|---|---|
| **Production host** (Hostinger / Vercel / Railway environment settings) | All runtime variables with `SENTRY_ENVIRONMENT=production`. The `NEXT_PUBLIC_*` values must also be present **when the build runs**: most hosts build with the same environment variables; confirm yours does. Put `SENTRY_AUTH_TOKEN` in the host's *build* environment only, if the host separates them |
| **Staging host** | Same variables with `staging` (see `SUPABASE_ENVIRONMENTS.md` §2D) |
| **Docker / Compose** | Runtime values in `.env.local` (read via `env_file`). The three `NEXT_PUBLIC_SENTRY_*` values are passed as **build args** (`Dockerfile`, `docker-compose.yml`), so rebuild after changing them. Don't pass `SENTRY_AUTH_TOKEN` as a build arg (it would be stored in image layers); upload source maps from a CI build instead |
| **Local development** | `.env.local` (git-ignored) with `development`, or leave the DSN unset to keep Sentry off |
| **Background worker** (Phase 1B) | Same runtime variables; the worker calls `initWorkerSentry()` (`src/lib/observability/sentry-worker.ts`) |
| **GitHub Actions** | Nothing today: CI builds don't deploy. If a deploy pipeline is added, store `SENTRY_AUTH_TOKEN` as an *environment* secret, not in the workflow file |

The production server logs a startup warning if `SENTRY_DSN` is missing, if only one of the two DSNs is set, or if an environment name is not one of the three values (`src/lib/env.ts`).

## 4. What is sent and what is not

Errors from the server, edge and browser, the global error page, and errors the app catches and logs (`log.error(..., { error })`). Not sent:
- user email or IP address (users are reduced to an opaque id);
- cookies, request or response bodies, query strings, most headers;
- local variables;
- database query data, queue arguments, AI/MCP payloads;
- Session Replay.

URLs become route templates (`/join/:token`). Free-text messages have emails, phone numbers and tokens masked. Details: `src/lib/observability/sentry-options.ts`. Verified end to end in phase 0.5.

## 5. Check it works (after you set the DSN on staging)

Trigger a known error, for example a signed test webhook with a malformed body (see the PR's test notes). Within a minute an event should appear with `environment: staging`, tags `runtime` and `log_event`, and no personal data.
