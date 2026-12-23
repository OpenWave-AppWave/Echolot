# Getting started

From an empty instance to a colleague who is signed in.

1. Start the app, as the [README](../../README.md#run-it-locally) shows. On a server set the variables from
   [environment.md](../reference/environment.md) and use `compose.yaml` alone.
2. Make the first account. It becomes an admin:

   ```
   docker compose exec web node cli.mjs create-member --email you@example.com --name "Your Name"
   ```

3. Open the app and sign in.
4. Optional: in Settings, Instance, save the mail server. Echolot signs in to it before it saves. Without one, invites
   work as links that you pass on yourself, and there are no password reset links by email.
5. In Settings, Team, type your colleague's email, choose a role and your own password, and make the invite. The link is
   shown once and works for 48 hours.
6. Your colleague opens the link, types a name and a password, and is signed in.

## Roles

| | Admin | Member |
|---|---|---|
| Own name, language, password, sessions | yes | yes |
| See who is in the team | yes | yes |
| Invite, change roles, remove and restore access, temporary passwords | yes | no |
| Mail server, background work, history of access | yes | no |

Nobody changes their own role or access, so an instance always keeps an admin.

## Is background work running?

Settings, Instance shows the last report of the worker, the jobs that wait and those that failed. A failed job can be run
again there. "Background work has been silent" means that the worker container is stopped or cannot reach the database.
