# TM-04 Refresh and sign-out

Summary: Renew only a current session. Make single sign-out work even when no browser has an event stream open.

## Requirements

TM-04-R1: Refresh may extend a current session for the same identity. A refused or invalid refresh must end that session. An outage must not extend an expired token's lifetime.

TM-04-R2: Logout must clear the local session. Single sign-out must revoke the provider's linked sessions independently of browser notifications.

Context: I use single sign-out for sessions that share an identity at one provider. Without a stored group identity, the event stream follows the individual session.

Observed behavior: `getUserSession` can refresh at the configured expiry threshold. The refresh endpoint also lets the browser request a refresh and skips a second exchange for a recently updated session. A successful exchange updates the token record and restarts the cookie lifetime.

## Architecture

Asset: Refresh token, current identity, expiry and single sign-out generation

Zones: Browser, Nuxt server processes, shared storage and provider

| From    | To          | Channel                        | Authority                                            |
| ------- | ----------- | ------------------------------ | ---------------------------------------------------- |
| Browser | Nitro       | Refresh POST or session DELETE | Session cookie and request origin check              |
| Nitro   | Provider    | Refresh grant                  | Stored refresh token and configured client           |
| Browser | Nitro       | Logout navigation              | Browser session and Fetch Metadata check             |
| Browser | Provider    | Logout redirect                | App configuration and optional issuer-specific hints |
| Nitro   | Token store | Record and generation updates  | Server handling the current session                  |
| Nitro   | Browser     | Server-sent logout event       | Valid session with single sign-out enabled           |

## Threats and controls

TM-04-T1: Two requests use the same refresh token, or a late refresh continues a session after sign-out.

TM-04-T2: A browser misses a logout event or receives an event for the same subject at a different provider.

Impact: Users could lose a valid session during a provider outage or retain access after sign-out.

Likelihood: TBD. Check parallel requests, provider token rotation and the number of server processes sharing storage.

TM-04-C1: Requests for one session in a process share a refresh. After a failed exchange, the server can retry once if another process replaced the stored refresh token. Strict ID token checks compare the issuer, subject, audience set, authorized party and authentication time with the original. If the provider omits a new ID token, the record keeps the old one.

TM-04-C2: The server treats a missing or interrupted HTTP response, status 408 or 429 and 5xx responses as provider outages. A refused grant or failed token validation clears the session. An early automatic refresh can return the still valid session. Otherwise an unavailable provider yields 503 and the server keeps the record for retry. A timeout pauses refreshes for that provider in the process for 30 seconds.

TM-04-C3: Refresh checks the record and group generation before writing and keeps the generation it read. Logout changes the provider's group generation in shared storage before removing the local record and notifying listeners. The issuing provider alone gets dynamic logout hints. The browser plugin rechecks the session on a logout event.

TM-04-V1: Check `refresh-race.test.ts` for one shared exchange and the retry after another process writes. Compare `refresh-validation.test.ts` with `refresh-outage.test.ts` for rejection, early refresh and 503. Check the pause in `refresh-timeout.test.ts` and the cookie's new expiry in `sliding-expiry.test.ts`.

TM-04-V2: Check issuer-specific hints in `logout.test.ts`. Use `sso-revocation.test.ts` for a pending refresh, separate providers and shared storage across servers. Compare `sso-authorization.test.ts` with `sso-stream.test.ts` for who may connect and who gets the event.

TM-04-V3: Confirm the storage and notification behavior across the server processes in the deployment.

Residual risk: TBD

## Mappings

Code: `src/runtime/server/utils/token-refresh.ts`, `src/runtime/server/api/refresh.post.ts`, `src/runtime/server/handler/logout.get.ts`, `src/runtime/server/api/sso.ts`, `src/runtime/plugins/sso.client.ts`, `src/runtime/server/api/session.delete.ts`, `src/runtime/server/utils/session.ts`, `docs/content/5.single-sign-out.md`, `src/runtime/server/utils/request.ts`, `src/runtime/server/utils/provider.ts`, `src/runtime/server/utils/token-validation.ts`, `src/runtime/composables/oidcAuth.ts`, `src/runtime/server/handler/callback.ts`

Tests: `test/functional/refresh*.test.ts`, `test/functional/opaque-session-refresh.test.ts`, `test/functional/sso-*.test.ts`, `test/functional/logout.test.ts`, `test/functional/refresh-harness.ts`, `test/setup/fault-oidc-provider.ts`, `test/functional/handler*`, `test/functional/local-server.ts`, `test/unit/request-event.ts`, `test/fixtures/oidcApp/**`, `test/setup/**`, `test/vitest.config.ts`, `playwright.config.ts`, `test/unit/session/sso-cookie.test.ts`, `test/unit/session/sliding-expiry.test.ts`, `test/functional/session-rotation.test.ts`, `test/e2e/flows/missing-persistent-session-sso.test.ts`

## Review

Status: draft

Owner: TBD

Reviewed: TBD

Review by: TBD

Triggers: Changes to token rotation, refresh timing, outage handling, origin checks, logout hints, group identity, storage or event streams.

Standards: OpenID Connect Core 1.0 sections 12.1 to 12.3 and OWASP ASVS 5.0.0 V7.4.1.

<!-- threatmap:start -->

## Visualization

```mermaid
flowchart LR
    n0["Browser"]
    n1["Nitro"]
    n0 -->|"Refresh POST or session DELETE"| n1
    n2["Provider"]
    n1 -->|"Refresh grant"| n2
    n0 -->|"Logout navigation"| n1
    n0 -->|"Logout redirect"| n2
    n3["Token store"]
    n1 -->|"Record and generation updates"| n3
    n1 -->|"Server-sent logout event"| n0
```

<!-- threatmap:end -->
