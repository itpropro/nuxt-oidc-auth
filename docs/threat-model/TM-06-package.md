# TM-06 Package and publishing

Summary: Publish the archive built from the signed release commit and check the types an app imports.

## Requirements

TM-06-R1: The package must contain the module, runtime, public declarations and DevTools client built for the same version.

TM-06-R2: Only the release workflow may publish the verified archive. The tag must identify the commit that passed the provider tests.

Context: I check the Provider E2E run and its commit before signing the tag. I check the run for the pushed tag before publishing the GitHub release. The tag records a commit ID. The test results live in Actions.

Observed behavior: `package.json` includes `dist` in the package. The root export points to `dist/module.mjs` and `dist/types.d.mts`. Consumers can import `package.json` directly. Both `runtime/server/utils/session.js` and `dist/runtime/server/utils/session.js` expose the same session helper and types. `pnpm prepack` builds the module, checks the declarations and generates the DevTools client in `dist/client`.

## Architecture

Asset: Release commit, signed tag, npm archive, public declarations and provenance

Zones: Maintainer checkout, GitHub, Actions runner, npm and consuming Nuxt app

| From        | To          | Channel                 | Authority                                       |
| ----------- | ----------- | ----------------------- | ----------------------------------------------- |
| Maintainer  | GitHub      | Signed version tag      | Release signer with push access                 |
| GitHub      | Release job | Published release event | Release publisher selecting the signed tag      |
| Release job | npm         | Archive and provenance  | GitHub OIDC identity for npm trusted publishing |
| npm         | Host app    | Package installation    | Consumer selecting a version                    |

## Threats and controls

TM-06-T1: The release uses a different revision than the provider tests or publishes a different archive than the job checked.

TM-06-T2: A change to the exports or build drops a server helper or gives consumers incorrect session types.

Impact: Apps could install untested authentication code or rely on types that disagree with the runtime.

Likelihood: TBD. Check changes to the signing policy, release job identity and build inputs.

TM-06-C1: `scripts/release.ts` prepares the version and changelog on a clean checkout at `origin/main`. Tagging also requires the local `main` branch and a matching provider test commit. It signs and verifies the tag before pushing it.

TM-06-C2: `release.yml` checks the signature with the signer list on `main`, the event ref and SHA, ancestry and package version. It checks out the tag, installs with the frozen pnpm lockfile and runs `release:validate`. Validation checks both tag refs, the `Provider-E2E-Commit` entry, changelog and npm version availability.

TM-06-C3: The publish job has read access to contents and can request an OIDC token. It checks the name, version and filename of a single archive and passes that file to `npm publish` with provenance and the `latest` tag. Packing and publishing skip lifecycle scripts.

TM-06-V1: Check `test/unit/package-exports.test.ts` for Nitro's generated import against a fixture using the real exports map. Run `pnpm prepack` to check actual declarations with `test/fixtures/publicTypes/consumer.ts`. Inspect `npm pack --dry-run --ignore-scripts --json` for the runtime, types and client.

TM-06-V2: Check `test/unit/release/provenance.test.ts` for mismatched commits, unsigned tag text, missing attestations and registry errors. For a release, match the provider run, signature verification in Actions and npm provenance to the same commit.

TM-06-V3: Confirm the current release signers and npm trusted publisher settings before changing publication.

Residual risk: TBD

## Mappings

Code: `scripts/release.ts`, `package.json`, `.github/workflows/release.yml`, `src/runtime/server/tsconfig.json`, `.github/release-allowed-signers`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.json`, `README.md`, `docs/content/1.getting-started/2.installation.md`, `src/runtime/types.ts`, `src/augments.node.d.ts`, `src/runtime/augments.app.d.ts`, `client/nuxt.config.ts`, `client/package.json`, `docs/content/99.contributing.md`

Tests: `test/unit/release/provenance.test.ts`, `test/unit/package-exports.test.ts`, `test/fixtures/publicTypes/**`

## Review

Status: draft

Owner: TBD

Reviewed: TBD

Review by: TBD

Triggers: Changes to exports, declarations, build scripts, pnpm inputs, tag verification, release signers, workflow permissions or publishing settings.

Standards: NIST SSDF 1.1 PS.2.1 and PS.3.2.

<!-- threatmap:start -->

## Visualization

```mermaid
flowchart LR
    n0["Maintainer"]
    n1["GitHub"]
    n0 -->|"Signed version tag"| n1
    n2["Release job"]
    n1 -->|"Published release event"| n2
    n3["npm"]
    n2 -->|"Archive and provenance"| n3
    n4["Host app"]
    n3 -->|"Package installation"| n4
```

<!-- threatmap:end -->
