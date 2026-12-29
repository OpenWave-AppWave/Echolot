// The whole browser suite on the built app, on three stacks at the same time, each with its own ports and an empty database
// (compose.e2e.yaml). A stack that is free takes the next part. `node e2e/run.mjs google logs` runs only those specs.
import { execFileSync, spawn } from "node:child_process";
import { createWriteStream, mkdirSync, rmSync } from "node:fs";

const STACKS = 3;
/** What may run beside others on one stack is one part; every other spec changes the whole instance and is a part of its own. The longest first. */
const PARTS = [["--project=app"], ..."rounds score positions google chain changes content outside analysis restarts setup answers audit bing logs tools recognition questions guides listing keywords articles mail".split(" ").map((name) => [`${name}.spec.ts`])];
/** It measures time, so it runs once everything else is quiet. */
const SPEED = "speed.spec.ts";
const LOGS = "e2e/logs";

const asked = process.argv.slice(2);
const parts = asked.length ? asked.map((name) => [`${name}.spec.ts`]) : PARTS;
rmSync(LOGS, { recursive: true, force: true });
mkdirSync(LOGS, { recursive: true });

const environment = (stack) => {
  const url = `http://localhost:${3104 + stack}`;
  return {
    ...process.env, CI: "true", BETTER_AUTH_URL: url, BASE_URL: url,
    COMPOSE_FILE: "compose.yaml:compose.dev.yaml:compose.e2e.yaml", COMPOSE_PROJECT_NAME: `echolot-e2e-${stack}`,
    E2E_PORT: 3104 + stack, E2E_DB_PORT: 5536 + stack, E2E_MAIL_PORT: 4096 + stack, E2E_FAKE_PORT: 3109 + stack,
  };
};
/** Runs a command and says whether it went well. */
const run = (stack, log, command, args) =>
  new Promise((resolve) => {
    const file = createWriteStream(`${LOGS}/${log}.txt`, { flags: "a" });
    const child = spawn(command, args, { env: environment(stack), stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr]) stream.pipe(file, { end: false });
    child.on("close", (code) => file.end(() => resolve(code === 0)));
  });
const compose = (stack, ...args) => run(stack, `stack-${stack}`, "docker", ["compose", ...args]);

const failed = [];
async function play(stack, part) {
  const [name, started] = [part[0].replace(/^--project=|\.spec\.ts$/g, ""), Date.now()];
  const isGood = await run(stack, name, "npx", ["playwright", "test", "-c", "e2e/playwright.config.ts", "--no-deps", "--reporter=list", `--output=e2e/results/${name}`, ...part]);
  if (!isGood) failed.push(name);
  console.log(`${isGood ? "passed" : "FAILED"} ${name} in ${Math.round((Date.now() - started) / 1000)} s (${LOGS}/${name}.txt)`);
}

const stacks = [...Array(Math.min(STACKS, parts.length)).keys()];
const waiting = [...parts];
const stop = () => Promise.all(stacks.map((stack) => compose(stack, "down", "--timeout", "5")));
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop().then(() => process.exit(1)));

execFileSync("docker", ["compose", "build", "web", "worker"], { env: { ...process.env, COMPOSE_FILE: "compose.yaml:compose.dev.yaml", COMPOSE_PROJECT_NAME: "echolot" }, stdio: "inherit" });
try {
  await Promise.all(stacks.map(async (stack) => {
    if (!(await compose(stack, "up", "-d", "--no-build", "--wait"))) return failed.push(`stack ${stack}`);
    while (waiting.length) await play(stack, waiting.shift());
  }));
  // A stack that did not start leaves its part to the others; without any, nothing was tested.
  if (waiting.length) failed.push(...waiting.map(([name]) => name));
  if (!asked.length) await play(0, [SPEED]);
} finally {
  await stop();
}
console.log(failed.length ? `Failed: ${failed.join(", ")}` : "All passed");
process.exitCode = failed.length ? 1 : 0;
