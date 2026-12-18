# Nuxt OIDC Auth threat model

## Scope

I use these decisions when I change how the module signs users in, keeps them signed in or signs them out. They also cover what I ship on npm and which jobs can test and deploy the docs.

The module authenticates the user. Your Nuxt app decides what that user can do. Check permissions in your server handlers even if you use the route middleware. You also choose the providers, register the callback URLs and manage the deployment secrets and Nitro storage.

## Assets

- A login in progress has a provider callback URI, state, a PKCE verifier and, for some flows, a nonce. The authorization code belongs to that login.
- The user session links a browser to an identity. It can include claims, userinfo and fields your app adds. The server can hold access, ID and refresh tokens for the session.
- The auth session and user session each have a separate cookie secret. Nitro uses the token key to encrypt stored tokens. The provider client secret authenticates the app. Development signing keys belong to the dev server.
- The release tag, package contents, public types and generated docs determine what consumers install and read. CI needs separate access to test accounts, docs deployment and npm publishing.

## Architecture

Nuxt registers the handlers at setup. A browser starts a login through a provider route or a default redirect. Nitro resolves the provider configuration, redirects the browser and handles the callback. Nitro exchanges the code with the provider and replaces the user session after a successful login.

The browser carries a sealed cookie. Nitro uses the session ID to look up a token record when the provider settings call for one. Server rendering and the browser both use the session API. A field in the API response can reach the browser on the first render.

The package includes the DevTools client. During development the tab calls the Nuxt dev server over RPC. The production build leaves out the development routes.

## How I check a change

Start with the [decision index](#threat-model-index). Each page separates the requirements from what the code does today. The flow tables show who can start a request or supply data. Look up the tests under Mappings.

I run `pnpm test` for unit and functional tests and `pnpm exec playwright test --project=offline` for the offline browser flows. Use `--project=config-variants` for dev mode, custom base URLs and runtime overrides. Record which tests ran against the commit and which ones you skipped.

When you change a flow or its tests, update the affected claims and mappings or explain in the PR why they still hold. Run `threatmap model --repo . --sync` after edits and commit the diagrams and index. Check `threatmap model --repo . --json` for gaps.

The daily Threatmap report lists open decisions and deadlines. Model gaps are advisory while the decisions are in draft. On pull requests it uses the target branch’s model to identify affected decisions. A new required finding fails the job. A change to a mapped file can still need review when the job passes.

I keep a decision in draft until someone else has checked it. Confirm the owner, impact, likelihood, remaining risk and dates before marking it reviewed. I cite standards to identify the relevant requirements. Report suspected security issues to me privately first. Keep diagnostic details out of public issues and PRs.

<!-- threatmap:start -->

## Visualization

```mermaid
flowchart LR
    n0["Browser"]
    n1["Nitro"]
    n0 --> n1
    n1 --> n0
    n2["Provider"]
    n0 --> n2
    n1 --> n2
    n3["Host app"]
    n3 --> n1
    n4["Proxy"]
    n1 --> n4
    n4 --> n2
    n5["Key service"]
    n1 --> n5
    n6["Token store"]
    n1 --> n6
    n7["App hooks"]
    n1 --> n7
    n1 --> n3
    n8["Nuxt build"]
    n3 --> n8
    n8 --> n1
    n9["DevTools tab"]
    n10["Dev server"]
    n9 --> n10
    n11["Maintainer"]
    n12["GitHub"]
    n11 --> n12
    n13["Release job"]
    n12 --> n13
    n14["npm"]
    n13 --> n14
    n14 --> n3
    n15["Dependency bots"]
    n15 --> n12
    n16["CI"]
    n12 --> n16
    n17["Threatmap review"]
    n12 --> n17
    n14 --> n16
    n18["Provider job"]
    n12 --> n18
    n19["Secret store"]
    n18 --> n19
    n18 --> n2
    n20["Docs build"]
    n12 --> n20
    n20 --> n19
    n20 --> n12
    n21["Docs deployment"]
    n12 --> n21
    n21 --> n19
    n22["Azure"]
    n21 --> n22
```

## Threat model index

- [TM-01 Sign-in and callback](TM-01-login.md) · [Diagram](TM-01-login.md#visualization) — Tie the callback to the browser's login and return the user to a local page.
- [TM-02 Provider trust](TM-02-providers.md) · [Diagram](TM-02-providers.md#visualization) — Use the configured provider's endpoints and keys. Check each enabled token against its intended audience.
- [TM-03 Session data and exposure](TM-03-session.md) · [Diagram](TM-03-session.md#visualization) — Keep stored tokens on the server and make browser access an explicit choice.
- [TM-04 Refresh and sign-out](TM-04-refresh.md) · [Diagram](TM-04-refresh.md#visualization) — Renew only a current session. Make single sign-out work even when no browser has an event stream open.
- [TM-05 Module registration and development tools](TM-05-registration.md) · [Diagram](TM-05-registration.md#visualization) — Match Nitro's routes to the build options and keep development login and secrets off production servers.
- [TM-06 Package and publishing](TM-06-package.md) · [Diagram](TM-06-package.md#visualization) — Publish the archive built from the signed release commit and check the types an app imports.
- [TM-07 CI and dependency policy](TM-07-ci.md) · [Diagram](TM-07-ci.md#visualization) — Check which revisions run with service access and which artifacts can reach npm or the docs site.

<!-- threatmap:end -->
