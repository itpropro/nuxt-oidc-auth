# TM-03 Session data and exposure

Summary: Keep stored tokens on the server and make browser access an explicit choice.

## Requirements

TM-03-R1: A new login must replace the old identity. The previous cookie must never give access to the new account's tokens.

TM-03-R2: Keep refresh tokens on the server. Storing an access token for a server API must not give browser code access to it.

TM-03-R3: A fetch hook may change what the caller sees. Reading the session must not persist those changes.

Context: I treat everything the app adds to the session response as browser data. Your app owns its custom fields and decides when to clear them. Check permissions on the server for each request.

Observed behavior: The callback creates a token record if the provider returns a refresh token or the app enables `storeAccessToken`, `exposeAccessToken` or `exposeIdToken`. Otherwise the cookie holds the user session on its own.

## Architecture

Asset: Session ID, identity fields, tokens, cookie secrets and token key

Zones: Browser, Nuxt server, app hooks and Nitro storage

| From    | To          | Channel                      | Authority                                    |
| ------- | ----------- | ---------------------------- | -------------------------------------------- |
| Nitro   | Browser     | Sealed user cookie           | Successful sign-in or session update         |
| Browser | Nitro       | Session GET                  | User cookie or anonymous request             |
| Nitro   | Token store | Session ID lookup            | App's storage access and token key           |
| Nitro   | App hooks   | Copy of session              | Server plugin registered for fetch           |
| Nitro   | Browser     | Session JSON or Nuxt payload | Session checks, exposure flags and app hooks |
| Nitro   | Host app    | Server helper                | Server handler for the current session       |

The sealed cookie holds the session ID, provider, timestamps and session flags. It can also carry selected claims, the user name and app fields. A refreshable session keeps userinfo in the record. Other sessions can carry it in the cookie.

Nitro encrypts the stored token values and stored userinfo with AES-GCM. The record also carries timestamps and, when applicable, single sign-out data. The session API can return the userinfo in either case. The exposure flags select which raw access and ID tokens the browser receives.

## Threats and controls

TM-03-T1: A second login keeps identity fields or token access from a previous login.

TM-03-T2: A server integration or fetch hook puts private data into the browser response.

Impact: A user could see someone else's claims or receive a token meant for a server API.

Likelihood: TBD. Check account changes in one browser and the fields added by app hooks.

TM-03-C1: `rotateUserSession` drops authentication fields, preserves app fields, checks the sealed cookie size and installs a new session ID. It removes the previous token record. `setUserSession` merges nested objects and replaces arrays.

TM-03-C2: With expiry checks on, `getUserSession` compares the stored expiry or the cookie's `expireAt` with the current time plus `expirationThreshold`. A missing record defaults to `clear` for refreshable sessions. With single sign-out on, this rule also overrides `warn` and `silent`. `getAccessToken` checks the stored token's expiry even when the app keeps the token out of the response.

TM-03-C3: `fetchUserSession` runs fetch hooks on a copy. Use `getUserSession` when you need the original fields for an update. The session API returns an empty object for a 401.

TM-03-V1: Check an old sealed cookie in `test/functional/session-rotation.test.ts` and an oversized replacement in `test/unit/session/session-rotation.test.ts`. Check `session-replacement.test.ts` for claims, app fields and arrays. `test/functional/missing-persistent-session.test.ts` covers a missing record with expiry checks off.

TM-03-V2: Compare `server-access-token.test.ts` with `token-exposure.test.ts` for server access, response fields and cookie contents. Check `session-fetch-hooks.test.ts` for changes that last one read and `integrated-session.test.ts` for the browser view.

TM-03-V3: Confirm which fields your app returns and how all server instances share the cookie secrets, token key and storage.

Residual risk: TBD

## Mappings

Code: `src/runtime/server/utils/session*.ts`, `src/runtime/server/utils/default-secrets.ts`, `src/runtime/server/utils/encoding.ts`, `src/runtime/server/utils/string.ts`, `src/runtime/server/utils/logger.ts`, `src/runtime/server/api/session*.ts`, `src/runtime/plugins/session*.ts`, `src/runtime/plugins/provideDefaults.ts`, `src/runtime/composables/**`, `src/runtime/types.ts`, `src/runtime/augments.app.d.ts`, `src/augments.node.d.ts`, `docs/content/3.server-utils/2.session-management.md`, `docs/content/4.composable.md`, `docs/content/6.hooks.md`, `src/runtime/server/handler/callback.ts`, `src/runtime/server/utils/security.ts`, `src/runtime/server/utils/config.ts`, `src/runtime/server/api/refresh.post.ts`

Tests: `test/unit/session/**`, `test/functional/session-*.test.ts`, `test/functional/token-exposure.test.ts`, `test/functional/server-access-token.test.ts`, `test/functional/missing-persistent-session.test.ts`, `test/functional/auth-session-duration.test.ts`, `test/unit/security/encryption.test.ts`, `test/unit/security/default-secrets.test.ts`, `test/e2e/flows/integrated-session.test.ts`, `test/unit/utils/encoding.test.ts`, `test/e2e/flows/missing-persistent-session-*.test.ts`, `test/e2e/flows/get-user-session-error-behavior.test.ts`, `test/functional/handler*`, `test/functional/local-server.ts`, `test/unit/request-event.ts`, `test/fixtures/oidcApp/**`, `test/setup/**`, `test/vitest.config.ts`, `playwright.config.ts`, `test/functional/callback-session-preservation.test.ts`

## Review

Status: draft

Owner: TBD

Reviewed: TBD

Review by: TBD

Triggers: Changes to cookie settings, secrets, session rotation, storage, expiry, hook inputs, token exposure or the composable.

Standards: OWASP ASVS 5.0.0 V7.2.1 and V7.2.4.

<!-- threatmap:start -->

## Visualization

```mermaid
flowchart LR
    n0["Nitro"]
    n1["Browser"]
    n0 -->|"Sealed user cookie"| n1
    n1 -->|"Session GET"| n0
    n2["Token store"]
    n0 -->|"Session ID lookup"| n2
    n3["App hooks"]
    n0 -->|"Copy of session"| n3
    n0 -->|"Session JSON or Nuxt payload"| n1
    n4["Host app"]
    n0 -->|"Server helper"| n4
```

<!-- threatmap:end -->
