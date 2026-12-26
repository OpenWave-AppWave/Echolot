# Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL 18 connection string, used by the web app, the worker and the migrations |
| `BETTER_AUTH_SECRET` | web app | Signs session cookies: at least 32 random characters, `openssl rand -base64 32`. A new value signs everybody out |
| `BETTER_AUTH_URL` | web app | Public address of the app without a path: `https://echolot.example.com`. Plain `http` is accepted for `localhost` only |
| `ENCRYPTION_KEYS` | yes | Encrypts stored passwords and keys. `<id>:<base64 of 32 bytes>`, several separated by commas |
| `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD` | no | API login and password of DataForSEO, set together, for the web app and the worker. They win over those saved in App settings, Tools |
| `OPENROUTER_API_KEY` | no | API key of OpenRouter, for the web app and the worker. It wins over the one saved in App settings, Tools, where the models are chosen |
| `GOOGLE_SERVICE_ACCOUNT` | no | The JSON key file of a Google service account, on one line, for the web app and the worker. It wins over the one saved in App settings, Tools |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | no | An OAuth client of your own for the button “Connect with Google”, set together. Its authorised redirect URI is `<BETTER_AUTH_URL>/api/google/callback`. They win over the client saved in App settings, Tools |
| `POSTGRES_PASSWORD` | local only | Password of the database that `compose.dev.yaml` starts |
| `INSECURE_MAIL_TEST_HOSTS` | tests only | Mail servers that may have a private address and a self-signed certificate. The app refuses to start with it anywhere but on `localhost` |
| `ALLOW_TEST_RUNS` | tests only | `1` allows a run made of fake steps. The app and the worker refuse to start with it unless `BETTER_AUTH_URL` is an address of this machine |
| `DATAFORSEO_TEST_URL` | tests only | Address of the fake DataForSEO. The app and the worker refuse to start with it unless `BETTER_AUTH_URL` is an address of this machine |
| `OPENROUTER_TEST_URL` | tests only | The same for the fake OpenRouter |
| `BING_TEST_URL` | tests only | Address of the fake Bing. The app and the worker refuse to start with it unless `BETTER_AUTH_URL` is an address of this machine |
| `INDEXNOW_TEST_URL` | tests only | The same for the fake IndexNow |
| `BOT_ADDRESSES_TEST_URL` | tests only | The same for the fake lists of bot addresses |
| `GOOGLE_TEST_URL` | tests only | Address of the fake Google. The app and the worker refuse to start with it unless `BETTER_AUTH_URL` is an address of this machine, and never with real Google credentials |
| `WEBSITES_TEST_URL` | tests only | Address of a server that answers for every website whose name ends with `.example` |
| `COMPOSE_FILE` | local only | `compose.yaml:compose.dev.yaml` adds the local database and ports. Leave it out on a server |

The web app and the worker check their variables when they start and stop with a message that names what is missing, never its value.

## Encryption keys

Make one with `echo "k1:$(openssl rand -base64 32)"`. Keep a copy outside the server: without the key the stored passwords
of the mail server and the tools cannot be read and have to be typed again.

To change the key, put the new one first and keep the old one: `k2:<new>,k1:<old>`. New values use the first key, older
ones stay readable while their key is listed.
