import { z } from "zod";

type Json = { [key: string]: unknown };

/** What every provider of a strict schema understands. */
const KEPT = new Set(["type", "properties", "required", "additionalProperties", "items", "enum", "const", "anyOf", "description"]);
/** Refused by some of them, so left out here: the answer is parsed with the zod schema, which still checks them. */
const CHECKED_LATER = new Set(["$schema", "minLength", "maxLength", "pattern", "format", "contentEncoding", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minItems", "maxItems", "uniqueItems", "default"]);

function strict(node: Json, at: string): Json {
  const unknown = Object.keys(node).find((key) => !KEPT.has(key) && !CHECKED_LATER.has(key));
  if (unknown) throw new Error(`the schema cannot be strict: ${unknown} at ${at}`);
  const out: Json = Object.fromEntries(Object.entries(node).filter(([key]) => KEPT.has(key)));
  if (node.type === "object") {
    const properties = (node.properties ?? {}) as Record<string, Json>;
    const names = Object.keys(properties);
    if (typeof node.additionalProperties === "object") throw new Error(`the schema cannot be strict: free names at ${at}`);
    const missing = names.find((name) => !((node.required ?? []) as string[]).includes(name));
    if (missing) throw new Error(`the schema cannot be strict: ${missing} at ${at} may be left out; let it be null instead`);
    Object.assign(out, { properties: Object.fromEntries(names.map((name) => [name, strict(properties[name], `${at}.${name}`)])), required: names, additionalProperties: false });
  }
  if (node.items) out.items = strict(node.items as Json, `${at}[]`);
  if (node.anyOf) out.anyOf = (node.anyOf as Json[]).map((one) => strict(one, at));
  return out;
}

/** The schema as the provider gets it. One that cannot be strict is our mistake and is found before anything is sent. */
export function strictSchema(schema: z.ZodType): Json {
  const json = z.toJSONSchema(schema, { io: "input" }) as Json;
  if (json.type !== "object") throw new Error("the schema cannot be strict: its root is not an object");
  return strict(json, "result");
}
