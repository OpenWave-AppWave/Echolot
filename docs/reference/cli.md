# Command line

The image has three commands for the operator. They need the same `DATABASE_URL` as the app.

## create-member

```
node cli.mjs create-member --email <email> --name <name> [--role admin|member] [--password-stdin]
```

With Docker Compose: `docker compose exec web node cli.mjs create-member --email ola@example.com --name "Ola Nowak"`.

- It asks for the password twice. `--password-stdin` reads it from the first line of the input instead; never pass a
  password as an argument, where other processes can read it.
- Without `--role` the person becomes an admin when the instance has no active admin, otherwise a member.
- The password needs 12 to 128 characters and is checked against known leaks (only the first five characters of its
  SHA-1 hash leave the server).

| Exit code | Meaning |
|---|---|
| 0 | The account was made; the command prints its role and email |
| 1 | Wrong arguments, a refused password or no connection to the database |
| 2 | Somebody already has this email |

## measure

```
node cli.mjs measure --site <address> --kind trial
```

Puts a trial run of a site in the queue of the worker and ends at once; the app shows its progress and the answers. The
address is the one the site has in the app, with its path if it has one. The run asks the newest approved set of questions
on every platform and uses the connected DataForSEO account, so it costs money. Point zero and its cycles start in the app
only.

| Exit code | Meaning |
|---|---|
| 0 | The run is in the queue; the command prints its id |
| 1 | Wrong arguments, no connection to the database, or the worker has never run |
| 2 | No such site, a run of this kind is under way, the run has no steps yet, or no set of questions is approved |

## model check

```
node cli.mjs model check
```

Lets the model chosen for reading in Settings, Tools read 33 invented answers and compares it with what a person read in
them: who is recommended and in what order, the facts about the firm and their verdicts, whether the answer speaks of the
firm, and refusals. Run it before the first measurement and before you change the model. It makes about 33 paid calls to
OpenRouter and prints what they cost.

| Exit code | Meaning |
|---|---|
| 0 | At least 90% agreement on recommendations and on facts |
| 1 | The check did not finish: no connection, no model chosen, no credit |
| 2 | The agreement is lower: do not use this model |

## Nobody can sign in as an admin

Make another admin with an email that is not used yet and `--role admin`. That person then sets a temporary password or
changes roles in Settings, Team.
