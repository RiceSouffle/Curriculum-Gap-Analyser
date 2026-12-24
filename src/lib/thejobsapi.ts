import type { AnalysisMeta, JobPosting } from "@/types";
import { hasRapidApiKey } from "@/lib/demo";

type Source = AnalysisMeta["jobSource"];

// Search and analysis must agree, even when multiple keys are configured.
export function jobSource(): Source {
  const mode = process.env.THEJOBSAPI_MODE?.trim();
  if (mode === "sample") return "thejobsapi-sample";
  if (mode === "live") {
    liveKey();
    return "thejobsapi";
  }
  if (mode) throw new Error("Set THEJOBSAPI_MODE to sample or live, or leave it blank.");
  return hasRapidApiKey() ? "jsearch" : "demo";
}

function liveKey() {
  const key = process.env.THEJOBSAPI_KEY?.trim();
  if (!key) throw new Error("Set THEJOBSAPI_KEY for live search.");
  return key;
}

interface Listing {
  title: string;
  organization: string;
  locations: { city?: string; state?: string; label?: string }[];
  remote: boolean;
  description_text?: string;
  url?: string;
}

interface Page {
  jobs: Listing[];
  next_cursor?: string;
  sample?: { size: number; next_refresh_at: string };
}

async function page(params: URLSearchParams, key?: string): Promise<Page> {
  const path = key ? "jobs" : "demo/jobs";
  const res = await fetch(`https://api.thejobsapi.com/v1/${path}?${params}`, {
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`The Jobs API search failed (${res.status}).`);
  const data = await res.json();
  if (!Array.isArray(data?.jobs)) throw new Error("Invalid response from The Jobs API.");
  return data;
}

// The sample has no city filter. Read it once per server process and use the
// same daily snapshot for suggestions and matching, including namesake cities.
async function loadSample() {
  const params = new URLSearchParams({ limit: "100" });
  const jobs: Listing[] = [];
  let expires = 0;
  while (true) {
    const { jobs: batch, sample, next_cursor } = await page(params);
    if (!sample || !Number.isFinite(sample.size)) throw new Error("Missing sample metadata.");
    const refresh = Date.parse(sample.next_refresh_at);
    if (!Number.isFinite(refresh) || (jobs.length && refresh !== expires)) throw new Error("Sample refreshed. Please search again.");
    expires = refresh;
    jobs.push(...batch);
    if (!next_cursor || !batch.length || jobs.length >= sample.size) break;
    params.set("cursor", next_cursor);
  }
  return { jobs, expires };
}

let cached: Awaited<ReturnType<typeof loadSample>> | undefined;
let pending: ReturnType<typeof loadSample> | undefined;
async function sampleJobs() {
  if (cached && cached.expires > Date.now()) return cached.jobs;
  pending ??= loadSample().then(snapshot => {
    cached = snapshot;
    return snapshot;
  }).finally(() => {
    pending = undefined;
  });
  return (await pending).jobs;
}

export async function citySuggestions(source: Source) {
  if (source === "thejobsapi") {
    // Never issue a metered request for autocomplete.
    return [
      "Atlanta, GA", "Austin, TX", "Boston, MA", "Chicago, IL", "Dallas, TX",
      "Denver, CO", "Houston, TX", "Los Angeles, CA", "Miami, FL", "New York, NY",
      "Philadelphia, PA", "Phoenix, AZ", "Portland, ME", "Portland, OR",
      "San Francisco, CA", "Seattle, WA", "Washington, DC",
    ];
  }
  if (source !== "thejobsapi-sample") return [];
  const cities = (await sampleJobs()).flatMap(job => job.locations
    .filter(loc => loc.city && loc.state)
    .map(loc => `${loc.city}, ${loc.state}`));
  return [...new Set(cities)].sort();
}

export async function searchUSJobs(query: string, location: string): Promise<JobPosting[]> {
  const place = location.trim().toLowerCase();
  let results: Listing[];
  if (jobSource() === "thejobsapi") {
    const params = new URLSearchParams({ country: "US", title: query.trim(), description: "text", limit: "10" });
    if (place === "remote") params.set("remote", "true");
    else if (place) params.set("city", location.trim());
    results = (await page(params, liveKey())).jobs;
  } else {
    const title = query.trim().toLowerCase();
    results = (await sampleJobs()).filter(job => {
      if (!job.title.toLowerCase().includes(title)) return false;
      if (!place || place === "remote") return !place || job.remote;
      return job.locations.some(({ city, state }) =>
        city?.toLowerCase() === place || `${city}, ${state}`.toLowerCase() === place);
    });
  }

  return results.filter(job => job.description_text?.trim()).slice(0, 10).map(job => ({
    title: job.title,
    company: job.organization || "Unknown",
    location: job.locations.map(loc => loc.label).filter(Boolean).join(" / ") || (job.remote ? "Remote" : "US"),
    description: job.description_text!,
    url: job.url?.startsWith("https://") ? job.url : undefined,
  }));
}
