# TM-02 Provider trust

Summary: Use the configured provider's endpoints and keys. Check each enabled token against its intended audience.

## Requirements

TM-02-R1: Only the host app and its chosen provider may supply the endpoints, issuer and verification keys. Client credentials and bearer tokens must go to the intended service.

TM-02-R2: Strict validation must verify each enabled JWT before the module uses its claims. The expected audience depends on the token's purpose.

Context: I check the resolved options for the provider. A preset can change the defaults and a runtime override can change the preset. An opaque access token and an ID token need separate settings.

Observed behavior: `resolveEffectiveProviderConfig` fills missing endpoints from a metadata URL or object when the authorization or token URL is missing. Explicit endpoints take precedence. An empty optional endpoint stays disabled. A metadata function supplies validation data only. Strict validation is the library default. On callback, legacy mode uses decoded audiences to decide whether to verify tokens.

## Architecture

Asset: Client credentials, provider metadata, signing keys and identity claims

Zones: App configuration, Nuxt server, optional proxy and provider services

| From     | To          | Channel                     | Authority                                    |
| -------- | ----------- | --------------------------- | -------------------------------------------- |
| Host app | Nitro       | Private runtime config      | App operator choosing a preset and overrides |
| Nitro    | Provider    | Discovery request           | Configured metadata URL                      |
| Nitro    | Provider    | Token and userinfo requests | Configured client or bearer token            |
| Nitro    | Proxy       | Optional provider transport | App's proxy configuration                    |
| Proxy    | Provider    | Forwarded request           | Configured provider destination              |
| Nitro    | Key service | Remote JWKS request         | Metadata for the selected provider           |

## Threats and controls

TM-02-T1: Incorrect metadata or a provider override directs credentials to the wrong service.

TM-02-T2: A token for another client supplies the user's identity.

Impact: Another service could receive the app's credentials or the app could recognize an identity issued for a different client.

Likelihood: TBD. Check the source of the metadata and the validation options for each token type.

TM-02-C1: When a discovery URL supplies missing endpoints, `config.ts` checks the issuer against the URL without `/.well-known/openid-configuration`. It allows one trailing slash. HTTPS discovery requires HTTPS for discovered endpoints and the supplied JWKS URL.

TM-02-C2: `createProviderFetch` uses the configured proxy for provider requests and sets a timeout per attempt, including the response body. Keep certificate checks on in production. Review key retrieval separately. `security.ts` uses `jose` to fetch and cache keys by JWKS URL.

TM-02-C3: Strict checks use the metadata issuer, asymmetric signature algorithms and an expiry. Access tokens use `audience` and ID tokens use `clientId`. ID token checks also cover the subject, issue time, authorized party and any required nonce.

TM-02-V1: Check `provider-discovery.test.ts` for issuer mismatch, HTTPS downgrade and preserved overrides. `provider-proxy.test.ts` checks a proxied refresh and cancellation. `token-request.test.ts` checks request encoding and redaction of reflected client secrets.

TM-02-V2: Compare strict and legacy audience cases in `callback-handler.test.ts`. Check that `keycloak-id-token.test.ts` rejects a bad signature, issuer, audience or nonce before creating a session. Use `test/e2e/providers/keycloak.test.ts` for sign-in and refresh against the fixture realm.

TM-02-V3: Confirm which issuer, proxy and key service the deployment trusts and why it needs any validation opt-outs.

Residual risk: TBD

## Mappings

Code: `src/runtime/providers/**`, `src/runtime/server/utils/provider*.ts`, `src/runtime/server/utils/proxyAgent.ts`, `src/runtime/server/utils/request.ts`, `src/runtime/server/utils/token-validation.ts`, `src/runtime/server/utils/config.ts`, `src/runtime/server/utils/oidc.ts`, `docs/content/1.getting-started/4.providers.md`, `docs/content/2.provider/**`, `src/runtime/server/utils/security.ts`, `src/runtime/server/utils/token-refresh.ts`, `src/runtime/server/handler/callback.ts`, `src/runtime/server/handler/login.get.ts`

Tests: `test/functional/provider-*.test.ts`, `test/functional/token-request.test.ts`, `test/functional/keycloak-id-token.test.ts`, `test/unit/utils/provider-config.test.ts`, `test/unit/utils/config.test.ts`, `test/e2e/providers/**`, `test/e2e/utils/**`, `test/e2e/flows/dex-oidc.test.ts`, `test/fixtures/keycloak/**`, `test/fixtures/dex/**`, `test/fixtures/providers.ts`, `test/setup/fault-oidc-provider.ts`, `test/functional/handler*`, `test/functional/local-server.ts`, `test/unit/request-event.ts`, `test/fixtures/oidcApp/**`, `test/setup/**`, `test/vitest.config.ts`, `playwright.config.ts`, `test/functional/callback-handler.test.ts`, `test/functional/refresh-validation.test.ts`, `test/e2e/flows/runtime-config.test.ts`

## Review

Status: draft

Owner: TBD

Reviewed: TBD

Review by: TBD

Triggers: Changes to presets, runtime overrides, discovery, proxy or TLS options, key retrieval, token validation or client authentication.

Standards: OpenID Connect Core 1.0 section 3.1.3.7 and OWASP ASVS 5.0.0 V9.1.1 and V9.1.2.

<!-- threatmap:start -->

## Visualization

```mermaid
flowchart LR
    n0["Host app"]
    n1["Nitro"]
    n0 -->|"Private runtime config"| n1
    n2["Provider"]
    n1 -->|"Discovery request"| n2
    n1 -->|"Token and userinfo requests"| n2
    n3["Proxy"]
    n1 -->|"Optional provider transport"| n3
    n3 -->|"Forwarded request"| n2
    n4["Key service"]
    n1 -->|"Remote JWKS request"| n4
```

<!-- threatmap:end -->
