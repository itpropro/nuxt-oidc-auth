# TM-05 Module registration and development tools

Summary: Match Nitro's routes to the build options and keep development login and secrets off production servers.

## Requirements

TM-05-R1: Each build must register only the handlers and middleware its options call for. A production build must never offer development login or development signing keys.

TM-05-R2: The DevTools tab may show full secrets only to an authorized developer with dev mode enabled.

Context: I check two separate options. `devMode.enabled` controls the development provider. `devtools` controls the Nuxt DevTools integration.

Observed behavior: `src/module.ts` registers the handlers during setup. With the module disabled it registers no handlers and keeps the named `oidc-auth` middleware as a no-op. With the module enabled, the global guard runs by default and the named middleware stays a no-op. With the global guard off, pages select the guard by name.

## Architecture

Asset: Authentication routes, development identities, signing keys and runtime secrets

Zones: Nuxt build, browser, Nitro server and DevTools client

| From         | To         | Channel              | Authority                                       |
| ------------ | ---------- | -------------------- | ----------------------------------------------- |
| Host app     | Nuxt build | Module options       | Developer selecting providers and build mode    |
| Nuxt build   | Nitro      | Handler registration | Module setup in the selected build              |
| Browser      | Nitro      | Auth routes          | Per-route checks below                          |
| DevTools tab | Dev server | Configuration RPC    | Nuxt DevTools token check                       |
| DevTools tab | Dev server | Secrets RPC          | Enforced authorization and both dev mode checks |

## Nitro handlers

Paths below are relative to the app base. Handler names are relative to `src/runtime/server`. With no providers, an enabled module still registers the three session routes.

| Mode                  | Method and route                                                     | Handler                | Expected authority                                                        |
| --------------------- | -------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------- |
| Enabled               | `GET /api/_auth/session`                                             | `api/session.get`      | A visitor can read their own session or get an empty object.              |
| Enabled               | `DELETE /api/_auth/session`                                          | `api/session.delete`   | The request passes the origin check and clears its own session.           |
| Enabled               | `POST /api/_auth/refresh`                                            | `api/refresh.post`     | The request passes the origin check. Renewal needs a refreshable session. |
| Per provider          | `GET /auth/<provider>/login`                                         | `handler/login.get`    | A visitor can start a login subject to the navigation check.              |
| Per provider          | `GET /auth/<provider>/callback` and `POST /auth/<provider>/callback` | `handler/callback`     | The provider response must pass the transaction checks in TM-01.          |
| Per provider          | `GET /auth/<provider>/logout`                                        | `handler/logout.get`   | The browser can end its own session subject to the navigation check.      |
| At least one provider | `GET /api/_auth/sso`                                                 | `api/sso`              | The current session must opt into single sign-out.                        |
| Dev mode              | `GET /auth/dev/login`                                                | `handler/dev`          | A visitor on the dev server can use the configured test identity.         |
| Dev mode              | `GET /auth/dev/logout`                                               | `handler/logout.get`   | The navigation check applies to local logout.                             |
| Dev mode              | `GET /auth/dev/.well-known/openid-configuration`                     | `handler/devDiscovery` | Visitors can read development metadata.                                   |
| Dev mode              | `GET /auth/dev/.well-known/jwks.json`                                | `handler/devJwks`      | Visitors can read public keys. Symmetric mode returns an empty set.       |

`/auth/login` and `/auth/logout` are redirect rules. A single provider becomes the default automatically. With several providers the app can select a default. Custom pages suppress the corresponding default provider redirects. Dev mode points both rules at the development provider.

## DevTools RPC

The tab at `/__nuxt-oidc-auth` uses the `nuxt-oidc-auth-rpc` namespace. Vite serves the packaged client or proxies the local client during development.

- `getNuxtOidcAuthConfig` calls `ensureDevAuthToken` and returns filtered provider and dev mode settings.
- `getNuxtOidcAuthSecrets` requires DevTools authorization to be active, a valid token, the dev server with dev mode configured and dev mode in the effective runtime config. The client hides the values if the call fails.

## Threats and controls

TM-05-T1: A production build includes the test login or makes development keys available.

TM-05-T2: A caller reads secrets through a DevTools request without the required authorization.

Impact: A visitor could sign in as the configured test user or obtain keys the server uses for sessions.

Likelihood: TBD. Check the build mode, runtime overrides and who can reach the dev server.

TM-05-C1: Setup requires `nuxt.options.dev` and `devMode.enabled` to register the four dev routes and key plugin. The dev login, discovery and key handlers also check `import.meta.dev` and reject production environments.

TM-05-C2: `src/devtools.ts` checks access on the server for each RPC. The public OIDC runtime config only carries the middleware redirect flag.

TM-05-V1: Compare the handlers in `src/module.ts` with the table above. Check the disabled module, zero, one and several providers, both callback methods and the dev mode routes. See `test/unit/module.test.ts` for middleware, redirects and SSO registration.

TM-05-V2: Check the RPC names in the DevTools registration and the rejected calls and redacted configuration in `test/unit/devtools/rpc-auth.test.ts`. Check the dev server and production bundle cases in `devtools-secrets.test.ts`. Run the `config-variants` project for `dev-mode-metadata.test.ts` and `runtime-config.test.ts`. Check development discovery, public keys, the test session and runtime overrides after a production build.

TM-05-V3: Confirm who has access to the dev server and which accounts and secrets the development app uses.

Residual risk: TBD

## Mappings

Code: `src/module.ts`, `src/devtools.ts`, `src/runtime/server/handler/dev*.ts`, `src/runtime/server/plugins/devModeKeys.ts`, `src/runtime/server/utils/devModeKeys.ts`, `src/runtime/utils/environment.ts`, `client/**`, `docs/content/5.dev-mode.md`, `docs/content/7.configuration.md`, `docs/content/1.getting-started/3.security.md`, `src/runtime/middleware/**`, `src/runtime/server/utils/default-secrets.ts`

Tests: `test/unit/module.test.ts`, `test/functional/dev*.test.ts`, `test/unit/devtools/rpc-auth.test.ts`, `test/e2e/flows/dev-mode-metadata.test.ts`, `test/fixtures/devModeApp/**`, `test/unit/utils/environment.test.ts`, `test/fixtures/runtimeConfigApp/**`, `test/e2e/flows/runtime-config.test.ts`, `test/functional/handler*`, `test/functional/local-server.ts`, `test/unit/request-event.ts`, `test/fixtures/oidcApp/**`, `test/setup/**`, `test/vitest.config.ts`, `playwright.config.ts`, `playground/**`, `test/e2e/flows/middleware*.test.ts`, `test/e2e/flows/named-middleware.test.ts`

## Review

Status: draft

Owner: TBD

Reviewed: TBD

Review by: TBD

Triggers: Changes to module setup, handlers, redirect rules, middleware, environment checks, development key storage, DevTools RPC or the client.

Standards: NIST SSDF 1.1 PW.9.1 and PW.9.2.

<!-- threatmap:start -->

## Visualization

```mermaid
flowchart LR
    n0["Host app"]
    n1["Nuxt build"]
    n0 -->|"Module options"| n1
    n2["Nitro"]
    n1 -->|"Handler registration"| n2
    n3["Browser"]
    n3 -->|"Auth routes"| n2
    n4["DevTools tab"]
    n5["Dev server"]
    n4 -->|"Configuration RPC"| n5
    n4 -->|"Secrets RPC"| n5
```

<!-- threatmap:end -->
