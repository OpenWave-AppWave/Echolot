// What the worker may use: no React and no Next.js in here.
import { watchGoogle } from "./access";
import { checkVisits } from "./visit-test";

/** The hourly look: access that was asked for or lost, and the test visits that wait. */
export async function hourlyGoogle() {
  await watchGoogle();
  await checkVisits();
}
export { GOOGLE_STEPS } from "./steps";
export { pageTraffic } from "./traffic";
