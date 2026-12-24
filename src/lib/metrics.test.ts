import { expect, it } from "vitest";
import { money } from "./metrics";

const format = { number: (value: number, options: Intl.NumberFormatOptions) => value.toLocaleString("en-US", options) };

it.each([[0, "$0.00"], [0.00004, "< $0.0001"], [0.0001, "$0.0001"], [12.5, "$12.50"]])("the amount %d reads %s", (amount, text) => expect(money(format, amount)).toBe(text));
