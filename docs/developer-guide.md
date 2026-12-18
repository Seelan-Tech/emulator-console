# Developer guide

How the code is organised, how to test it, and how to add to it. [`CONTRIBUTING.md`](../CONTRIBUTING.md) covers the process (branches, commits, reviews).

## Setup

```sh
nvm use                       # Node 24, from .nvmrc
npm ci
cp .env.example .env          # set APP_SECRET
npm run dev                   # creates ./data/emulator-console.db and applies db/migrations
```

`npm run verify` runs what CI runs: lint, format check, type check, unit and component tests and the production build.

## Architecture

```text
Browser (React) ──► Next.js app ──► SQLite file
   TanStack Query     pages: server components      targets, fixtures,
   native screens     API:   route handlers /api/*  fixture_runs, audit_log
                          └─► AWS SDK v3 ──► emulator
```

- **One transport.** Every call to the emulator goes through `POST /api/targets/:tid/:svc/:op` (`src/app/api/targets/[tid]/[svc]/[op]/route.ts`), which calls `lib/execute.ts`: a per-target limit of four calls in flight, and an audit row. The browser never sees credentials.
- **`lib/aws.ts`** is the service registry and the typed boundary around the SDK. To add a service: add its `@aws-sdk/client-*` dependency, a loader and a registry entry.
- **`lib/targets.ts`** turns a target row into a connection: static encrypted keys, or the emulator's credential files (re-read when they change).
- **Generated forms.** `lib/schema.ts` decodes the Smithy schemas the SDK ships into a small field tree; `features/runner/schema-form.tsx` renders it.
- **Client hooks.** `lib/aws-client.ts` (`useOp`, `useMutateOp`, `useRunOp`) cache reads, invalidate by service after writes, and record state-changing calls for fixtures.
- **Fixtures.** `lib/fixtures.ts` is the replay engine (retries, delays), `lib/fixture-runs.ts` runs it against a target and stores the result, `lib/restart*.ts` detect restarts.
- **Bytes.** Byte arrays in an operation's output are text when they are small and valid UTF-8, and a size (`<12 bytes>`) otherwise; a caller that needs the bytes (the Kinesis records) adds `?bytes=base64` (`callOp`'s last argument), and gets `{"$base64": …}` for each.
- **Configuration.** `lib/env.ts` is the only place environment variables are read. `ENV_DOCS` in it generates `.env.example` and [the configuration reference](configuration.md) (`npm run env:example`); a test fails if they drift.

Rules that matter:

- There is no login, so the protection is the `Host` allowlist (`src/middleware.ts`, `lib/host.ts`) and the `Origin` check in `lib/http.ts`: keep both on every route and never weaken them.
- Load targets and fixtures through `getTarget` and `getFixture`, which answer `404` for unknown or malformed ids.
- React list keys in the palette must include the group, because an item can appear as both Recent and Go to.

## Where the features live

Each service screen is a folder under `src/features`, with its routes under `src/app/t/[tid]` and its guide in `docs/services`.

| Folder | Screens | Guide |
| --- | --- | --- |
| `s3`, `dynamodb`, `sqs`, `sns`, `lambda`, `secrets` | The service screens | [`docs/services`](services/s3.md) |
| `eventbridge` | Buses, rules and their targets, with the delivery check | [EventBridge](services/eventbridge.md) |
| `ssm` | SSM Parameter Store: the path tree, parameters, versions and labels, tags | [Parameter Store](services/parameter-store.md) |
| `iam` | IAM: roles, users, groups, policies and their versions, access keys, simulation, the delete cascade | [IAM](services/iam.md) |
| `kms` | KMS: keys, aliases, key policies, rotation, grants, encrypt/decrypt, sign/verify and MACs, scheduled deletion | [KMS](services/kms.md) |
| `logs` | CloudWatch Logs: groups, events with filter patterns, streams, sending events, retention and tags | [CloudWatch Logs](services/cloudwatch-logs.md) |
| `kinesis` | Streams, records, shards, consumers and settings | [Kinesis](services/kinesis.md) |
| `sfn` | State machines, executions, the diagram, and `sfn/designer` (the canvas, Code and Config views, Test and Run) | [Step Functions](services/step-functions.md) |
| `flow` | Message flow: `graph.ts` is pure (nodes, edges, columns), `load.ts` reads the target, `trace.ts` is the pure logic for tracing a message through it (the path, the call that sends it, the verdict for each place), `trace-run.ts` sends it and watches (the calls, the clock and the stop signal are passed in, so it is tested with a fake emulator), `trace-panel.tsx` is the panel | [Message flow](message-flow.md) |
| `palette` | The command palette's items | [Command palette](command-palette.md) |
| `runner` | The generated operation forms | [Everything else](services/other-services.md) |

Fixtures are in `src/lib` (`fixtures.ts`, `fixture-*.ts`) and `src/components` (the recorder and the editor); the guide is [Fixtures and replay](fixtures.md). Example fixtures are in `examples/fixtures`, and a test (`src/lib/fixture-examples.test.ts`) keeps them valid.

## Database

SQLite (the built-in `node:sqlite`), one file in `DATA_DIR`. `lib/db.ts` opens it on first use, applies the numbered files in `db/migrations` that `PRAGMA user_version` has not seen yet, and exposes `query`, `one` and `firstRow` with `$1`-style placeholders. Booleans are stored as 0/1 and the JSON columns (`steps`, `results`) as text; `db.ts` converts them back. Timestamps are ISO 8601 strings (`NOW` in SQL).

| Table | Purpose |
| --- | --- |
| `targets` | emulator endpoints: `static` (key plus encrypted secret, optional CA) or `files`; `tls_servername`; the baseline fixture, `auto_replay`, `instance_fingerprint`, `restarted_at` and `restart_acknowledged_at` |
| `fixtures` | replayable recipes: `steps` (JSON, stored as text) |
| `fixture_runs` | per-step results (`ok`, `ms`, `attempts`, `error`; outputs are not stored) and the `trigger`, `manual` or `restart` |
| `audit_log` | what was called: service, operation, `mutating`, outcome, duration, error. Inputs are never stored |

## Code style

ESLint (type-checked, no `any`, no `console`), Prettier (width 120) and import sorting are enforced by a pre-commit hook and by CI. Server logging goes through `lib/log.ts`.

## Tests

| Command | Scope |
| --- | --- |
| `npm test` | Unit tests (`src/**/*.test.ts`) and component tests (`src/**/*.test.tsx`, jsdom, Testing Library). Fast, no Docker |
| `npm run test:int` | Integration tests (`tests/integration`) against a temporary SQLite file (no Docker) |
| `npm run test:cov` | All of the above with coverage thresholds |
| `npm run e2e`, `e2e:restart` | Playwright against a throwaway Docker stack (`scripts/e2e-stack.sh`), and the same with an emulator restart |
| `npm run e2e:live` | Playwright against whatever is running on `E2E_BASE_URL` |

Unit tests use Vitest. Integration tests call the route handlers directly, against a temporary SQLite database (`tests/setup/integration.ts`); helpers are in `tests/support/`. The e2e stacks use their own compose project, ports (31xx, 93xx), image tags (`:e2e`, set through `EMU_IMAGE` and `CONSOLE_IMAGE`), database and emulator state under `.e2e/`, so your own emulator is never touched. After the local suite, a teardown removes and **fails on** any `e2e-*`, `pal-*` or `secret-*` resource a test left behind (buckets, tables, queues, functions, topics, secrets and Kinesis streams; a stream that is already `deleting` is not a leak); accessibility checks (axe) run in `e2e/a11y.spec.ts` and in the specs of the designer and the flow, through `axe(page)` in `e2e/fixtures.ts`, which waits until no toast is on screen (a toast that is fading has a colour of neither its own nor the page's, and failed the contrast check now and then).

## Adding a service screen

1. Make sure the service is in `lib/aws.ts` and `features/services.ts`.
2. Create `src/features/<service>/` with the screens, using the `lib/aws-client.ts` hooks so reads are cached and writes are recorded.
3. Add routes under `src/app/t/[tid]/<service>/` and set `native` on the service's entry in `features/services.ts` so the sidebar links to the screen.
4. Put pure logic in its own file with unit tests; add an e2e spec that cleans up after itself, using a unique name prefix (`uniq("e2e-…")`), and add the resource to the leak cleanup in `e2e/global-teardown.ts` and the screen to `e2e/a11y.spec.ts`.
5. Add it to the palette in `features/palette/items.ts` and `components/command-palette.tsx` if it has resources worth searching.
6. Write its guide in `docs/services`, link it from `docs/index.md`, `docs/concepts.md`, `docs/services/other-services.md` and `README.md`, add its screens to `e2e/docs/guide.shots.ts`, and add a changelog entry.

## Documentation and screenshots

The guide is the Markdown in `docs/`. Screenshots in `docs/images` are generated, not hand-made:

```sh
npm run docs:screenshots
```

This starts a throwaway stack, seeds example resources and photographs the main screens in light and dark. Re-run it after a UI change and commit the images. CI lints the Markdown and checks every link (`.github/workflows/docs.yml`).

Docs are versioned by git tag: every release tag contains the guide as it was, and the Help button opens `docs/` at the running version (`lib/docs-url.ts`, version from `package.json` at build time; `DOCS_URL` overrides it). When a change alters behaviour a user may rely on, say "since x.y.z" in the page.

## Releasing

Every release goes out as a **release candidate** first. A candidate is tagged `vX.Y.Z-rc.N` (`N` starts at 1), the final release `vX.Y.Z`. The release workflow accepts only these two forms, and only when the tag matches the version in `package.json`.

### The candidate

1. Make sure `main` is green.
2. On a release branch, set the version in `package.json` and the lockfile (`npm version X.Y.Z-rc.N --no-git-tag-version`), and regenerate the dependency notices with `npm ci && npm run notices`, committing them if they changed. Leave the `CHANGELOG.md` entries under "Unreleased".
3. Merge the pull request, then tag the merge commit and push the tag: `git tag vX.Y.Z-rc.N && git push origin vX.Y.Z-rc.N`.
4. Try the candidate: run the published image `ghcr.io/seelan-tech/emulator-console:X.Y.Z-rc.N`, or check out the tag and `docker compose up -d --build`. Check that the header shows the candidate's version, that an existing database from the last release opens, and that the main screens work against the emulator.
5. If something is wrong, fix it on `main` through the usual pull requests (with its changelog entry), then repeat from step 1 with the next `N`.

A candidate's image is not tagged `latest` or `X.Y`, and its GitHub release is marked as a pre-release, so nobody gets it without asking for it.

### The final release

1. Pick the candidate that passed. On a release branch, move the `CHANGELOG.md` entries from "Unreleased" under the new version and update the link definitions at the bottom (add the new version, and point `[Unreleased]` at it).
2. Set the version (`npm version X.Y.Z --no-git-tag-version`).
3. Merge the pull request, then tag the merge commit and push the tag: `git tag vX.Y.Z && git push origin vX.Y.Z`.

Only the version and the changelog should differ between that candidate and the final release (`git diff vX.Y.Z-rc.N vX.Y.Z`). If anything else has landed on `main` since, release another candidate first.

### What the workflow does

It builds a multi-arch console image, pushes it to `ghcr.io/seelan-tech/emulator-console` and creates the GitHub release with notes generated since the last final release. For a final release it also moves the `X.Y` and `latest` image tags. The emulator image is never published: it is built locally from AWS's signed package.

## Branch protection

The rules for `main` live in `.github/rulesets/main.json`: changes go through a pull request, every CI check must pass on an up-to-date branch, history stays linear, and force-pushes and deletion are blocked. Repository admins can bypass through a pull request only. To apply them, as an admin:

```sh
.github/rulesets/apply.sh
```

Run it again after changing the file. When a CI job is added or renamed, update the check names in `main.json` too.

## The base image and its security patches

`.trivyignore` accepts the libpam (CVE-2025-6020), zstd (CVE-2026-124851), zlib (CVE-2026-85091), util-linux (CVE-2026-53613), glibc (CVE-2026-136270) and shadow-utils (CVE-2026-150246) findings until 2026-12-31 (`exp:`), because `node:24-slim` still ships the vulnerable versions and the Image scan in CI fails on them otherwise. After the date the scan fails again, which is the reminder. The daily `Base image watch` workflow (`.github/workflows/base-image-watch.yml`, which runs `scripts/check-base-image.sh`) opens an issue once the base image has every fix: delete the lines in a small PR then. Run the script yourself to check at any time; it needs Docker and reports with its exit code (0 all fixed, 1 not yet, 2 could not check, 3 nothing left to watch). An exception like this should always expire and have something that tells you.

## Updating the AWS Emulator

The emulator version is pinned in `docker/emulator.Dockerfile` and bumped by PRs from `.github/workflows/emulator-update.yml`. See [Emulator setup and versions](emulator-setup.md) for how to review, apply and roll back a bump.
