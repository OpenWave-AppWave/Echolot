import { dayIn } from "@/lib/days";
import type { Own } from "@/lib/own-address";
import { type Line, LONGEST_LINE, parseLine, writeLine } from "./parse";
import { type Hit, sift, SKIPS } from "./sift";

// Reads a log in the browser, however large, a piece at a time. Only lines of bots leave the computer, already cleaned.

/** What one request carries, under the limits of the server. */
export type Part = { days: string[]; until: string; lines: string[] };
export const MOST_LINES = 5000;
const PART_BYTES = 900_000;
/** From so many lines it is clear whether the format is known, and whether the log says who asked. */
const TRIED = 200;
const TRIED_FOR_AGENT = 20_000;
const SHOWN = 3;

export type Problem = "unknown" | "no_agent" | "not_text" | "archive" | "broken" | "no_access" | "empty";
export class FileProblem extends Error {
  constructor(readonly code: Problem, readonly sample: string[] = []) {
    super(code);
  }
}
/** `hostless`: lines that name no website, taken for this one's. */
export type Counts = { read: number; bots: number; hostless: number } & Record<(typeof SKIPS)[number], number>;

/** The lines of a stream in groups. One longer than any real line comes as null and is never held whole. */
async function* linesOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<(string | null)[]> {
  const [reader, decoder] = [stream.getReader(), new TextDecoder()];
  let [rest, isTooLong] = ["", false];
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new FileProblem("broken");
    });
    const parts = (rest + (done ? decoder.decode() : decoder.decode(value, { stream: true }))).split("\n");
    rest = parts.pop()!;
    const lines = parts.map((one, i) => ((i === 0 && isTooLong) || one.length > LONGEST_LINE ? null : one));
    if (parts.length) isTooLong = false;
    if (rest.length > LONGEST_LINE) [rest, isTooLong] = ["", true];
    if (done && (rest || isTooLong)) lines.push(isTooLong ? null : rest);
    if (lines.length) yield lines;
    if (done) return;
  }
}

/** The text of a file, unpacked when it is gzip, by its first bytes and not by its name. */
async function open(file: Blob, onRead: (bytes: number) => void): Promise<ReadableStream<Uint8Array>> {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer().catch(() => {
    // A dropped folder, or a file that is gone.
    throw new FileProblem("no_access");
  }));
  const starts = (...bytes: number[]) => bytes.every((byte, i) => head[i] === byte);
  const counted = file.stream().pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(chunk, out) {
      onRead(chunk.length);
      out.enqueue(chunk);
    },
  }));
  if (starts(0x1f, 0x8b)) return counted.pipeThrough(new DecompressionStream("gzip"));
  // zip, bzip2, xz, zstd.
  if (starts(0x50, 0x4b) || starts(0x42, 0x5a, 0x68) || starts(0xfd, 0x37, 0x7a) || starts(0x28, 0xb5, 0x2f, 0xfd)) throw new FileProblem("archive");
  if (head.includes(0)) throw new FileProblem("not_text");
  return counted;
}

/**
 * Gives the visits of bots in a file to `send`, a part at a time. A format it does not know is refused before anything is sent.
 * `onRead` is told the bytes of each piece as it is read.
 */
export async function readLog(file: Blob, { own, zone, now = new Date(), send, onRead = () => {} }: { own: Own; zone: string; now?: Date; send: (part: Part) => Promise<void>; onRead?: (bytes: number) => void }): Promise<Counts> {
  const counts: Counts = { read: 0, bots: 0, hostless: 0, nameless: 0, elsewhere: 0, future: 0, old: 0, unreadable: 0 };
  const sample: string[] = [];
  let [known, hasAgent, until] = [0, false, 0];
  let part: Part = { days: [], until: "", lines: [] };
  let bytes = 0;
  const encoder = new TextEncoder();
  // Asking for the day of every line is slow, and no zone changes its day inside a quarter of an hour.
  const [days, quarters] = [new Set<string>(), new Map<number, string>()];
  const dayOf = (at: number) => {
    const quarter = Math.floor(at / 900_000);
    if (!quarters.has(quarter)) quarters.set(quarter, dayIn(new Date(at), zone));
    return quarters.get(quarter)!;
  };
  const flush = async () => {
    if (!part.days.length && !part.lines.length) return;
    await send({ ...part, until: new Date(until).toISOString() });
    [part, bytes] = [{ days: [], until: "", lines: [] }, 0];
  };
  const take = (line: Line) => {
    known++;
    hasAgent ||= line.agent !== null;
    const found = sift(line, own, now);
    if (found.covers) {
      until = Math.max(until, line.at);
      const day = dayOf(line.at);
      if (!days.has(day)) part.days.push(day);
      days.add(day);
    }
    if ("skip" in found && found.skip !== "person") return void counts[found.skip]++;
    if (line.host === null) counts.hostless++;
    if ("skip" in found) return;
    counts.bots++;
    const text = writeLine(found.hit satisfies Hit);
    part.lines.push(text);
    bytes += encoder.encode(JSON.stringify(text)).length + 1;
  };
  const checkFormat = () => {
    if (!known) throw new FileProblem("unknown", sample);
    if (!hasAgent) throw new FileProblem("no_agent");
  };
  try {
    let rested = Date.now();
    for await (const lines of linesOf(await open(file, onRead))) {
      for (const one of lines) {
        const text = one?.trim();
        if (text === "") continue;
        counts.read++;
        if (text && sample.length < SHOWN) sample.push(text.slice(0, 300));
        const line = text ? parseLine(text) : null;
        if (line) take(line);
        else counts.unreadable++;
        if ((counts.read === TRIED && !known) || (known === TRIED_FOR_AGENT && !hasAgent)) checkFormat();
        if (part.lines.length >= MOST_LINES || bytes >= PART_BYTES) await flush();
      }
      // The page stays alive while a large file is read.
      if (Date.now() - rested > 100) {
        await new Promise((next) => setTimeout(next));
        rested = Date.now();
      }
    }
  } catch (error) {
    // What was read of a broken file is as good as the rest.
    if (error instanceof FileProblem && error.code === "broken" && known && hasAgent) await flush();
    throw error;
  }
  if (!counts.read) throw new FileProblem("empty");
  checkFormat();
  await flush();
  return counts;
}
