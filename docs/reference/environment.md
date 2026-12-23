# Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL 18 connection string, used by the web app, the worker and the migrations |
| `POSTGRES_PASSWORD` | local only | Password of the database that `compose.dev.yaml` starts |
| `COMPOSE_FILE` | local only | `compose.yaml:compose.dev.yaml` adds the local database and ports. Leave it out on a server |
