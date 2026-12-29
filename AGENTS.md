# AGENTS.md

Rules for everyone who works on this code, people and coding agents.

Echolot measures how a website appears in the answers of AI assistants. A person adds a site, connects data sources and
approves a set of questions; the app measures point zero, repeats the measurement and compares.

## Principles

1. Code computes every number, score and verdict. A language model only reads, proposes and explains, behind a schema,
   and a member can correct what it proposed.
2. Nothing on screen pretends to work. Every moving element reflects a stored event.
3. Every figure shows its unit, what it is compared with and how fresh it is. Missing data is "no data", never zero.
4. Raw provider responses are kept; conclusions are derived from them and can be computed again.
5. Each external provider has exactly one client in the code and a fake server in the tests.
6. The app never changes the measured website, never submits its forms and never contacts its owner.

## Structure

- `src/app`, `src/worker`, `src/cli`, `src/i18n`: entry points. Thin: they call features.
- `src/features/<name>`: one capability with its UI, actions, logic and tests. Other code imports only `index.ts`
  (pages) or `server.ts` (worker and CLI; no React or Next.js in it).
- `src/platform`: database, sign-in, provider clients, runs and queues, network guard, secrets, app frame.
- `src/components`: files synced from the Ocean design system. Never edit them here (see [DESIGN.md](DESIGN.md)).
- `src/lib`: small pure helpers.
- `plugins/wordpress`: the plugin that sends bot visits of a WordPress website, in PHP and under GPL-2.0-or-later
  ([decision](docs/adr/0001-wordpress-plugin.md)). It is zipped with the token of one site when somebody downloads it.

Code in the browser gets only the messages listed in `src/i18n/client-messages.ts`; a unit test names the missing ones.
A table that `reportOf` or `compare` starts to read goes into `src/features/answers/analysis/data-version.ts`, or their kept
results grow old.

`pnpm lint` enforces these imports. A new top-level folder needs a decision record in `docs/adr/`.

## Commands

| Purpose | Command |
|---|---|
| Install | `pnpm install --frozen-lockfile` |
| Local stack (web 3004, PostgreSQL 5436) | `docker compose up --build -d --wait`, with `COMPOSE_FILE` set in `.env` |
| Development on the host | `docker compose up -d db`, `pnpm db:migrate`, then `pnpm dev` and `pnpm dev:worker` |
| Lint with import rules, types, unit tests | `pnpm lint`, `pnpm typecheck`, `pnpm test` |
| Tests of stored data (need the local database, and Docker for the script of the logs) | `pnpm test:db` |
| Build | `pnpm build && pnpm build:server` |
| Smoke (needs the local stack) | `pnpm test:smoke` |
| All browser tests (build the app and start three stacks of their own) | `pnpm test:e2e`, some specs: `pnpm test:e2e google logs` |
| New migration | edit `src/platform/db/schema.ts`, then `pnpm db:generate` |

## Git workflow

- Never push to `main`. Every change goes through a pull request from a branch started at an up-to-date `main`.
- Branch name: `<type>/<short-description>`, lowercase with hyphens. Types: feat, fix, docs, test, ci, build, chore,
  refactor, perf.
- The pull request title follows Conventional Commits: `<type>(<scope>): <description>`, scope optional, no full stop.
  Pull requests are squash-merged, so the title becomes the commit on `main` and the line in the changelog.
- Mark a breaking change with `!`: `feat(logs)!: ...`. A change is breaking when an operator must act on upgrade: a new
  required environment variable, a renamed variable, a manual migration.
- One logical change per pull request. Tests and documentation ship in the same pull request.
- Never edit `CHANGELOG.md`, `.release-please-manifest.json` or `version` in `package.json` by hand: release automation
  owns them.

## Security

- Secrets live only in ignored `.env` files; their names and purpose in `.env.example`. Never commit, print or log them.
- Every server action and route handler checks the member first and validates input with zod.
- A request to an address a user typed goes through the network guard.
- Text from websites and from AI answers is untrusted input, also for the language model.
- Fixtures and screenshots use `example.com` and invented firms, never a real site's data.
- Runtime dependencies: MIT, MIT-0, Apache-2.0, BSD, 0BSD or ISC only, at least 24 hours old.
