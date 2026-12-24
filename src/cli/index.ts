import { parseArgs } from "node:util";
import { z } from "zod";
import { createMemberAsOperator, memberName } from "@/features/accounts/server";
import { validateNewPassword } from "@/platform/auth/passwords";
import { db } from "@/platform/db/client";
import { ROLES } from "@/platform/db/schema";
import { checkEnvironment } from "@/platform/start";
import { measure } from "./measure";
import { model } from "./model";

const USAGE = `usage: create-member --email <email> --name <name> [--role admin|member] [--password-stdin]
       measure --site <address> --kind trial|cycle   (makes paid calls to providers)
       model check`;

function promptHidden(label: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) return reject(new Error("no terminal for the password prompt; use --password-stdin"));
    process.stdout.write(label);
    let value = "";
    const finish = (error?: Error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") return finish();
        if (char === "\u0003") return finish(new Error("cancelled"));
        value = char === "\u007f" || char === "\b" ? value.slice(0, -1) : value + char;
      }
    };
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function readPasswordFromStdin() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  return input.split(/\r?\n/)[0];
}

function refuse(message: string) {
  console.error(`${message}\n${USAGE}`);
  return 1;
}

async function main(): Promise<number> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { email: { type: "string" }, name: { type: "string" }, role: { type: "string" }, "password-stdin": { type: "boolean" }, site: { type: "string" }, kind: { type: "string" } },
  });
  if (positionals[0] === "measure") return measure(values, refuse);
  if (positionals[0] === "model") return model(positionals[1], refuse);
  if (positionals[0] !== "create-member") return refuse("unknown command");
  const email = z.email().max(254).safeParse(values.email?.trim());
  if (!email.success) return refuse("invalid email");
  const name = memberName.safeParse(values.name);
  if (!name.success) return refuse("invalid name");
  const role = z.enum(ROLES).optional().safeParse(values.role);
  if (!role.success) return refuse("invalid role");

  let password: string;
  if (values["password-stdin"]) {
    password = await readPasswordFromStdin();
  } else {
    password = await promptHidden("Password: ");
    if ((await promptHidden("Repeat password: ")) !== password) {
      console.error("passwords do not match");
      return 1;
    }
  }
  const passwordError = await validateNewPassword(password);
  if (passwordError) {
    console.error(passwordError.replaceAll("_", " "));
    return 1;
  }

  const result = await createMemberAsOperator({ email: email.data, name: name.data, password, role: role.data });
  if (!result.ok) {
    console.error("a member with this email already exists");
    return 2;
  }
  console.log(`${result.role} created: ${email.data.toLowerCase()}`);
  return 0;
}

checkEnvironment("worker");
try {
  process.exitCode = await main();
} catch (error) {
  // Drizzle query errors embed the query parameters (password hashes); print only the database's own message.
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  console.error(cause instanceof Error ? cause.message : "unexpected error");
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
