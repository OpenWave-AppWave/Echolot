// Order matters: every browser names the older ones it follows.
const BROWSERS = [["Edg", "Edge"], ["OPR", "Opera"], ["Firefox", "Firefox"], ["FxiOS", "Firefox"], ["CriOS", "Chrome"], ["Chrome", "Chrome"], ["Safari", "Safari"]] as const;
const SYSTEMS = [["iPhone", "iPhone"], ["iPad", "iPad"], ["Android", "Android"], ["Windows", "Windows"], ["Mac OS X", "macOS"], ["Linux", "Linux"]] as const;

/** The browser and system a session says it runs in, or null: enough to recognise one's own. */
export function describeUserAgent(value: string | null): { browser: string; system: string } | null {
  const browser = BROWSERS.find(([mark]) => value?.includes(`${mark}/`))?.[1];
  const system = SYSTEMS.find(([mark]) => value?.includes(mark))?.[1];
  return browser && system ? { browser, system } : null;
}
