/**
 * One advisory into a draft version check: the model writes the prose, code
 * writes everything else.
 *
 * The answer is one JSON object held to a strict schema. Each text field is
 * stripped of hidden characters and refused outright, never trimmed into
 * shape, when it holds markup, a backtick, a URL, a control character or runs
 * past its limit: a field like that is the sign of a model following the
 * advisory rather than the prompt, and the whole answer goes with it. The
 * definition is then assembled by code from the advisory's structured data
 * (product, CVEs, ranges, severity, KEV, CVSS, CWE, references), run through
 * the false-positive gate, and stored as a draft for an admin to review.
 *
 * Nothing here writes to an account's AI usage: research is the instance's own
 * spend, metered by the run (run.ts) through the TokenMeter it passes in.
 */

import { z } from "zod";
import { stripHiddenText } from "@/lib/ai/chat/untrusted";
import { visibleText } from "@/lib/ai/think-parser";
import { CALL_FRAMING_TOKENS, maxInputTokens } from "@/lib/ai/token-ceiling";
import type { ReasoningPurpose } from "@/lib/ai/reasoning";
import { postChatCompletion, type AiEndpoint } from "@/lib/ai/transport";
import type { CveIndex } from "@/lib/scanner/builtin-cve-index";
import type { VersionPackCheck } from "@/lib/scanner/packs/types";
import type { Severity } from "@/lib/scanner/types";
import { runGate, type GateResult } from "@/lib/scanner/version-check-gate";
import {
  INSTANCE_CHECK_PREFIX,
  MAX_CHECK_ID_LENGTH,
} from "@/lib/scanner/version-check-schema";
import { compareVersions, parseVersion } from "@/lib/scanner/version-range";
import {
  type Advisory,
  type AdvisoryRange,
  advisorySeverity,
  cleanReferences,
} from "./advisory";
import { instanceCheckDefinitionSchema } from "./definition";
import {
  buildDraftPrompt,
  DRAFT_MAX_TOKENS,
  DRAFT_SYSTEM_PROMPT,
  type DraftFacts,
  FIELD_LIMITS,
  MAX_FIX_STEPS,
  NO_PRODUCT,
  type OfferedProduct,
  PROMPT_VERSION,
} from "./prompt";
import {
  insertDraft,
  saveGate,
  type InstanceCheckProposal,
  type InstanceCheckRow,
} from "./store";

/** How long one model call may take before it counts as failed. */
const CALL_TIMEOUT_MS = 120_000;

/** Severity a draft carries when the advisory has none; the notice says to set it. */
export const PLACEHOLDER_SEVERITY: Severity = "medium";
export const PLACEHOLDER_SEVERITY_NOTICE =
  "No CVSS score or database rating: the severity is a placeholder. Set it before approving.";

export const PARTIAL_RANGES_NOTICE =
  "The advisory also names versions that cannot be read exactly, such as betas or a distribution's own builds. They are left out, so this check reports fewer versions than the advisory, never a wrong one.";

/** What a person should know before approving a draft of this advisory, or null. */
function draftNotice(advisory: Advisory): string | null {
  const notes = [
    advisorySeverity(advisory) ? null : PLACEHOLDER_SEVERITY_NOTICE,
    advisory.publishedRanges ? PARTIAL_RANGES_NOTICE : null,
  ].filter(Boolean);
  return notes.length > 0 ? notes.join(" ") : null;
}

export const NO_PROVIDER_NOTE = "No AI provider configured";
export const CAP_REACHED_NOTE = "Daily AI token cap reached";

// Markup, a backtick, a URL or a bare domain, or any control character.
// oxlint-disable-next-line no-control-regex -- refusing them is the point
const FORBIDDEN = /[<>`]|:\/\/|www\.|[\u0000-\u001f\u007f-\u009f]/i;

/**
 * A text field the model wrote, made inert, or the reason it is refused.
 * Whitespace runs become one space, so a line break is not a refusal.
 */
export function cleanProse(
  value: unknown,
  max: number,
  field: string,
): { ok: true; text: string } | { ok: false; reason: string } {
  if (typeof value !== "string") {
    return { ok: false, reason: `${field} is not text` };
  }
  const text = stripHiddenText(value).replace(/\s+/g, " ").trim();
  if (text.length > max) {
    return {
      ok: false,
      reason: `${field} is longer than ${max} characters`,
    };
  }
  if (FORBIDDEN.test(text)) {
    return {
      ok: false,
      reason: `${field} holds markup, a URL, a backtick or a control character`,
    };
  }
  return { ok: true, text };
}

const draftAnswerSchema = z.strictObject({
  productKey: z.string(),
  decision: z.enum(["draft", "skip"]),
  title: z.string().optional(),
  description: z.string().optional(),
  riskImpact: z.string().optional(),
  explanation: z.string().optional(),
  fixSteps: z.array(z.string()).optional(),
  skipReason: z.string().optional(),
});

export interface DraftProse {
  title: string;
  description: string;
  riskImpact: string;
  explanation: string;
  fixSteps: string[];
}

export type DraftAnswer =
  | { decision: "draft"; productKey: string; prose: DraftProse }
  | { decision: "skip"; productKey: string; skipReason: string };

export type ReadAnswer =
  | { ok: true; answer: DraftAnswer }
  | { ok: false; reason: string; unparseable: boolean };

/** The one JSON object in a reply, reasoning and a code fence around it allowed. */
export function parseJsonObject(text: string): unknown {
  const visible = visibleText(text);
  const start = visible.indexOf("{");
  const end = visible.lastIndexOf("}");
  if (start === -1 || end < start) return undefined;
  try {
    return JSON.parse(visible.slice(start, end + 1)) as unknown;
  } catch {
    return undefined;
  }
}

/** The model's reply, held to the schema and the output rules. */
export function readDraftAnswer(
  text: string,
  offered: ReadonlySet<string>,
): ReadAnswer {
  const json = parseJsonObject(text);
  if (json === undefined) {
    return { ok: false, reason: "not a JSON object", unparseable: true };
  }
  const parsed = draftAnswerSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const keys =
      issue?.code === "unrecognized_keys" ? ` (${issue.keys.join(", ")})` : "";
    return {
      ok: false,
      reason: `${issue?.path.join(".") || "answer"}: ${issue?.message ?? "does not match the schema"}${keys}`,
      unparseable: false,
    };
  }
  const a = parsed.data;
  if (a.productKey !== NO_PRODUCT && !offered.has(a.productKey)) {
    return {
      ok: false,
      reason: `product ${JSON.stringify(a.productKey.slice(0, 60))} was not offered`,
      unparseable: false,
    };
  }
  if (a.decision === "skip" || a.productKey === NO_PRODUCT) {
    const why = cleanProse(
      a.skipReason || "The model found no offered product in this advisory.",
      FIELD_LIMITS.skipReason,
      "skipReason",
    );
    if (!why.ok) return { ok: false, reason: why.reason, unparseable: false };
    return {
      ok: true,
      answer: {
        decision: "skip",
        productKey: a.productKey,
        skipReason: why.text,
      },
    };
  }

  const fields = [
    ["title", a.title, FIELD_LIMITS.title],
    ["description", a.description, FIELD_LIMITS.description],
    ["riskImpact", a.riskImpact, FIELD_LIMITS.riskImpact],
    ["explanation", a.explanation, FIELD_LIMITS.explanation],
  ] as const;
  const prose: Record<string, string> = {};
  for (const [name, value, max] of fields) {
    const clean = cleanProse(value, max, name);
    if (!clean.ok)
      return { ok: false, reason: clean.reason, unparseable: false };
    if (!clean.text) {
      return { ok: false, reason: `${name} is empty`, unparseable: false };
    }
    prose[name] = clean.text;
  }
  const steps = a.fixSteps ?? [];
  if (steps.length < 1 || steps.length > MAX_FIX_STEPS) {
    return {
      ok: false,
      reason: `fixSteps has ${steps.length} steps, not 1 to ${MAX_FIX_STEPS}`,
      unparseable: false,
    };
  }
  const fixSteps: string[] = [];
  for (const [i, step] of steps.entries()) {
    const clean = cleanProse(step, FIELD_LIMITS.fixStep, `fixSteps.${i}`);
    if (!clean.ok)
      return { ok: false, reason: clean.reason, unparseable: false };
    if (clean.text) fixSteps.push(clean.text);
  }
  if (fixSteps.length === 0) {
    return { ok: false, reason: "fixSteps is empty", unparseable: false };
  }
  return {
    ok: true,
    answer: {
      decision: "draft",
      productKey: a.productKey,
      prose: { ...(prose as Omit<DraftProse, "fixSteps">), fixSteps },
    },
  };
}

/** Every `fixed` bound of the ranges, once each, in order. */
export function fixedVersions(ranges: readonly AdvisoryRange[]): string[] {
  return [
    ...new Set(ranges.flatMap((r) => (r.fixed === undefined ? [] : [r.fixed]))),
  ];
}

function highest(versions: readonly string[]): string | undefined {
  return [...versions].sort((a, b) => {
    const pa = parseVersion(a);
    const pb = parseVersion(b);
    return pa && pb ? compareVersions(pb, pa) : 0;
  })[0];
}

const VERSION_TOKEN = /\d+(?:\.\d+)+(?:[a-z](?![a-z]))?/gi;

/** The upgrade step code writes when the model's names the wrong version. */
export function upgradeStep(
  productName: string,
  ranges: readonly AdvisoryRange[],
): string {
  const fixed = highest(fixedVersions(ranges));
  return fixed
    ? `Upgrade ${productName} to ${fixed} or later.`
    : `Upgrade ${productName} to a release its vendor lists as fixed for this advisory.`;
}

/**
 * A fix step that names a version must name one of the advisory's fixed
 * versions. One that names any other is replaced with the upgrade template,
 * so a guessed or injected version never reaches a reader.
 */
export function enforceFixVersions(
  steps: readonly string[],
  ranges: readonly AdvisoryRange[],
  productName: string,
): string[] {
  const allowed = new Set(
    fixedVersions(ranges).map((v) => v.toLowerCase().replace(/^v(?=\d)/, "")),
  );
  const out: string[] = [];
  for (const step of steps) {
    const named = step.match(VERSION_TOKEN) ?? [];
    const kept = named.every((v) => allowed.has(v.toLowerCase()))
      ? step
      : upgradeStep(productName, ranges);
    if (!out.includes(kept)) out.push(kept);
  }
  return out;
}

/** The facts code computes for an advisory and the prompt states as fixed. */
export function draftFacts(advisory: Advisory): DraftFacts {
  return {
    product: advisory.product,
    cves: advisory.cveIds,
    ranges: advisory.ranges,
    severity: advisorySeverity(advisory) ?? PLACEHOLDER_SEVERITY,
    kevDateAdded: advisory.kev?.dateAdded ?? null,
    cwe: advisory.cwe,
    fixedVersions: fixedVersions(advisory.ranges),
  };
}

/** "instance-" plus the product and the first CVE, as an id the schema takes. */
export function checkIdBase(
  product: string,
  cve: string,
  suffix?: string,
): string {
  const slug = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  const tail = suffix ? `-${suffix}` : "";
  const room =
    MAX_CHECK_ID_LENGTH - INSTANCE_CHECK_PREFIX.length - tail.length - 4;
  const body = `${slug(product)}-${slug(cve)}`.slice(0, room).replace(/-$/, "");
  return `${INSTANCE_CHECK_PREFIX}${body}${tail}`;
}

/** The first id from `base`, `base-2`, `base-3`... that `taken` does not hold; it is added to `taken`. */
export function allocateCheckId(base: string, taken: Set<string>): string {
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** The source and id an instance check records for the advisory it came from. */
export const advisoryKey = (a: Pick<Advisory, "source" | "id">) =>
  `${a.source}:${a.id}`;

/**
 * The definition, from the advisory's own data and the model's prose. The
 * product is the advisory's matched one; the model may only agree with it.
 */
export function composeDefinition(
  advisory: Advisory,
  answer: Extract<DraftAnswer, { decision: "draft" }>,
  opts: { id: string; productName: string },
): { ok: true; definition: VersionPackCheck } | { ok: false; reason: string } {
  if (answer.productKey !== advisory.product) {
    return {
      ok: false,
      reason: `product ${answer.productKey} is not the advisory's ${advisory.product}`,
    };
  }
  const facts = draftFacts(advisory);
  const definition: VersionPackCheck = {
    id: opts.id,
    product: advisory.product,
    cves: [...advisory.cveIds],
    ...(advisory.ghsaIds[0] ? { ghsa: advisory.ghsaIds[0] } : {}),
    ranges: advisory.ranges.map((r) => ({ ...r })),
    severity: facts.severity,
    ...(advisory.kev ? { kev: { dateAdded: advisory.kev.dateAdded } } : {}),
    ...(advisory.cvss ? { cvss: { ...advisory.cvss } } : {}),
    ...(advisory.cwe[0] ? { cwe: advisory.cwe[0] } : {}),
    title: answer.prose.title,
    description: answer.prose.description,
    riskImpact: answer.prose.riskImpact,
    explanation: answer.prose.explanation,
    fixSteps: enforceFixVersions(
      answer.prose.fixSteps,
      advisory.ranges,
      opts.productName,
    ),
    references: cleanReferences(advisory.references),
    evidenceClass: "observed",
  };
  const parsed = instanceCheckDefinitionSchema.safeParse(definition);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      reason: `the definition is refused: ${issue?.path.join(".") || "definition"}: ${issue?.message}`,
    };
  }
  return { ok: true, definition: parsed.data };
}

/** How run.ts holds every model call to the daily cap and meters what it cost. */
export interface TokenMeter {
  /** Whether a call that may cost `ceiling` tokens stays under the daily cap. */
  admit(ceiling: number): Promise<boolean>;
  /** Adds what a call cost to the run row. */
  record(tokens: number): Promise<void>;
}

export type ModelReply =
  | { ok: true; text: string }
  | { ok: false; capped: true }
  | { ok: false; capped: false; error: string };

export type ChatCall = typeof postChatCompletion;

/**
 * One call, admitted against the cap first. The cost recorded is the usage
 * the provider reported, or the call's ceiling when it reported none.
 */
export async function askModel(
  endpoint: AiEndpoint,
  input: {
    system: string;
    prompt: string;
    maxTokens: number;
    /** Left out, the call thinks as little as the model allows. */
    reasoning?: ReasoningPurpose;
  },
  meter: TokenMeter,
  call: ChatCall = postChatCompletion,
): Promise<ModelReply> {
  const ceiling =
    CALL_FRAMING_TOKENS +
    maxInputTokens(input.system) +
    maxInputTokens(input.prompt) +
    input.maxTokens;
  if (!(await meter.admit(ceiling))) return { ok: false, capped: true };
  try {
    const res = await call(endpoint, {
      system: input.system,
      prompt: input.prompt,
      maxTokens: input.maxTokens,
      reasoning: input.reasoning ?? false,
      scope: "AI-CHECK-RESEARCH",
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    if (!res.ok) {
      await meter.record(0);
      return {
        ok: false,
        capped: false,
        error: `AI provider answered HTTP ${res.status}`,
      };
    }
    await meter.record(res.tokensUsed > 0 ? res.tokensUsed : ceiling);
    return { ok: true, text: res.text };
  } catch (err) {
    // No answer, but the provider may have billed the call.
    await meter.record(ceiling);
    return {
      ok: false,
      capped: false,
      error:
        err instanceof Error && err.name === "TimeoutError"
          ? "AI provider timed out"
          : "AI provider could not be reached",
    };
  }
}

/** Stores a definition as a draft or proposal, with its gate when it has one. */
export async function storeDraft(input: {
  definition: VersionPackCheck;
  proposal: InstanceCheckProposal;
  targetCheckId?: string | null;
  gate: GateResult | null;
  sourceAdvisories: string[];
  runId: number | null;
  model: string | null;
  createdBy: number | null;
  notice: string | null;
}): Promise<InstanceCheckRow> {
  let row = await insertDraft({
    definition: input.definition,
    proposal: input.proposal,
    targetCheckId: input.targetCheckId ?? null,
    sourceAdvisories: input.sourceAdvisories,
    runId: input.runId,
    model: input.model,
    promptVersion: input.model ? PROMPT_VERSION : null,
    createdBy: input.createdBy,
    notice: input.notice,
  });
  if (input.gate) {
    row =
      (await saveGate(
        Number(row.id),
        // The hash the store wrote, of the definition as parsed (it trims).
        row.definition_hash,
        input.gate as unknown as { passed: boolean } & Record<string, unknown>,
      )) ?? row;
  }
  return row;
}

export interface DraftContext {
  /** resolveServerEndpoint(): null when the operator configured no AI. */
  endpoint: AiEndpoint | null;
  products: readonly OfferedProduct[];
  index: CveIndex;
  meter: TokenMeter;
  takenIds: Set<string>;
  runId: number | null;
  actorId: number | null;
  call?: ChatCall;
}

export type DraftOutcome =
  | { kind: "drafted"; row: InstanceCheckRow; gate: GateResult }
  | { kind: "skipped"; reason: string }
  | { kind: "failed"; reason: string }
  | { kind: "no-provider" }
  | { kind: "capped" };

/**
 * Drafts one advisory: the call (and one retry when the reply is not JSON),
 * the definition, the gate, the stored row. Throws only when storing fails.
 */
export async function draftAdvisory(
  advisory: Advisory,
  ctx: DraftContext,
): Promise<DraftOutcome> {
  if (!ctx.endpoint) return { kind: "no-provider" };
  const offered = new Set(ctx.products.map((p) => p.key));
  const prompt = buildDraftPrompt({
    advisory,
    products: ctx.products,
    facts: draftFacts(advisory),
  });

  let read: ReadAnswer | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await askModel(
      ctx.endpoint,
      {
        system: DRAFT_SYSTEM_PROMPT,
        prompt,
        maxTokens: DRAFT_MAX_TOKENS,
        reasoning: "chat",
      },
      ctx.meter,
      ctx.call,
    );
    if (!reply.ok) {
      return reply.capped
        ? { kind: "capped" }
        : { kind: "failed", reason: reply.error };
    }
    read = readDraftAnswer(reply.text, offered);
    if (read.ok || !read.unparseable) break;
  }
  if (!read || !read.ok) {
    return {
      kind: "failed",
      reason: `model answer refused: ${read?.reason ?? "no answer"}`,
    };
  }
  if (read.answer.decision === "skip") {
    return { kind: "skipped", reason: read.answer.skipReason };
  }

  const productName =
    ctx.products.find((p) => p.key === advisory.product)?.name ??
    advisory.product;
  const id = allocateCheckId(
    checkIdBase(advisory.product, advisory.cveIds[0] ?? advisory.id),
    ctx.takenIds,
  );
  const composed = composeDefinition(advisory, read.answer, {
    id,
    productName,
  });
  if (!composed.ok) {
    ctx.takenIds.delete(id);
    return {
      kind: "failed",
      reason: `model answer refused: ${composed.reason}`,
    };
  }
  const gate = runGate(composed.definition, ctx.index);
  const row = await storeDraft({
    definition: composed.definition,
    proposal: "new",
    gate,
    sourceAdvisories: [advisoryKey(advisory)],
    runId: ctx.runId,
    model: ctx.endpoint.model,
    createdBy: ctx.actorId,
    notice: draftNotice(advisory),
  });
  return { kind: "drafted", row, gate };
}
