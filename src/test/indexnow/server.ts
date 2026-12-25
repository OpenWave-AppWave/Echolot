import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// A fake IndexNow. It runs inside a test, or in the service of compose.dev.yaml, so it uses nothing but Node.js.

type Behaviour = { /** What it answers with instead of 200. */ status?: number; /** It takes the message and never answers. */ silent?: boolean; /** The connection breaks after the message was taken. */ breaks?: boolean; text?: string };

export function fakeIndexNow() {
  let behaviour: Behaviour = {};
  let asked: { path: string; body: unknown }[] = [];
  const control = ({ reset, ...next }: Behaviour & { reset?: boolean }) => {
    if (reset) asked = [];
    behaviour = { ...(reset ? {} : behaviour), ...next };
  };
  function handle(request: IncomingMessage, response: ServerResponse, text: string) {
    const json = (body: unknown) => void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    const path = new URL(request.url ?? "/", "http://fake").pathname.replace(/^\/indexnow(?=\/)/, "");
    if (path === "/control") {
      control(JSON.parse(text) as Behaviour);
      return json({ ok: true });
    }
    if (path === "/log") return json(asked);
    asked.push({ path: `${request.method} ${path}`, body: JSON.parse(text) });
    if (behaviour.silent) return;
    if (behaviour.breaks) return void request.socket.destroy();
    // Its real answers mostly have no body.
    response.writeHead(behaviour.status ?? 200).end(behaviour.text);
  }
  return { handle, control, asked: () => asked };
}

export async function startFakeIndexNow() {
  const fake = fakeIndexNow();
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    fake.handle(request, response, Buffer.concat(chunks).toString("utf8"));
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    control: fake.control,
    /** Every request with what it said. */
    get asked() {
      return fake.asked();
    },
    close: () => new Promise<void>((closed) => (server.closeAllConnections(), server.close(() => closed()))),
  };
}
