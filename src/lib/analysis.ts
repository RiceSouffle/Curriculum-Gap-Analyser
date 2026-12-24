import { AnalysisResult, JobPosting, Skill } from "@/types";
import { analyze } from "@/lib/skills/engine";
import { extractCurriculumSkillsLLM } from "@/lib/skills/llm-extract";
import { hasAnthropicKey } from "@/lib/demo";
import { jobSource as getJobSource } from "@/lib/thejobsapi";

export interface AnalyzeGapOptions {
  curriculumText: string;
  jobPostings: JobPosting[];
}

/**
 * Top-level analysis orchestrator — the hybrid pipeline in one place.
 *
 * Curriculum skills come from Claude when a key is configured (better recall on messy,
 * prose-heavy syllabi) and from the deterministic taxonomy extractor otherwise. Either
 * way, demand aggregation, matching, scoring, and the roadmap are computed by the
 * deterministic {@link analyze} engine — so the numbers are reproducible and every
 * result carries provenance the UI can surface.
 */
export async function analyzeGap(
  options: AnalyzeGapOptions,
): Promise<AnalysisResult> {
  const { curriculumText, jobPostings } = options;

  let curriculumSkills: Skill[] | undefined;
  let extractor: "llm" | "deterministic" = "deterministic";

  if (hasAnthropicKey()) {
    try {
      const llmSkills = await extractCurriculumSkillsLLM(curriculumText);
      // Only claim the "llm" label if the model actually produced skills — an empty
      // result means analyze() will fall back to the deterministic extractor, so the
      // provenance must reflect that.
      if (llmSkills.length > 0) {
        curriculumSkills = llmSkills;
        extractor = "llm";
      }
    } catch {
      // The LLM is an enhancement, never a hard dependency: on any failure we
      // fall through to the deterministic extractor inside analyze().
      curriculumSkills = undefined;
      extractor = "deterministic";
    }
  }

  const jobSource = getJobSource();

  return analyze({
    curriculumText,
    curriculumSkills,
    jobPostings,
    meta: {
      mode: jobSource === "jsearch" || jobSource === "thejobsapi" ? "live" : "demo",
      extractor,
      jobSource,
    },
  });
}
