# Add the logs of the website's server

The access log of the server is the only proof that a bot really fetched a page. This guide says where to find the log and how to
give it to Echolot. It is optional.

You need the **access log**, not the error log, and it has to hold the name of the browser (User-Agent). Old files are worth
adding too: they show the time before you changed anything.

## 1. Get the files

### nginx

The files are in `/var/log/nginx/`: `access.log` is today's, `access.log.1`, `access.log.2.gz` and so on are older. Copy them to
your computer:

```
scp "user@your-server:/var/log/nginx/access.log*" ./logs/
```

If you may not read them, ask an administrator, or copy them on the server with `sudo` first. The format that nginx uses by
default works.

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

Unpack a `.zip` first. A `.gz` can stay as it is.

### Traefik or Caddy, also with Docker or Coolify

Take the log of the server that stands in front of the app.

**Traefik** writes no access log until it is told to, and leaves the User-Agent out. Add these to its command:

```
--accesslog=true
--accesslog.filepath=/traefik/access.log
--accesslog.format=json
--accesslog.fields.headers.names.User-Agent=keep
```

`/traefik` has to be a folder that is mounted from the server, or the log is lost with the container.

**Caddy** needs a `log` block in the site, for example `log { output file /data/access.log }`. Its JSON works as it is.

The files in which Docker keeps what a container prints (`<id>-json.log`) are read too.

## 2. Give them to Echolot

1. Open the site, then its page with the connections, and find "Server logs".
2. Choose the files or drop them on the field. There can be many at once and each may have hundreds of megabytes.
3. Tick that the logs are of this website and press "Read the logs". Keep the page open until it ends.

Your browser reads the files. Only lines of bots from the list are sent, without the query of the address, names of users and
cookies. Lines of people stay on your computer. The files themselves are not stored.

If something interrupts it, give the same files again. What is already there is not added twice. The same goes for a new file that
repeats a part of an older one.

The result is on the traffic tab, under "Bots on the website", and in the sheet of each page.

## When something does not work

| What you see | What to do |
|---|---|
| "This format is not known" | The first three lines of the file are shown. Check that it is an access log and not an error log |
| "This log does not hold the name of the browser" | The server writes the `common` format, or Traefik leaves the header out. See above |
| "The browser cannot open this" | A folder was dropped. Open it and choose the files inside |
| "No visit of these days could be confirmed" | The log holds the address of a proxy. See "Behind Cloudflare" |
| Many lines "of another website" | The log is shared by several websites. Only lines of this one are taken |
| "Lines with a date in the future" | The clock of the server is wrong |
| "Echolot is busy" | On a new instance the worker first reads the lists of bot addresses. Try again in a few minutes |
