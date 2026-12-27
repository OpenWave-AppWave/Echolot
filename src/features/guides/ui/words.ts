import { getLocale } from "next-intl/server";
import { TEXT as en } from "../text.en";
import { TEXT as pl } from "../text.pl";
import type { GuideKey } from "../types";

/** The words of a tutorial in the reader's language. */
export const textOf = async (guide: GuideKey) => ((await getLocale()) === "pl" ? pl : en)[guide];
