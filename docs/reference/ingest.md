# The address that takes logs

`POST <address of Echolot>/api/ingest/logs` takes lines of an access log from a server or an app, so that nobody has to give files.
The script, the code and the WordPress plugin on the card "Server logs" use it; you can also write a sender of your own.

## The token

An admin makes it on the page with the connections of the site, in "Server logs". It is shown once, and Echolot stores only its
SHA-256. A site has one token. Making a new one or withdrawing it ends the old one at once; what was already sent stays. A token can
only add lines to its own site: it reads nothing and opens nothing else.

Keep it in an environment variable or in a file that only the sender can read, never in the code or in an address.

## A request

| Part | Value |
|---|---|
| `Authorization` | `Bearer <token>` |
| `Content-Type` | `text/plain`. Never `application/x-www-form-urlencoded`, which `curl` sets by itself: such a body is cut off at 16 KB |
| `X-Log-Age`, `X-Log-Backlog` | Optional, together: how many seconds ago the log was written last, and how many bytes of it wait to be sent. Without a log write `unknown` as the age. The card shows both |
| Body | Lines, each ended with a line feed, in UTF-8. As they are or packed with gzip, which is known by its first bytes |

An **empty body** is a sign of life: it says that the sender works although no bot came. Send one every few minutes. A server that
did not call for 3 hours, or an app or the WordPress plugin for 24, is shown as silent since its last call. A day with signs of life in at least 21 of its
hours counts as a day of the logs, with or without bots; for a server only when `X-Log-Age` says that the log was written within
24 hours. A sender with a token for a server that leaves these two headers out, or whose log is older than that, is shown as
"Log not written".

```
grep GPTBot access.log | gzip | curl --data-binary @- -H "Content-Type: text/plain" \
  -H "Authorization: Bearer $ECHOLOT_LOG_TOKEN" https://echolot.example.com/api/ingest/logs -o /dev/null -w '%{http_code}\n'
```

The formats are those of the files: combined (nginx, Apache), the JSON of Caddy and Traefik, and Echolot's own:

```
b1 <time> <host> <address> <forwarded addresses> <method> <path> <status> <bytes> <hit or miss> <user agent>
```

It has a tab between the parts, `-` for what is not known and the time as in `2026-12-20T10:00:00Z`.

**Send only lines of bots.** Echolot drops every other line on arrival and never stores it, but a line of a person should not leave
the server at all. The list of bots is in [methodology.md](../methodology.md#visits-of-bots-from-the-logs-of-the-server).

## The script for a server

`GET <address of Echolot>/api/ingest/install.sh` gives the script that reads a log on a server. It is plain text, the same for
everybody and without any token, so it can be read before it is run: see
[the guide](../guides/server-logs.md#3-or-let-the-server-send-them-by-itself).

## Answers

There is only a status, never a text. No answer or log line repeats what was sent.

| Status | Meaning | What to do |
|---|---|---|
| 204 | Taken. Lines of people, of other websites and those that cannot be read were dropped | Go on |
| 400 | No line could be read, or the gzip is broken | Do not send it again; check the format |
| 401 | No token, a wrong or withdrawn one, or the site was removed | Stop until there is a new token |
| 413 | The batch is too large | Send less at once |
| 429 | Too many requests | Wait as long as `Retry-After` says, then send the same batch |
| 503 | Echolot has no lists of bot addresses yet | The same |

The same batch may be sent again after any failure: a line is stored once.

## Limits

| What | Limit |
|---|---|
| Body as it is sent | 5 MB |
| Body unpacked | 50 MB |
| Lines in a batch | 50,000 |
| A line | 16 KB; a longer one is dropped |
| Requests of one site | 600 a minute, 2 at the same time; 4 of all sites together |
| Visits kept for a day | 200,000 confirmed, 20,000 in doubt |
| Time of a visit | At most 24 hours ahead and 24 months back |

The answer stays 204 when visits are left out over the limit of a day; the card says so. It also warns when a line is more than
5 minutes ahead.
