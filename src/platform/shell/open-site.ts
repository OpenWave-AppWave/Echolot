"use client";

import { createContext } from "react";

/** The name of the open site, for what is drawn in the browser alone. */
export const OpenSite = createContext<string | undefined>(undefined);
