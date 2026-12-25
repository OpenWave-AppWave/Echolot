import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// The lists of bot addresses, invented from the networks kept for documentation. It runs inside a test, or in the service of
// compose.dev.yaml, so it uses nothing but Node.js.

/** Every bot of the fake comes from here. */
export const BOT_NETWORK = "192.0.2.0/24";
type Behaviour = { /** What it answers with instead of 200. */ status?: number; /** The whole answer, instead of the list. */ text?: string; ranges?: string[] };

export function fakeBotAddresses() {
  let behaviour: Behaviour = {};
  let asked: string[] = [];
  const control = ({ reset, ...next }: Behaviour & { reset?: boolean }) => {
    if (reset) asked = [];
    behaviour = { ...(reset ? {} : behaviour), ...next };
  };
  function handle(request: IncomingMessage, response: ServerResponse, text: string) {
    const name = new URL(request.url ?? "/", "http://fake").pathname.replace(/^\/bot-addresses\//, "");
    if (name === "control") {
      control(JSON.parse(text) as Behaviour);
      return void response.writeHead(200).end("{}");
    }
    asked.push(name);
    const prefixes = (behaviour.ranges ?? [BOT_NETWORK, "2001:db8:b07::/48"]).map((one) => ({ [one.includes(":") ? "ipv6Prefix" : "ipv4Prefix"]: one }));
    response.writeHead(behaviour.status ?? 200, { "content-type": "application/json" }).end(behaviour.text ?? JSON.stringify({ creationTime: "2026-12-01T02:00:07.123456", prefixes }));
  }
  return { handle, control, asked: () => asked };
}

export async function startFakeBotAddresses() {
  const fake = fakeBotAddresses();
  const server = createServer((request, response) => fake.handle(request, response, ""));
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    control: fake.control,
    get asked() {
      return fake.asked();
    },
    close: () => new Promise<void>((closed) => (server.closeAllConnections(), server.close(() => closed()))),
  };
}
