import { NextRequest, NextResponse } from "next/server";
import { searchJobs } from "@/lib/jobs";
import { searchDemoJobs } from "@/lib/demo";
import { citySuggestions, jobSource, searchUSJobs } from "@/lib/thejobsapi";

export async function GET() {
  try {
    const source = jobSource();
    return NextResponse.json({ source, cities: await citySuggestions(source) });
  } catch {
    return NextResponse.json({ error: "Job suggestions unavailable." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { query, location } = body;

    if (typeof query !== "string" || !query.trim()) {
      return NextResponse.json({ error: "Search query is required" }, { status: 400 });
    }

    if (location != null && typeof location !== "string") {
      return NextResponse.json({ error: "Invalid location" }, { status: 400 });
    }

    const source = jobSource();
    if (source === "thejobsapi" || source === "thejobsapi-sample") {
      const jobs = await searchUSJobs(query, location || "");
      return NextResponse.json({ jobs, count: jobs.length, source });
    }

    if (source === "jsearch") {
      const jobs = await searchJobs({ query, location: location || "", numPages: 1 });
      return NextResponse.json({ jobs, count: jobs.length, source: "jsearch" });
    }

    const jobs = searchDemoJobs(query, location || "");
    return NextResponse.json({ jobs, count: jobs.length, source: "demo" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to search jobs";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
