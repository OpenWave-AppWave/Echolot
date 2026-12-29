# Add the logs of the website's server

The access log of the server is the only proof that a bot really fetched a page. This guide says where to find the log and how to
give it to Echolot. It is optional. Your own server can also
[send new visits of bots by itself](#3-or-let-the-server-send-them-by-itself), and so can
[an app in Next.js or Node.js](#4-or-let-the-app-report-bots-by-itself) and [WordPress](#5-or-install-the-wordpress-plugin).

You need the **access log**, not the error log, and it has to hold the name of the browser (User-Agent). Old files are worth
adding too: they show the time before you changed anything.

The same steps, shorter, are in the app: "Tutorials" in the menu of a site.

## 1. Get the files

### nginx

The files are in `/var/log/nginx/`: `access.log` is today's, `access.log.1`, `access.log.2.gz` and so on are older. Copy them to
your computer:

```
scp "user@your-server:/var/log/nginx/access.log*" ./logs/
```

If you may not read them, ask an administrator, or copy them on the server with `sudo` first. The format that nginx uses by
default works.

**Several websites on one server.** The default format does not name the website, so Echolot would count every line as this one's.
Give each website its own `access_log`, or put `$host` in front:

```
log_format with_host '$host $remote_addr - $remote_user [$time_local] "$request" '
                     '$status $body_bytes_sent "$http_referer" "$http_user_agent" "$http_x_forwarded_for"';
access_log /var/log/nginx/access.log with_host;
```

**Behind Cloudflare or another proxy** nginx writes the address of the proxy, so no bot can be confirmed. Echolot reads the real
address when the log ends with `"$http_x_forwarded_for"`, as in the format `main` of the nginx packages. Otherwise set up
`set_real_ip_from` and `real_ip_header` in nginx. It works for new lines only.

### Apache

The files are in `/var/log/apache2/` (Debian, Ubuntu) or `/var/log/httpd/` (Red Hat and relatives): `access.log` or `access_log`
and the older ones next to it. The format has to be `combined` or `vhost_combined`. With `common` there is no User-Agent: change
the line to `CustomLog ${APACHE_LOG_DIR}/access.log combined` and reload Apache.

### Hosting with a panel

- **cPanel:** Metrics, Raw Access. Download the file of the domain. Tick "Archive logs" there, so that the days are kept.
- **Other panels:** look for "logs", "access logs" or "raw logs" of the domain. If there are none, ask the hosting for the
  access log in the combined format.

Unpack a `.zip` first. A `.gz` can stay as it is, unless it was joined from several `.gz` files: unpack such a one too.

### Traefik or Caddy, also with Docker or Coolify

Take the log of the server that stands in front of the app, and only that one. The log of the proxy and the log of the app behind it
hold the same visits, and together they would count twice.

**Traefik** writes no access log until it is told to, and leaves the User-Agent out. Add these to its command:

```
--accesslog=true
--accesslog.filepath=/traefik/access.log
--accesslog.format=json
--accesslog.fields.headers.names.User-Agent=keep
```

`/traefik` has to be a folder that is mounted from the server, or the log is lost with the container.

**Traefik behind Cloudflare** needs two more, or no bot can be confirmed. Put the networks from
[cloudflare.com/ips](https://www.cloudflare.com/ips/) in the second one, separated by commas, and the name of your own entry point:

```
--accesslog.fields.headers.names.X-Forwarded-For=keep
--entrypoints.websecure.forwardedHeaders.trustedIPs=173.245.48.0/20,103.21.244.0/22
```

The two networks above are only an example of the form: give the whole list.

**Caddy** needs a `log` block in the site, for example `log { output file /data/access.log }`. Its JSON works as it is.

The files in which Docker keeps what a container prints (`<id>-json.log`) are read too.

## 2. Give them to Echolot

1. Open the page "Connections" of the site and its line "Server logs". The card proposes one way: files for WordPress, code
   in the app for a website on Vercel or Netlify, otherwise the script on the server. The rest are under "Another way".
2. Under "Add log files" choose the files or drop them on the field. There can be many at once and each may have hundreds of megabytes.
3. Tick that the logs are of this website and press "Read the logs". Keep the page open until it ends.

When a log does not name the website, all its lines count as this one's, and the result says how many. When it names websites, lines
of the others are left out.

Your browser reads the files. Only lines of bots from the list are sent, without the query of the address, names of users and
cookies. Lines of people stay on your computer. The files themselves are not stored.

If something interrupts it, give the same files again. What is already there is not added twice. The same goes for a new file that
repeats a part of an older one.

The result is on the page "Traffic and bots", in the part "AI bots", and in the sheet of each page.

## 3. Or let the server send them by itself

For a server of your own with nginx, Apache, Caddy or Traefik (also in Coolify) that runs systemd and lets you log in as an
administrator. A script reads the access log every minute and sends the new lines of bots. An admin of Echolot does this once:

1. On the card "Server logs" find "Let the server send the logs" (it may be under "Another way") and press "Make a token". Copy the
   token: it is shown once.
2. Log in to the server and run the three commands from the card. The first one downloads the script, the second one shows it and
   the third one starts it:

   ```
   curl -fsS -o echolot-logs.sh https://echolot.example.com/api/ingest/install.sh
   less echolot-logs.sh
   sudo sh echolot-logs.sh install example.com
   ```
3. The script lists the access logs it found. Choose the one with the visits of this website, or type the path of another. When the
   lines do not name a website, it asks whether the log holds visits of this one only. Say no when it is shared, and put the name in
   front of each line first, as in "Several websites on one server".
4. When there are older parts of the log (`access.log.1`, `access.log.2.gz`), it offers to send the visits of bots from them once.
   Say no when the app of the website already reported visits of that time: they would count twice. Only plain and `.gz` parts
   are read.
5. It shows everything it will add and asks. Only then it asks for the token. Paste it there, never into a command.

**What it changes.** It adds the folder `/var/lib/echolot-logs/example.com` and two files in `/etc/systemd/system`, and nothing else.
It does not touch the web server, its settings or the log. When a log is missing, or does not hold the User-Agent, it says how to
switch it on and stops. When anything fails on the way, it puts everything back.

**What leaves the server.** Only lines in which a bot from the list gives its name in the User-Agent, whole, over the address of
your Echolot, and with them how long ago the log was written and how much of it is waiting. Lines of people and, when the log
names websites, of other websites stay. Before each run the script tries its filter on lines with a known answer; when the
filter fails, nothing is sent. In a log that names websites, a line without a name stays too. The script reads only the folder in
which the chosen log really lies: a link that leads elsewhere is not followed.

**When something breaks off.** The script remembers its place in the log. It goes on after a restart, after Echolot was away and after
the log was rotated, as long as the older part is still next to it. A run reads at most 90 MB, in parts of 3 MB, so a long log takes
some minutes. Lines of a log that is deleted before the next run are lost.

**Several websites on one server.** Run it once for each, with its own name and token. **When Echolot adds a bot to its list** or you
have a new token, download the script and run it again: it goes on from the same place.

**To remove it** run the command below, then withdraw the token on the card. It deletes all that was added.

```
sudo sh /var/lib/echolot-logs/example.com/echolot-logs.sh uninstall example.com
```

The token is in a file that only root can read. What the script says is in `journalctl -u echolot-logs-example.com.service`.

A log inside a container has to be written to a folder that is mounted from the server; what a container only prints is not read.
Behind Cloudflare or another proxy the log has to hold the real address: see point 1.

The card shows four facts: the last signal of the script, the last line of a bot, when the log was written last, and how much of it was
not sent yet. A signal that keeps coming while the log was not written for 24 hours means that the web server writes somewhere else,
and the card says "Log not written".

## 4. Or let the app report bots by itself

For a website written in Next.js, or running on a Node.js server of its own. It also works on hosting that gives no logs. An admin
does this once:

1. On the card "Server logs" find "Let the app report bots" (it may be under "Another way"), choose where the website runs and
   press "Make a token". Copy the token: it is shown once.
2. Save it in the app as the environment variable `ECHOLOT_LOG_TOKEN`.
3. Copy the code.
   - **Next.js 16:** save it as `proxy.ts` next to the `app` folder. If you have a `proxy.ts`, keep it and call
     `reportVisit(request, event)` first in it; its `matcher` decides which visits are seen. In Next.js 15 and older the file is
     `middleware.ts` and the function `middleware`.
   - **Another Node.js app:** save it as `echolot-logs.mjs` and call `reportBots(server)` with the server of `node:http`. In Express
     it is what `app.listen()` gives back, in Fastify `fastify.server`.
4. Deploy the app. "Last signal" on the card changes from "no data" to a time: at once for Node.js, with the next visit for Next.js.

The code sends only visits of bots from the list; visits of people never leave the app. It does not hold back a page, and when
Echolot does not answer the website works on. What could not be sent waits in memory, at most 5,000 visits, and is lost when the app
stops. When Echolot adds a bot to its list, copy the code again.

What to know about these numbers:

- They are "at least": a page that a CDN serves from its cache never reaches the app.
- `proxy.ts` runs before the answer, so the status is not known. Those visits count among the requests, not among the opened pages.
  The code for Node.js knows the status.
- The app has to get the real address of the visitor in `X-Forwarded-For`, which Traefik, Caddy and most hostings set by themselves. In
  nginx add `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` and `proxy_set_header Host $host;`. Without them no bot
  can be confirmed.
- Keep such a proxy in front. An app that visitors reach directly, but that sees a private address as the connection (a port
  published by Docker, for example), takes `X-Forwarded-For` as the visitor wrote it, and anybody could pose as a bot.
- Behind Cloudflare set `BEHIND_CLOUDFLARE` to `true` in the code, so that `CF-Connecting-IP` is read too. Leave it `false`
  otherwise: any visitor can write that header.
- In a `proxy.ts` you had already, keep requests with a body out of its matcher, as the code does: Next.js holds such a body in
  memory and cuts it at 10 MB.
- Do not also give files with the logs of the same days: the app and the server write a visit differently, so it could count twice.

"Withdraw the token" on the card ends it. To send lines from somewhere else, see [the address that takes logs](../reference/ingest.md).

## 5. Or install the WordPress plugin

It needs WordPress 6.2 and PHP 7.4 or newer. An admin of Echolot does this once:

1. On the card "Server logs" press "Download the plugin". The zip is made for this website, with its token inside. Give it to nobody.
2. In WordPress open Plugins, Add Plugin, Upload Plugin, choose the file and activate it.
3. Settings, Echolot says whether it works, what went last and what may hide visits. "Send a test" calls Echolot at once.

The plugin stores only visits of bots from the list, each with the status it was given in the end, and sends them within minutes. For
a visit of a person it looks at the name of the browser and at the address, and does nothing else. What could not be sent waits in a table of its own, at most 5,000
visits. It also answers for the key file of IndexNow, so that no file has to be uploaded.

What to know:

- **A page cache hides visits.** WP Rocket, LiteSpeed Cache, a cache of the hosting or Cloudflare give finished pages without the
  plugin, so its numbers are "at least". For all of them add the access log of the hosting (step 2) instead of the plugin, not next to
  it: a visit could count twice.
- **A security plugin** such as Wordfence may stop a bot before WordPress starts. A refusal inside WordPress is seen, with its 403.
- **Behind a proxy** WordPress often takes the visitor's address from `X-Forwarded-For`, set up in `wp-config.php`. When the header and
  the connection name different visitors, Echolot keeps no address and calls the bot "not confirmed". Without a proxy in front remove
  such a line: anybody could pose as a bot.
- **WP-Cron off:** visits then go with the next bot, and a quiet website looks silent after 24 hours.
- **A network of sites:** activate the plugin for the network and install the zip of each site, one after another. Every site keeps
  its own token.
- **A new token:** "Download the plugin" again and upload it over the old one. When Echolot adds a bot to its list, do the same.
- **Removing it** deletes its table and settings. Echolot keeps what was already sent.

The plugin was tested with WordPress 7.2 in a container, not on a real hosting. It is not in the WordPress.org directory, because each
copy holds the token of one website.

## 6. See that it works

The card, the page "Traffic and bots" and the map of the data say how the sender stands:

| State | Meaning |
|---|---|
| Waiting for the first signal | There is a token, and nothing has used it yet |
| Works | The server called within the last 3 hours, or the app within the last 24. The code in Next.js calls only when somebody visits, so its time is longer |
| Not sending, "No data from the website since ..." | Nothing came for longer than that. The time without logs is "no data", never a zero |
| Log not written | The script calls, but the log it reads was not written for 24 hours, or it does not find it |

A day counts as a day of the logs once the sender gave a sign of life in at least 21 of its hours, also when no bot came. For a
server the log must also have been written within 24 hours. A day on which visits of bots came and none could be taken (all from
the future, unreadable, or of another website while none of this one ever came) is not counted this way.

**The test visit.** Once the sender has called, any member can press "Watch for the visit" and ask ChatGPT the question from the
card. When a confirmed visit of ChatGPT made within 15 minutes arrives, the card shows its page and time, and that visit is not
counted among the pages opened on a question. It proves that the logs come; when the website answered with something else than the
page, or the answer is not known, the card says that too. When none comes, the card says what is missing. The test is optional.

**Two warnings.** The card says when the clock of the server runs more than 5 minutes ahead, and when visits were left out
because a day had reached [its limit](../reference/ingest.md#limits).

## When something does not work

| What you see | What to do |
|---|---|
| "This format is not known" | The first three lines of the file are shown. Check that it is an access log and not an error log |
| "The file could not be read to its end" | The download broke off, or several `.gz` files were joined into one. Download it again or unpack it |
| "Lines without the name of the browser" | A part of the file has another format. Those lines are left out, and a day with no others is "no data" |
| "This log does not hold the name of the browser" | The server writes the `common` format, or Traefik leaves the header out. See above |
| "The browser cannot open this" | A folder was dropped. Open it and choose the files inside |
| "Not confirmed" after reading, or "No visit of these days could be confirmed" | The log holds the address of a proxy. See "Behind Cloudflare" |
| Many lines "of another website" | The log is shared by several websites and names them. Only lines of this one are taken |
| Lines in which the "log names no website" | They were counted as this website's. If the server has several, see "Several websites on one server" |
| "Lines with a date in the future" | The clock of the server is wrong |
| "Last signal" stays at "no data" | The app does not see the variable `ECHOLOT_LOG_TOKEN`, was not deployed, cannot reach Echolot, or has an old token |
| There is a signal, but "Last line of a bot" stays at "no data" | No bot came yet, or the app gets another host than the website's: see `Host` in point 4 |
| The script says "The format of this log is not known" | Choose the access log, not the error log. Other formats than combined and the JSON of Caddy and Traefik are not read |
| The script says "Echolot does not know this token" | A newer token was made or it was withdrawn. Make a new one and run the script again |
| "The log was written last" is long ago | The web server writes to another file. Run the script again and choose that one |
| "Not sending" | The server, the app or the plugin stopped, cannot reach Echolot, or has an old token. On a server see `journalctl`, in point 3 |
| "Log not written" | Run the script again and choose the log the web server writes now |
| The test visit did not arrive, "the website sent nothing" | The same |
| The test visit came, "but its address could not be confirmed" | The log or the app gets the address of a proxy. See "Behind Cloudflare" and `X-Forwarded-For` in point 4 |
| The test visit did not arrive, though the sender works | ChatGPT answered without opening the website. Ask it again to open the address |
| The test visit did not arrive, "no visit of ChatGPT came from the app" | The same, or the app stopped: the code in Next.js calls only when somebody visits, so its silence shows late |
| "The clock of the server runs more than 5 minutes ahead" | Set the clock of the server, for example with NTP |
| "Echolot is busy" | On a new instance the worker first reads the lists of bot addresses. Try again in a few minutes |
