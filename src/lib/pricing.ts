// Versioned local pricing table. Rates are USD per million tokens, recorded
// from the public pricing page each entry links as its source; costs derived
// from them are API-equivalent estimates, not billed amounts (subscription
// plans don't meter per token). Update this table when providers change pricing —
// costs are computed at query time, so corrections apply retroactively.

import type { ModelUsage } from "./types";

export interface PricingEntry {
  model: string;
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
  cacheWritePerMTok: number;
  effectiveFrom: string;
  effectiveTo?: string;
  source: string;
}

const ANTHROPIC_SOURCE =
  "https://platform.claude.com/docs/en/about-claude/models/overview";
const OPENAI_SOURCE = "https://developers.openai.com/api/docs/pricing";
const ZAI_SOURCE = "https://docs.z.ai/guides/overview/pricing";

// Anthropic cache rates: 5-minute writes 1.25x input (the Claude Code
// default TTL); reads 0.1x input, except 0.025x on claude-fable-5-2
// and 0.05x on Claude Opus and Sonnet 5.5 and 5.6. OpenAI
// publishes an explicit cache-write rate for the gpt-5.6 and gpt-6 families
// (1.25x input); gpt-5.5 and earlier, like Z.ai, list no cache-write
// premium, so writes price as ordinary input there.
export const PRICING_TABLE: PricingEntry[] = [
  {
    model: "claude-fable-5-2",
    inputPerMTok: 8,
    outputPerMTok: 40,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 10,
    effectiveFrom: "2026-11-09",
    source: "https://platform.claude.com/docs/en/models/fable-5-2/overview",
  },
  {
    model: "claude-fable-5",
    inputPerMTok: 10,
    outputPerMTok: 50,
    cacheReadPerMTok: 1,
    cacheWritePerMTok: 12.5,
    effectiveFrom: "2026-06-01",
    source: ANTHROPIC_SOURCE,
  },
  {
    model: "claude-opus-5-6",
    inputPerMTok: 4,
    outputPerMTok: 20,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 5,
    effectiveFrom: "2026-12-21",
    source: "https://platform.claude.com/docs/en/models/opus-5-6/overview",
  },
  {
    model: "claude-opus-5-5",
    inputPerMTok: 4,
    outputPerMTok: 20,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 5,
    effectiveFrom: "2026-09-22",
    source: ANTHROPIC_SOURCE,
  },
  {
    model: "claude-opus-5",
    inputPerMTok: 5,
    outputPerMTok: 25,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 6.25,
    effectiveFrom: "2026-07-24",
    source: ANTHROPIC_SOURCE,
  },
  {
    model: "claude-opus-4-8",
    inputPerMTok: 5,
    outputPerMTok: 25,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 6.25,
    effectiveFrom: "2026-01-01",
    source: ANTHROPIC_SOURCE,
  },
  {
    model: "claude-opus-4-7",
    inputPerMTok: 5,
    outputPerMTok: 25,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 6.25,
    effectiveFrom: "2026-01-01",
    source: ANTHROPIC_SOURCE,
  },
  {
    model: "claude-opus-4-6",
    inputPerMTok: 5,
    outputPerMTok: 25,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 6.25,
    effectiveFrom: "2025-11-01",
    source: ANTHROPIC_SOURCE,
  },
  {
    model: "claude-sonnet-5-6",
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 2.5,
    effectiveFrom: "2026-12-21",
    source: "https://platform.claude.com/docs/en/models/sonnet-5-6/overview",
  },
  // The introductory $2/$10 rate was made permanent on 2026-08-10; the
  // planned 2026-09-01 increase to $3/$15 was cancelled and never billed.
  // Effective date inferred from the 12-month retirement floor (2027-09-28).
  {
    model: "claude-sonnet-5-5",
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 2.5,
    effectiveFrom: "2026-09-28",
    source: ANTHROPIC_SOURCE,
  },
  {
    model: "claude-sonnet-5",
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 2.5,
    effectiveFrom: "2026-04-01",
    source: ANTHROPIC_SOURCE,
  },
  {
    model: "claude-sonnet-4-6",
    inputPerMTok: 3,
    outputPerMTok: 15,
    cacheReadPerMTok: 0.3,
    cacheWritePerMTok: 3.75,
    effectiveFrom: "2025-11-01",
    source: ANTHROPIC_SOURCE,
  },
  {
    model: "claude-haiku-4-5",
    inputPerMTok: 1,
    outputPerMTok: 5,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 1.25,
    effectiveFrom: "2025-10-01",
    source: ANTHROPIC_SOURCE,
  },
  // Haiku 5.5 has higher per-request rates above 100K prompt tokens. Stored
  // session usage lacks request-level prompt lengths, so use its <=100K rates.
  {
    model: "claude-haiku-5-5",
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    cacheReadPerMTok: 0.01,
    cacheWritePerMTok: 0.125,
    effectiveFrom: "2026-10-07",
    source: "https://platform.claude.com/docs/en/models/haiku-5-5/overview",
  },
  // Standard short-context (<=272K input) and 30-minute cache-write rates.
  {
    model: "gpt-6.3-astra",
    inputPerMTok: 8,
    outputPerMTok: 40,
    cacheReadPerMTok: 0.4,
    cacheWritePerMTok: 10,
    effectiveFrom: "2026-12-11",
    source: "https://developers.openai.com/api/docs/models/gpt-6.3-astra",
  },
  {
    model: "gpt-6.2-astra",
    inputPerMTok: 8,
    outputPerMTok: 40,
    cacheReadPerMTok: 0.4,
    cacheWritePerMTok: 10,
    effectiveFrom: "2026-11-17",
    source: "https://developers.openai.com/api/docs/models/gpt-6.2-astra",
  },
  {
    model: "gpt-6.2-sol",
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 2.5,
    effectiveFrom: "2026-11-17",
    source: "https://developers.openai.com/api/docs/models/gpt-6.2-sol",
  },
  {
    model: "gpt-6.1-terra",
    inputPerMTok: 1,
    outputPerMTok: 5,
    cacheReadPerMTok: 0.05,
    cacheWritePerMTok: 1.25,
    effectiveFrom: "2026-10-26",
    source: "https://developers.openai.com/api/docs/models/gpt-6.1-terra",
  },
  {
    model: "gpt-6-astra",
    inputPerMTok: 10,
    outputPerMTok: 50,
    cacheReadPerMTok: 1,
    cacheWritePerMTok: 12.5,
    effectiveFrom: "2026-09-03",
    source: OPENAI_SOURCE,
  },
  // Standard short-context (<=272K input) rates; the date is the launch
  // reported by secondary sources (2026-09-29/30), not listed on the page.
  {
    model: "gpt-6.1-sol",
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 2.5,
    effectiveFrom: "2026-09-29",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-6-sol",
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 2.5,
    effectiveFrom: "2026-09-22",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-6-luna",
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    cacheReadPerMTok: 0.01,
    cacheWritePerMTok: 0.125,
    effectiveFrom: "2026-09-22",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5.6-sol",
    inputPerMTok: 5,
    outputPerMTok: 30,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 6.25,
    effectiveFrom: "2026-07-09",
    effectiveTo: "2026-08-20",
    source: OPENAI_SOURCE,
  },
  // Promotional cut announced 2026-08-21, available "at least through
  // 2026-11-21"; revisit once OpenAI announces what follows the promo.
  {
    model: "gpt-5.6-sol",
    inputPerMTok: 4,
    outputPerMTok: 20,
    cacheReadPerMTok: 0.4,
    cacheWritePerMTok: 5,
    effectiveFrom: "2026-08-21",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5.6-terra",
    inputPerMTok: 2.5,
    outputPerMTok: 15,
    cacheReadPerMTok: 0.25,
    cacheWritePerMTok: 3.125,
    effectiveFrom: "2026-07-09",
    effectiveTo: "2026-07-29",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5.6-terra",
    inputPerMTok: 2,
    outputPerMTok: 12,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 2.5,
    effectiveFrom: "2026-07-30",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5.6-luna",
    inputPerMTok: 1,
    outputPerMTok: 6,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 1.25,
    effectiveFrom: "2026-07-09",
    effectiveTo: "2026-07-29",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5.6-luna",
    inputPerMTok: 0.2,
    outputPerMTok: 1.2,
    cacheReadPerMTok: 0.02,
    cacheWritePerMTok: 0.25,
    effectiveFrom: "2026-07-30",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5.5",
    inputPerMTok: 5,
    outputPerMTok: 30,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 5,
    effectiveFrom: "2026-04-24",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5.5-pro",
    inputPerMTok: 30,
    outputPerMTok: 180,
    cacheReadPerMTok: 0,
    cacheWritePerMTok: 0,
    effectiveFrom: "2026-04-24",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5.4",
    inputPerMTok: 2.5,
    outputPerMTok: 15,
    cacheReadPerMTok: 0.25,
    cacheWritePerMTok: 2.5,
    effectiveFrom: "2026-03-05",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5.4-mini",
    inputPerMTok: 0.75,
    outputPerMTok: 4.5,
    cacheReadPerMTok: 0.075,
    cacheWritePerMTok: 0.75,
    effectiveFrom: "2026-03-17",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5.4-nano",
    inputPerMTok: 0.2,
    outputPerMTok: 1.25,
    cacheReadPerMTok: 0.02,
    cacheWritePerMTok: 0,
    effectiveFrom: "2026-03-17",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5.4-pro",
    inputPerMTok: 30,
    outputPerMTok: 180,
    cacheReadPerMTok: 0,
    cacheWritePerMTok: 0,
    effectiveFrom: "2026-03-05",
    source: OPENAI_SOURCE,
  },
  {
    model: "gpt-5-mini",
    inputPerMTok: 0.25,
    outputPerMTok: 2,
    cacheReadPerMTok: 0.025,
    cacheWritePerMTok: 0.25,
    effectiveFrom: "2025-08-07",
    source: OPENAI_SOURCE,
  },
  {
    model: "glm-5.3",
    inputPerMTok: 1.4,
    outputPerMTok: 4.4,
    cacheReadPerMTok: 0.26,
    cacheWritePerMTok: 1.4,
    effectiveFrom: "2026-05-01",
    source: ZAI_SOURCE,
  },
  {
    model: "glm-5.2",
    inputPerMTok: 1.4,
    outputPerMTok: 4.4,
    cacheReadPerMTok: 0.26,
    cacheWritePerMTok: 1.4,
    effectiveFrom: "2026-05-01",
    source: ZAI_SOURCE,
  },
  // Distinct deployable source (a user-configured provider routing the same
  // underlying GLM-5.2 via "z-ai/"), kept separate from the built-in glm-5.2.
  // Rates mirror the built-in entry for now; update to the source's true rates.
  {
    model: "z-ai/glm-5.2",
    inputPerMTok: 1.4,
    outputPerMTok: 4.4,
    cacheReadPerMTok: 0.26,
    cacheWritePerMTok: 1.4,
    effectiveFrom: "2026-05-01",
    source: ZAI_SOURCE,
  },
];

// Reduce raw provider model strings to the canonical ids used in the table.
// Routing prefixes are stripped (a leading UUID segment from the Zcode routing
// layer, and any "builtin:.../" provider prefix), but a real source prefix like
// "z-ai/" is kept: it denotes a distinct deployable source (a user-configured
// API/MCP provider, not a built-in) that deserves its own canonical id and its
// own pricing entry. Dated snapshot suffixes are dropped either way.
export function normalizeModel(raw: string): string {
  let s = raw.trim();
  // Leading UUID segment ("315079d2-...-dfce453/"): a routing-layer artifact.
  s = s.replace(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\//i,
    "",
  );
  // "builtin:<plan>/" prefix: a built-in provider whose model prices against
  // the bare canonical id (e.g. "builtin:zai-coding-plan/GLM-5.2" -> "glm-5.2").
  s = s.replace(/^builtin:[^/]*\//i, "");
  // Dated snapshot suffixes come dashed (gpt-5-mini-2025-08-07) or compact
  // (claude-haiku-4-5-20251001, Anthropic's pinned-id form).
  return s.toLowerCase().replace(/-(\d{4}-\d{2}-\d{2}|\d{8})$/, "");
}

export function findPricing(
  model: string,
  onDate: string,
): PricingEntry | undefined {
  const canonical = normalizeModel(model);
  const day = onDate.slice(0, 10);
  return PRICING_TABLE.find(
    (entry) =>
      entry.model === canonical &&
      entry.effectiveFrom <= day &&
      (!entry.effectiveTo || day <= entry.effectiveTo),
  );
}

// Cost of one normalized usage row: provider-reported cost wins; otherwise
// price it from the table; undefined when neither applies.
export function usageCostUsd(
  usage: ModelUsage,
  sessionDate: string,
): number | undefined {
  if (usage.reportedCostUsd !== undefined && usage.reportedCostUsd !== null)
    return usage.reportedCostUsd;
  const pricing = findPricing(usage.model, sessionDate);
  if (!pricing) return undefined;
  return (
    (usage.inputTokens * pricing.inputPerMTok +
      usage.outputTokens * pricing.outputPerMTok +
      usage.cacheReadTokens * pricing.cacheReadPerMTok +
      usage.cacheWriteTokens * pricing.cacheWritePerMTok) /
    1_000_000
  );
}
