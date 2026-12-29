import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { ownOf } from "@/lib/own-address";
import type { Result, SignedIn } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { indexNow, site } from "@/platform/db/schema";
import { NAMED } from "./bots";
import { makeToken } from "./ingest";

const FOLDER = "echolot-logs";

/** A zip of a few small files. Every one is packed, and none is in a folder deeper than `FOLDER`. */
export function zipOf(files: Record<string, string>, at = new Date()): Buffer {
  const time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1);
  const day = ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  const [bodies, list]: [Buffer[], Buffer[]] = [[], []];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const [path, whole] = [Buffer.from(name), Buffer.from(text)];
    const packed = deflateRawSync(whole);
    // What both the head of a file and its line in the list at the end say: version 2.0, names in UTF-8, deflate.
    const about = Buffer.alloc(26);
    for (const [index, value] of [20, 0x0800, 8, time, day].entries()) about.writeUInt16LE(value, index * 2);
    for (const [index, value] of [crc32(whole), packed.length, whole.length].entries()) about.writeUInt32LE(value, 10 + index * 4);
    about.writeUInt16LE(path.length, 22);
    const line = Buffer.alloc(14);
    line.writeUInt32LE(offset, 10);
    const body = Buffer.concat([Buffer.from("PK\x03\x04"), about, path, packed]);
    bodies.push(body);
    list.push(Buffer.from("PK\x01\x02"), Buffer.from([20, 0]), about, line, path);
    offset += body.length;
  }
  const count = bodies.length;
  const end = Buffer.alloc(18);
  end.writeUInt16LE(count, 4);
  end.writeUInt16LE(count, 6);
  end.writeUInt32LE(Buffer.concat(list).length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...bodies, ...list, Buffer.from("PK\x05\x06"), end]);
}

/** Text of PHP in single quotes, in which only these two signs mean anything. */
const quoted = (text: string) => `'${text.replace(/[\\']/g, "\\$&")}'`;

/** The files of the plugin (plugins/wordpress), without a connection. */
async function pluginFiles() {
  const from = join(process.cwd(), "plugins/wordpress");
  const { version } = JSON.parse(await readFile(join(process.cwd(), "package.json"), "utf8")) as { version: string };
  const names = (await readdir(from)).filter((name) => /\.(php|txt)$/.test(name)).sort();
  return Promise.all(names.map(async (name) => [`${FOLDER}/${name}`, (await readFile(join(from, name), "utf8")).replaceAll("0.0.0", version)] as const));
}

type Connection = { url: string; token: string; key: string; hosts: string[]; path: string };
const configOf = ({ url, token, key, hosts, path }: Connection) => `<?php
// Made by Echolot for one website. The token is a secret: do not give this file to anybody.
defined( 'ABSPATH' ) || exit;

return array(
	'url'   => ${quoted(url)},
	'token' => ${quoted(token)},
	'key'   => ${quoted(key)},
	'hosts' => array( ${hosts.map(quoted).join(", ")} ),
	'path'  => ${quoted(path)},
	'bots'  => ${quoted(`~${NAMED.source}~`)},
);
`;

/** The plugin with a new token. The one before stops working, and the zip is kept nowhere. */
export async function makePlugin(siteId: string, by: SignedIn): Promise<Result<{ name: string; zip: string }>> {
  // Read first: a token that nobody gets would end the one that works.
  const files = await pluginFiles();
  const made = await makeToken(siteId, "wordpress", by);
  if (!made.ok) return made;
  // The key is public, and with the plugin its file is there before anybody asks for it.
  await db.insert(indexNow).values({ siteId, key: randomBytes(16).toString("hex") }).onConflictDoNothing();
  const [about] = await db.select().from(site).innerJoin(indexNow, eq(indexNow.siteId, site.id)).where(eq(site.id, siteId));
  if (!about) return { ok: false, error: "site_gone" };
  const config = configOf({
    url: new URL("/api/ingest/logs", process.env.BETTER_AUTH_URL).href,
    token: made.token,
    key: about.indexnow.key,
    hosts: [...new Set(ownOf(about.site).map(({ host }) => host.replace(/:\d+$/, "")))],
    path: about.site.basePath,
  });
  return { ok: true, name: `echolot-logs-${about.site.host.replace(/[^\w.-]/g, "-")}.zip`, zip: zipOf({ ...Object.fromEntries(files), [`${FOLDER}/config.php`]: config }).toString("base64") };
}
