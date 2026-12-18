# TM-07 CI and dependency policy

Summary: Check which revisions run with service access and which artifacts can reach npm or the docs site.

## Requirements

TM-07-R1: Forks must be able to run the ordinary checks without provider or deployment credentials. Each job must use only the services it needs.

TM-07-R2: The site deployment must use the static files tested for the selected revision. A preview must not publish to production.

TM-07-R3: Dependency updates must preserve the workspace install policy and keep changes to workflow actions reviewable.

Context: I check the event, source commit, job conditions and service access together. A skipped provider job tells me nothing about how a provider handled the change.

Observed behavior: `ci.yml` runs on pull requests and pushes to `main` with read access to repository contents. It runs lint, type checks, unit and functional tests, offline Playwright flows and a separate Keycloak job with a local realm. The provider and docs workflows have their own path and event filters.

## Architecture

Asset: CI credentials, test accounts, workspace inputs, reports, static site and package

Zones: Contributor branches, GitHub Actions, package registry, secret store, providers and Azure Static Web Apps

| From            | To               | Channel                          | Authority                                 |
| --------------- | ---------------- | -------------------------------- | ----------------------------------------- |
| Dependency bots | GitHub           | Update PRs                       | Renovate and Dependabot configuration     |
| GitHub          | CI               | PR or main revision              | Read-only checkout for tests              |
| GitHub          | Threatmap review | Proposed files and target policy | Read-only access to repository contents   |
| npm             | CI               | Frozen pnpm install              | Workspace policy and lockfile             |
| GitHub          | Provider job     | Selected PR, tag or manual run   | Provider job conditions                   |
| Provider job    | Secret store     | SecretSpec provider profile      | Service account for configured tests      |
| Provider job    | Provider         | Playwright sign-in               | Test account for the selected provider    |
| GitHub          | Docs build       | Selected source revision         | Docs workflow conditions                  |
| Docs build      | Secret store     | SecretSpec build scope           | Eligible docs builds                      |
| Docs build      | GitHub           | Static files named by source SHA | Eligible build after smoke tests          |
| GitHub          | Docs deployment  | Download by source SHA           | Eligible preview or production job        |
| Docs deployment | Secret store     | SecretSpec deployment scope      | Docs deployment job                       |
| Docs deployment | Azure            | Static artifact                  | Deployment token and selected environment |
| GitHub          | Release job      | Published release                | Signed tag checks in TM-06                |

### Workflow triggers and service access

- `threatmap.yml` checks the model daily, on PRs to `main` and on pushes to `main`. On PRs, Threatmap compares changes against the target branch’s model. The job installs no project dependencies.
- `e2e-providers.yml` runs on matching PRs from this repository except Renovate, on `v*` tags and on manual dispatch. It uses SecretSpec for configured providers. Failed browser jobs can upload Playwright reports.
- The Docs workflow checks matching PRs to `main` and matching pushes to `main`. It also supports manual runs. The build checks the docs, generates static pages and social images and runs smoke tests. Fork, Dependabot and Renovate PRs skip the service configuration and artifact upload.
- Eligible same-repository PRs get previews. Closing the PR closes the preview. Manual preview actions use `main`. Production requires `main`, the production deployment flag and either a matching push or an explicit production dispatch. The job uses the `production` environment.
- Publishing the GitHub release starts `release.yml`. TM-06 covers the checks before npm publication.

## Threats and controls

TM-07-T1: A change to a workflow or dependency gives a test job unintended service access.

TM-07-T2: A deployment picks up a different revision than the one the docs tests checked.

Impact: Test accounts or deployment credentials could reach unintended code. Users could read installation or configuration instructions that never passed the docs checks.

Likelihood: TBD. Confirm the jobs selected for the event, the source of the branch and the service grants in use.

TM-07-C1: Workflow conditions select the jobs and steps that can use 1Password through SecretSpec. Docs builds and deployments use separate scopes. Deployment downloads `docs-<source SHA>` and tells Azure to skip the build.

TM-07-C2: CI installs with `--frozen-lockfile`. The workspace includes the playground, client and docs. `pnpm-workspace.yaml` sets `trustPolicy` to `no-downgrade`, lists allowed dependency builds and records overrides and release age exceptions.

TM-07-C3: Renovate groups minor and patch npm updates separately from workflow pins. It requires dashboard approval for npm majors and sets a seven-day minimum age with exceptions. Dependabot groups security updates for npm and GitHub Actions.

TM-07-C4: The Threatmap job verifies the CLI checksum before execution. I keep independent review of the workflow, owner list and model separate from the job result. A PR can change its own workflow.

TM-07-V1: Compare the Actions jobs on a fork, a dependency update and a same-repository PR. Check the provider rows that ran and the skipped steps. Inspect grouped version changes against the lockfile and compare workflow pins to the intended action revisions.

TM-07-V2: Run `pnpm --dir docs verify`. Check direct visits, social previews and navigation in `docs/test/docs.smoke.spec.ts`. Compare the source SHA and artifact name in the build summary with the preview or production run. Confirm the deployment used that artifact.

TM-07-V3: Compare the Threatmap summary with the changed files, including test-only edits. Check which revision supplied the target model and which supplied the proposed changes. Record any missing baseline separately from a run that found no changes.

TM-07-V4: Confirm repository and environment permissions, service account scope and artifact access before changing a trigger.

Residual risk: TBD

## Mappings

Code: `.github/**`, `renovate.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `secretspec.toml`, `eslint.config.js`, `oxfmt.config.ts`, `oxlint.config.ts`, `docs/nuxt.config.ts`, `docs/content.config.ts`, `docs/staticwebapp.config.json`, `docs/package.json`, `docs/.npmrc`, `docs/app/**`, `docs/tsconfig.json`, `docs/eslint.config.mjs`, `docs/content/99.contributing.md`, `docs/content/1.getting-started/1.index.md`, `package.json`, `client/package.json`, `playground/package.json`

Tests: `test/setup/**`, `test/vitest.config.ts`, `playwright.config.ts`, `docs/test/**`, `docs/playwright.config.ts`, `test/e2e/providers/**`, `test/fixtures/providers.ts`, `test/fixtures/keycloak/**`, `test/fixtures/dex/**`

## Review

Status: draft

Owner: TBD

Reviewed: TBD

Review by: TBD

Triggers: Changes to workflow events, permissions, service access, reports, docs deployment, review policy, lockfile, actions or update rules.

Standards: NIST SSDF 1.1 PO.5.1 and PW.4.4.

<!-- threatmap:start -->

## Visualization

```mermaid
flowchart LR
    n0["Dependency bots"]
    n1["GitHub"]
    n0 -->|"Update PRs"| n1
    n2["CI"]
    n1 -->|"PR or main revision"| n2
    n3["Threatmap review"]
    n1 -->|"Proposed files and target policy"| n3
    n4["npm"]
    n4 -->|"Frozen pnpm install"| n2
    n5["Provider job"]
    n1 -->|"Selected PR, tag or manual run"| n5
    n6["Secret store"]
    n5 -->|"SecretSpec provider profile"| n6
    n7["Provider"]
    n5 -->|"Playwright sign-in"| n7
    n8["Docs build"]
    n1 -->|"Selected source revision"| n8
    n8 -->|"SecretSpec build scope"| n6
    n8 -->|"Static files named by source SHA"| n1
    n9["Docs deployment"]
    n1 -->|"Download by source SHA"| n9
    n9 -->|"SecretSpec deployment scope"| n6
    n10["Azure"]
    n9 -->|"Static artifact"| n10
    n11["Release job"]
    n1 -->|"Published release"| n11
```

<!-- threatmap:end -->
