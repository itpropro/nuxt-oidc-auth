# TM-01 Sign-in and callback

Summary: Tie the callback to the browser's login and return the user to a local page.

## Requirements

TM-01-R1: Only the browser's pending login with the selected provider may replace its user session. A failed callback must leave an established session alone.

TM-01-R2: The app decides which callback URIs the provider can use. The page the user returns to after login must stay inside the app.

Context: I use `redirectUri` for the provider callback and `callbackRedirectUrl` for the page to open afterwards. Middleware can pass the original page, including its query string.

Observed behavior: The route selects a configured provider. `login.get.ts` starts a fresh auth session, separate from the user session. `callback.ts` reads the query on GET and the form on POST. It exchanges the code at the provider's token endpoint before rotating the user session.

## Architecture

Asset: Authorization code, state, nonce, PKCE verifier and return path

Zones: Browser, Nuxt server and identity provider

| From    | To       | Channel                           | Authority                                                          |
| ------- | -------- | --------------------------------- | ------------------------------------------------------------------ |
| Browser | Nitro    | Login navigation                  | Visitor choosing a configured provider                             |
| Nitro   | Browser  | Redirect and sealed auth cookie   | App's provider configuration                                       |
| Browser | Provider | Authorization request             | Registered client and callback URI                                 |
| Browser | Nitro    | Callback query or form            | Pending auth cookie and provider response                          |
| Nitro   | Provider | Token request                     | Client authentication as configured and PKCE verifier when enabled |
| Nitro   | Browser  | Session cookie and local redirect | Successful code exchange and configured token checks               |

## Threats and controls

TM-01-T1: A callback completes the wrong login or discards the user's current session.

TM-01-T2: A client parameter changes the provider request or sends the user to another site after login.

Impact: The browser could show another account's data or leave the app after the user signs in.

Likelihood: TBD. Check which presets the app uses and which transaction checks it enables.

TM-01-C1: Login saves fresh state and a verifier in the sealed auth cookie. Its default lifetime is five minutes. With state enabled, the callback requires an exact match. With PKCE enabled, login sends an S256 challenge and the callback requires the stored verifier. Login uses a nonce and `form_post` if `nonce` is on or the response type includes a token. The callback compares the nonce on a supplied hybrid ID token. Strict ID token validation checks the expected nonce when required.

TM-01-C2: Login and callback check Fetch Metadata before changing the transaction. `oidcErrorHandler` discards the auth cookie. It leaves the user cookie and token record alone.

TM-01-C3: Login filters reserved client parameters. It accepts a `redirectUri` override only under `allowedCallbackRedirectUrls` and saves it for the exchange. `resolveCallbackRedirectUrl` gives an explicit app setting priority over the stored local path. Invalid explicit destinations fall back to the app root.

TM-01-V1: Check `login.test.ts` for reserved parameters and `callback-handler.test.ts` for the matching Keycloak exchange. Missing verifiers and state mismatches must stop before a token request. Check verifier lengths and challenge encoding in `pkce.test.ts` and nonce rejection in `keycloak-id-token.test.ts`.

TM-01-V2: In `callback-session-preservation.test.ts`, check the established session after a stale callback, mismatched nonce and failed exchange. In `redirect.test.ts`, check local paths, explicit settings and a custom base. `middleware-callback-redirect.test.ts` checks the original target.

TM-01-V3: Compare the global and provider lifetimes in `auth-session-duration.test.ts` for login and callback. Check the cookie name, Secure and SameSite attributes in `auth-session-cookie.test.ts`.

TM-01-V4: Confirm the callback registration and transaction options for each provider before accepting a change.

Residual risk: TBD

## Mappings

Code: `src/runtime/server/handler/login.get.ts`, `src/runtime/server/handler/callback.ts`, `src/runtime/server/utils/redirect.ts`, `src/runtime/server/utils/oidc.ts`, `src/runtime/server/utils/security.ts`, `src/runtime/middleware/**`, `src/module.ts`, `docs/content/3.server-utils/1.middleware.md`, `docs/content/3.server-utils/3.oidc-handlers.md`, `src/runtime/server/utils/request.ts`, `src/runtime/server/utils/token-validation.ts`, `src/runtime/composables/oidcAuth.ts`, `src/runtime/providers/**`

Tests: `test/functional/login.test.ts`, `test/functional/callback*.test.ts`, `test/unit/utils/redirect.test.ts`, `test/unit/security/pkce.test.ts`, `test/e2e/flows/middleware*.test.ts`, `test/e2e/flows/base-url*.test.ts`, `test/e2e/flows/named-middleware.test.ts`, `test/unit/oidc-auth.test.ts`, `test/functional/handler*`, `test/functional/local-server.ts`, `test/unit/request-event.ts`, `test/fixtures/oidcApp/**`, `test/setup/**`, `test/vitest.config.ts`, `playwright.config.ts`, `test/functional/keycloak-id-token.test.ts`, `test/functional/auth-session-duration.test.ts`, `test/unit/session/auth-session-cookie.test.ts`

## Review

Status: draft

Owner: TBD

Reviewed: TBD

Review by: TBD

Triggers: Changes to provider selection, login parameters, auth cookie lifetime, callback methods, middleware or redirect handling.

Standards: OpenID Connect Core 1.0 sections 3.1.2.7 and 3.1.3.7, RFC 7636 sections 4.1 to 4.6.

<!-- threatmap:start -->

## Visualization

```mermaid
flowchart LR
    n0["Browser"]
    n1["Nitro"]
    n0 -->|"Login navigation"| n1
    n1 -->|"Redirect and sealed auth cookie"| n0
    n2["Provider"]
    n0 -->|"Authorization request"| n2
    n0 -->|"Callback query or form"| n1
    n1 -->|"Token request"| n2
    n1 -->|"Session cookie and local redirect"| n0
```

<!-- threatmap:end -->
