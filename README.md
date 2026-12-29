# Echolot

English | [Polski](README.pl.md)

[![ci](https://github.com/OpenWave-AppWave/Echolot/actions/workflows/ci.yml/badge.svg)](https://github.com/OpenWave-AppWave/Echolot/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/github/license/OpenWave-AppWave/Echolot)](LICENSE)

Echolot is an open-source, self-hosted app that shows, with evidence, whether AI assistants find, read, understand and
cite a website, and what to change next.

An echo sounder sends a ping and reads the depth from the echo. Echolot sends the questions customers really ask to AI
assistants and checks whether your site comes back in the answer. The first measurement is point zero; every later one
is compared with it.

## Project status

Early development. The app reads a website, keeps a register of facts about the firm, puts together the questions its
customers ask, asks them to AI assistants, keeps every answer and shows who is recommended and which facts are wrong. It also checks whether their bots can read your website, whether search engines hold its current version, whether your firm shows up where customers search and whether your pages give a reason to cite them. It connects Search Console and Google Analytics of a site, read only, and lets you choose the properties, or send the owner of the website a link that works once, and reads their data every day: what people search for, which pages Google holds, visits from AI assistants and the enquiries they end in. For the phrases you approve it reads where the website stands in Google: every day at first and after a change on the website, otherwise on Monday and Thursday. When you ask for it, it also collects what else people search for around your offer, joins phrases that mean the same and says for each group whether to improve a page, write one or only watch. Audit zero, measured once, ends with a score from 0 to 100, the stage that holds you back, at most three things to do now and a report that you can print or save as PDF.
After it the app looks at the website every day, checks every 5 minutes whether it answers, lists what changed and raises alerts; when an admin switches it on, the whole measurement repeats itself after planned changes and every month.
Work goes in rounds of at most three tasks: the app compares the new measurement with point zero, says for each task whether it helped, made no difference or cannot be judged, and proposes the next three. A difference within the usual spread of answers is not called a change. For a question that the website does not answer it prepares a content brief from confirmed facts only.
Changes are on the [releases page](https://github.com/OpenWave-AppWave/Echolot/releases); this README describes only what already works.

## Run it locally

You need Docker, Node 24 or newer and pnpm 12 (through corepack).

1. Copy `.env.example` to `.env`. Set `POSTGRES_PASSWORD`, put the same password in `DATABASE_URL`, fill in
   `BETTER_AUTH_SECRET` and `ENCRYPTION_KEYS` as its comments show and uncomment `COMPOSE_FILE`.
2. Run `docker compose up --build -d --wait`.
3. Make your account: `docker compose exec web node cli.mjs create-member --email you@example.com --name "Your Name"`.
4. Open <http://localhost:3004> and sign in. Connect DataForSEO and OpenRouter, then add a site: Echolot reads it, proposes
   the profile of the firm for you to correct, lets you connect the site's Google data or skip it, lists its facts and contradictions, and proposes 15 to 20 questions to approve. "Approve and start audit zero" measures the starting point.

Next steps: [docs/guides/getting-started.md](docs/guides/getting-started.md) and [docs/guides/connect-tools.md](docs/guides/connect-tools.md), then [docs/guides/competitors.md](docs/guides/competitors.md), [docs/guides/links.md](docs/guides/links.md) and [docs/guides/articles.md](docs/guides/articles.md). Logs of the server:
[docs/guides/server-logs.md](docs/guides/server-logs.md). Commands:
[docs/reference/cli.md](docs/reference/cli.md). Variables: [docs/reference/environment.md](docs/reference/environment.md). Commands for development:
[AGENTS.md](AGENTS.md).

## Contributing

Echolot is open source, not open contribution: the code is free to use, change and fork, and only the
OpenWave-AppWave team develops it here. Bug reports and ideas are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Security

Report a vulnerability privately, as described in [SECURITY.md](.github/SECURITY.md).

## License

[MIT](LICENSE), © 2026 OpenWave-AppWave; the WordPress plugin in `plugins/wordpress` is GPL-2.0-or-later. Echolot is not affiliated with the providers it connects to; their names belong
to their owners. You use your own provider accounts and keys, under those providers' terms.
