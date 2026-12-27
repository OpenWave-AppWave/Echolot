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
node cli.mjs measure --site <address> --kind trial|cycle
```

Puts a run of a site in the queue of the worker and ends at once; the app shows its progress. The address is the one the
site has in the app, with its path if it has one. Both kinds use the connected DataForSEO account, so **they make paid
calls**. Point zero starts in the app only.

- `trial` asks the newest approved set of questions on every platform and reads the answers. It is refused once point zero
  is measured or under way. Before it queues the run, the command prints what the language model will cost, about, and the
  limit from App settings, Tools at which the run stops, or that there is no data about the cost. See
  [What the language model costs](../guides/getting-started.md#what-the-language-model-costs).
- `cycle` measures again with the newest approved questions, after point zero has ended: the website, the search results and
  the answers are read and scored, and the tasks follow the result. A question that looks for a firm is asked three times, the others
  once. The app can also [repeat it by itself](../methodology.md#repeating-the-measurement).

| Exit code | Meaning |
|---|---|
| 0 | The run is in the queue; the command prints its id |
| 1 | Wrong arguments, no connection to the database, or the worker has never run |
| 2 | No such site, a run of this kind is under way, the run has no steps yet, no set of questions is approved, a trial after point zero, or a cycle without an ended point zero |

## model check

```
node cli.mjs model check
```

Lets the model saved for reading in App settings, Tools read 33 invented answers and compares it with what a person read in
them: who is recommended and in what order, the facts about the firm and their verdicts, whether the answer speaks of the
firm, and refusals. It makes about 40 paid calls to OpenRouter and prints what they cost.

The answers are read the way a measurement reads them: those that do not name the firm without its facts, the others with a
part of the register, and what that part leaves open is asked about once more with the whole register.

"Check of the reading model" in App settings, Tools makes the same check for any model on the list, also before it is saved, and
shows the newest result. One check runs at a time.

| Exit code | Meaning |
|---|---|
| 0 | At least 90% agreement on recommendations and on facts |
| 1 | The check did not finish: no connection, no model chosen, no credit, or another check is under way |
| 2 | The agreement is lower: do not use this model |

## Nobody can sign in as an admin

Make another admin with an email that is not used yet and `--role admin`. That person then sets a temporary password or
changes roles in App settings, Team.
