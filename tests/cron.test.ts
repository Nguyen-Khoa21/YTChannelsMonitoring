import { afterEach, beforeEach, expect, it, vi } from "vitest";

const jobs = vi.hoisted(() => ({ save: vi.fn(), instagram: vi.fn() }));
vi.mock(import("@/lib/service"), async (importOriginal) => ({
  ...(await importOriginal()),
  saveDailySnapshots: jobs.save,
}));
vi.mock("@/lib/instagram/live", () => ({
  getInstagramService: async () => ({ runDaily: jobs.instagram }),
  workDeadline: () => 0,
}));

import { GET } from "@/app/api/cron/route";

const run = () => GET(new Request("http://localhost/api/cron", { headers: { authorization: "Bearer secret" } }));

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "secret");
  vi.spyOn(console, "error").mockImplementation(() => {});
  jobs.save.mockReset().mockResolvedValue(3);
  jobs.instagram.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("runs the Instagram work even when saving the counts fails", async () => {
  jobs.save.mockRejectedValue(new Error("YouTube is down"));
  expect((await run()).status).toBeGreaterThanOrEqual(500);
  expect(jobs.instagram).toHaveBeenCalledTimes(1);
});

it("saves the counts even when the Instagram work fails", async () => {
  jobs.instagram.mockRejectedValue(new Error("Instagram is down"));
  await run();
  expect(jobs.save).toHaveBeenCalledTimes(1);
});
