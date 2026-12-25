import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Invented websites that hold only the given files, by address without the scheme. Everything else is missing. */
export async function startFakeWebsite(files: Map<string, { status?: number; text?: string; location?: string }>) {
  const server = createServer((request, response) => {
    const { status = 200, text = "", location } = files.get(`${request.headers.host}${request.url}`) ?? { status: 404 };
    response.writeHead(status, location ? { location } : {}).end(text);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise((done) => server.close(done)) };
}
