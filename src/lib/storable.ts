/** For `JSON.parse`: text written with escapes may hold signs that the database refuses, and what it belongs to would be lost with it. */
export const storable = (_: string, value: unknown) => (typeof value === "string" ? value.replaceAll("\0", "").toWellFormed() : value);
