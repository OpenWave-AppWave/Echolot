# Command line

The image has one command for the operator. It needs the same `DATABASE_URL` as the app.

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

## Nobody can sign in as an admin

Make another admin with an email that is not used yet and `--role admin`. That person then sets a temporary password or
changes roles in Settings, Team.
