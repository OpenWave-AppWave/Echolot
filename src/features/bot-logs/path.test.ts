import { expect, it } from "vitest";
import { proposedPath } from "./path";

it.each([
  ["a host without a server to log in to", { platform: "nextjs", server: "Vercel", sender: null }, "app"],
  ["the same behind another name", { platform: null, server: "Netlify Edge", sender: null }, "app"],
  ["WordPress", { platform: "wordpress", server: "nginx", sender: null }, "wordpress"],
  ["Next.js on a server of its own", { platform: "nextjs", server: "nginx", sender: null }, "server"],
  ["nothing known", { platform: null, server: null, sender: null }, "server"],
  ["what sends already stays", { platform: "wordpress", server: "Vercel", sender: "server" }, "server"],
  ["an app that sends already stays", { platform: "wordpress", server: null, sender: "app" }, "app"],
] as const)("[F9.3] the card proposes one way: %s", (_, known, way) => expect(proposedPath(known)).toBe(way));
