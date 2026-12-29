# 1. The WordPress plugin lives in plugins/wordpress, under GPL-2.0-or-later

Date: 2026-12-29. Status: accepted.

## Context

A website on WordPress often has no access log that its owner can reach, so nobody knows which bots open it. A plugin sees every
request that reaches PHP. It is written in another language than this app, runs on another server, and WordPress asks that plugins
have a license compatible with its own GPL.

## Decision

- The plugin is a folder of its own at the top, `plugins/wordpress`, because it is no part of the app that `src` builds.
- It is licensed GPL-2.0-or-later, as its header says. Everything else stays MIT. The two only talk over HTTP.
- It has no version of its own: the zip gets the version of the app when it is made. Release automation does not know about it.
- The zip is made for one site when an admin asks, with a new token inside, and is stored nowhere. So it cannot be in the
  WordPress.org directory.
- It uses the address that takes logs which was there before. It has no settings but the connection.

## Consequences

`src/features/bot-logs/plugin.db.test.ts` installs the zip in a real WordPress and runs with the other tests of stored data, so these
need Docker, as they did for the script. A change of the list of bots reaches a website only with a new copy of the plugin.
