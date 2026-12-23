## What and why

<!-- One or two sentences. Link the issue: Closes #123 -->

## How it was checked

<!-- Commands you ran, or a screenshot for UI changes (test data only, light and dark, 390 and 1440 px) -->

## Checklist

- [ ] PR title follows Conventional Commits (`feat(scope): ...`, `!` for a breaking change)
- [ ] `pnpm lint && pnpm typecheck && pnpm test` pass, plus `pnpm test:db` and smoke where AGENTS.md asks for them
- [ ] Docs updated in this PR: `README.md`, `README.pl.md`, the page in `docs/`, `.env.example`
- [ ] New or changed environment variable is documented in `docs/reference/environment.md`
- [ ] Database migration made with `pnpm db:generate` is included and runs on an existing database
- [ ] No secrets, tokens or data of a real website in code, tests, fixtures or screenshots
