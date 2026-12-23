import { randomBytes } from "node:crypto";
import { createSite, expect, measure, sql, test, worker } from "./fixtures";

test("a worker killed in the middle of a step loses nothing and repeats nothing", async () => {
  test.setTimeout(180_000);
  const prefix = `e2e-kill-${randomBytes(4).toString("hex")}`;
  // Four at once, each cut at another moment.
  const hosts = [1, 2, 3, 4].map((n) => `${prefix}-${n}.example`);
  const ours = `site_id in (select id from site where host like '${prefix}-%')`;
  const count = (query: string) => Number(sql(`select count(*) from ${query}`));
  try {
    for (const host of hosts) {
      createSite(host);
      measure(host);
    }
    expect(() => measure(hosts[3])).toThrow(/already under way/);
    await expect.poll(() => count(`run_event where type = 'result_stored' and ${ours}`), { intervals: [100] }).toBeGreaterThanOrEqual(8);
    worker("kill", "-s", "KILL");
    expect(count(`run where status = 'running' and ${ours}`)).toBeGreaterThan(0);
    worker("start");
    await expect.poll(() => count(`run where status = 'done' and ${ours}`), { timeout: 120_000, intervals: [1000] }).toBe(4);
    // 3 + 6 + 2 units in each run.
    expect(count(`run_event where type = 'result_stored' and ${ours}`)).toBe(44);
    expect(count(`(select distinct run_step_id, unit from run_event where type = 'result_stored' and ${ours}) stored`)).toBe(44);
    expect(count(`run_event where type = 'run_finished' and ${ours}`)).toBe(4);
    expect(sql(`select distinct s.done = s.total from run_step s join run r on r.id = s.run_id where ${ours}`)).toBe("t");
  } finally {
    worker("start");
    sql(`delete from site where host like '${prefix}-%'`);
  }
});
