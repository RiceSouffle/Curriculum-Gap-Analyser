import { afterEach, expect, it, vi } from "vitest";
import { citySuggestions, jobSource, searchUSJobs } from "./thejobsapi";
import { analyzeGap } from "./analysis";

const listing = {
  title: "Engineer", organization: "Example", description_text: "Build APIs with Python.",
  url: "https://example.org/job", remote: false,
  locations: [{ city: "Portland", state: "ME", label: "Portland, ME" }],
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps the bundled corpus and JSearch defaults even if a key is present", () => {
  vi.stubEnv("THEJOBSAPI_MODE", "").stubEnv("THEJOBSAPI_KEY", "unused").stubEnv("RAPIDAPI_KEY", "");
  expect(jobSource()).toBe("demo");
  vi.stubEnv("RAPIDAPI_KEY", "configured");
  expect(jobSource()).toBe("jsearch");
});

it("shares one keyless snapshot across pages, suggestions and analysis until refresh", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T12:00Z"));
  vi.stubEnv("THEJOBSAPI_MODE", "sample").stubEnv("THEJOBSAPI_KEY", "unused")
    .stubEnv("RAPIDAPI_KEY", "unused").stubEnv("ANTHROPIC_API_KEY", "");
  const sample = { size: 2, next_refresh_at: "2026-01-02T00:00Z" };
  const other = { ...listing, remote: true, locations: [{ city: "Portland", state: "OR", label: "Portland, OR" }] };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ sample, jobs: [listing], next_cursor: "a+b" }))
    .mockResolvedValueOnce(Response.json({ sample, jobs: [other] }))
    .mockResolvedValueOnce(Response.json({ sample: { size: 0, next_refresh_at: "2026-01-03T00:00Z" }, jobs: [] }));
  vi.stubGlobal("fetch", fetch);

  const [cities, jobs] = await Promise.all([citySuggestions(jobSource()), searchUSJobs("eng", "Portland, OR")]);
  expect(cities).toEqual(["Portland, ME", "Portland, OR"]);
  expect(jobs).toEqual([{ title: "Engineer", company: "Example", location: "Portland, OR",
    description: listing.description_text, url: listing.url }]);
  expect(await searchUSJobs("eng", "Remote")).toEqual(jobs);
  expect(await searchUSJobs("eng", "Portland")).toHaveLength(2);
  expect(await searchUSJobs("nurse", "")).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1][0]).toContain("/demo/jobs?limit=100&cursor=a%2Bb");
  for (const [, options] of fetch.mock.calls) expect(options.headers).toEqual({});
  const analysis = await analyzeGap({ curriculumText: "Python", jobPostings: jobs });
  expect(analysis.meta).toMatchObject({ mode: "demo", jobSource: "thejobsapi-sample" });

  vi.setSystemTime(new Date(sample.next_refresh_at));
  expect(await citySuggestions(jobSource())).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("requires explicit account access and only bills a submitted search", async () => {
  vi.stubEnv("THEJOBSAPI_MODE", "live").stubEnv("THEJOBSAPI_KEY", "");
  const fetch = vi.fn().mockResolvedValue(Response.json({ jobs: [listing, { ...listing, description_text: "" }] }));
  vi.stubGlobal("fetch", fetch);
  await expect(searchUSJobs("Engineer", "")).rejects.toThrow("THEJOBSAPI_KEY");
  vi.stubEnv("THEJOBSAPI_KEY", "test-key");
  await citySuggestions(jobSource());
  expect(fetch).not.toHaveBeenCalled();
  expect(await searchUSJobs("Engineer", "Portland, ME")).toHaveLength(1);
  const [url, options] = fetch.mock.calls[0];
  expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
    country: "US", title: "Engineer", city: "Portland, ME", description: "text", limit: "10",
  });
  expect(options.headers).toEqual({ Authorization: "Bearer test-key" });
});

it("does not expose the upstream error body or retry against another provider", async () => {
  vi.stubEnv("THEJOBSAPI_MODE", "live").stubEnv("THEJOBSAPI_KEY", "test-key");
  const fetch = vi.fn().mockResolvedValue(new Response("private details", { status: 429 }));
  vi.stubGlobal("fetch", fetch);
  await expect(searchUSJobs("Engineer", "Remote")).rejects.toThrow(/^The Jobs API search failed \(429\)\.$/);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toContain("remote=true");
});
