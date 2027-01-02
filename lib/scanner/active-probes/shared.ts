/**
 * Shared infrastructure for every module in lib/scanner/active-probes/.
 *
 * These are the genuinely ACTIVE checks in this codebase: every other check
 * only reads responses, these submit real requests carrying a canary value
 * and check whether the target reflects or evaluates it. That is a
 * materially different action than the rest of the scanner, so every check
 * built on this file is opt-in only -- see lib/scanner/async-checks.ts's
 * buildBranches, which never adds the "active-probes" branch under an
 * omitted/empty `scanners` filter, only when a caller explicitly asks for it
 * by name (and, for a scan submitted by an authenticated user, only when the
 * target's domain has been verified -- see lib/domains/scope.ts).
 *
 * Form-submitting probes restrict submission to the scanned URL's own
 * hostname via safeFetch's `allowedHostnames`: a form whose `action` points
 * at a different host (a Stripe/Mailchimp embed, an OAuth provider, etc.) is
 * never probed, which also keeps the SSRF/target-pinning behavior every
 * other check in this codebase relies on.
 *
 * Every exported probe accepts an optional `cancelSignal` (see
 * getCancelSignal in scan-jobs.ts): checked between requests so a cancelled
 * scan stops queuing new payload requests, and combined into each request's
 * own AbortSignal (probeSignal below) so cancellation aborts a request
 * already in flight too. Submitting real requests to someone else's site is
 * exactly the behavior a cancelled scan must be able to stop immediately,
 * not just eventually.
 */

import { findAllForms, type DiscoveredForm } from "../auth/form-parser";
import { safeFetch, validateScanTarget } from "../safe-fetch";
import { safeReadBody } from "../read-bounded-body";
import { generateId } from "../_helpers";
import { stopReasonOf } from "../probe-runner";
import { getCheckDef } from "../registry";
import type { Vulnerability, Category } from "../types";
import { SCANNER_UA_ACTIVE_PROBE } from "../user-agent";
import { CONFIG_SCANNER_ACTIVE_PROBE_MAX_FORMS } from "@/lib/config/config-values";

export const REQUEST_TIMEOUT_MS = 6000;

/**
 * How much of a target's response a probe reads: the same 1 MB the page
 * fetch reads, so a marker reflected anywhere a scan would see it is still
 * found, while an endless or decompression-bomb body stops at the cap
 * instead of being buffered whole in the scan worker.
 */
export const PROBE_BODY_MAX_BYTES = 1_000_000;

/** A probe response's body, read with the size cap and the request timeout. */
export function readProbeBody(res: Response): Promise<string> {
  return safeReadBody(res, PROBE_BODY_MAX_BYTES, REQUEST_TIMEOUT_MS);
}
/** Caps total requests a form-submitting probe makes per scan (1 page fetch
 *  + up to this many form submissions), so a page with dozens of forms
 *  can't blow the scan's time budget or hammer the target. NOT
 *  admin-configurable (see NEVER_CONFIGURABLE in lib/config/registry.ts):
 *  these are the only checks that submit real writes to the target, and
 *  raising it directly increases live traffic sent to someone else's site. */
export const MAX_FORMS_TO_PROBE = CONFIG_SCANNER_ACTIVE_PROBE_MAX_FORMS;

export const USER_AGENT = SCANNER_UA_ACTIVE_PROBE;

export function buildFinding(
  checkId: string,
  url: string,
  distinguisher: string,
  evidence: string,
  confidence: number = 96,
  detectionMethod: string = "Active canary-reflection probe (form submission)",
): Vulnerability | null {
  const def = getCheckDef(checkId);
  if (!def) return null;
  return {
    id: generateId(def.id, url, distinguisher),
    title: def.title,
    severity: def.severity as Vulnerability["severity"],
    category: def.category as Category,
    description: def.description,
    evidence,
    riskImpact: def.riskImpact,
    explanation: def.explanation,
    fixSteps: def.fixSteps,
    codeExamples: def.codeExamples,
    references: def.references ?? [],
    confidence,
    detectionMethod,
    ...(def.cwe ? { cwe: def.cwe } : {}),
    ...(def.owasp ? { owasp: def.owasp } : {}),
  };
}

/**
 * Combine this probe's own per-request timeout with the scan's cancellation
 * signal (see getCancelSignal in scan-jobs.ts), when one was given. safeFetch
 * would combine a caller signal with its own internal timeout regardless, but
 * doing it here too means a cancelled scan aborts the in-flight request the
 * instant cancellation is requested, not merely by the time the fetch's own
 * timeout would have fired anyway.
 */
export function probeSignal(cancelSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return cancelSignal
    ? AbortSignal.any([timeoutSignal, cancelSignal])
    : timeoutSignal;
}

export function buildProbeRequest(
  action: string,
  method: "GET" | "POST",
  hiddenFields: Record<string, string>,
  testableFields: string[],
  marker: string,
  cancelSignal?: AbortSignal,
): { url: string; init: RequestInit } {
  const body = new URLSearchParams();
  for (const [name, value] of Object.entries(hiddenFields)) {
    body.set(name, value);
  }
  for (const field of testableFields) {
    body.set(field, marker);
  }

  if (method === "GET") {
    const target = new URL(action);
    for (const [key, value] of body.entries()) {
      target.searchParams.set(key, value);
    }
    return {
      url: target.toString(),
      init: {
        method: "GET",
        headers: { "User-Agent": USER_AGENT },
        signal: probeSignal(cancelSignal),
      },
    };
  }

  return {
    url: action,
    init: {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      signal: probeSignal(cancelSignal),
    },
  };
}

function jsonProbeRequest(
  form: TestForm,
  value: string,
  cancelSignal?: AbortSignal,
): { url: string; init: RequestInit } {
  const body = { ...form.json };
  for (const field of form.testableFields) body[field] = value;
  return {
    url: form.action,
    init: {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: probeSignal(cancelSignal),
    },
  };
}

/** `json` marks a JSON request a script sends, and holds its fixed values. */
export type TestForm = DiscoveredForm & { json?: Record<string, unknown> };

/** How a finding names what it was sent through. */
export function sentThrough(form: TestForm): string {
  return `${form.json ? "JSON request to" : "form at"} ${form.action}`;
}

export interface ProbableForm {
  hostname: string;
  /** `index` is the form's place among the page's testable forms. */
  forms: (TestForm & { index: number })[];
  /** The unprobed page's own HTML, before any payload was submitted --
   *  lets a probe distinguish "the target's response CONTAINS this text
   *  because our payload provoked it" from "this text was already on the
   *  page regardless" (a database/dev-tooling docs page or Q&A thread
   *  quoting a real error message as an example). */
  baselineHtml: string;
  /** The answer to `form` with `value` in every testable field, or null when
   *  there is none to judge. Once the site limits or challenges the scanner,
   *  nothing more is sent. */
  submit(
    form: TestForm,
    value: string,
  ): Promise<{ headers: Headers; body: string } | null>;
}

/**
 * Shared prefix every form-submitting probe needs: confirm the target is
 * safe to hit, fetch the page once, and find every form with at least one
 * testable field (capped at MAX_FORMS_TO_PROBE). Returns null on any
 * failure so each probe can fail open with a one-line check.
 *
 * `tested` is the scan's memory, so a form repeated across pages is sent once
 * for each `probe`. One that got no answer is not sent again: the message may
 * have arrived, and people are told how many to expect.
 *
 * `onIncomplete` is called when the page or a submission could not be judged,
 * so an unanswered probe is not reported as a clean one. A page without forms
 * and a form that belongs to another host are not failures.
 */
export async function discoverProbableForms(
  url: string,
  cancelSignal?: AbortSignal,
  onIncomplete?: () => void,
  probe = "",
  tested = new Set<string>(),
  find: (html: string) => TestForm[] | Promise<TestForm[]> = (html) =>
    findAllForms(html, url),
): Promise<ProbableForm | null> {
  const notRead = () => {
    onIncomplete?.();
    return null;
  };
  if (cancelSignal?.aborted) return notRead();

  const safety = await validateScanTarget(url);
  if (!safety.safe) return notRead();

  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return null;
  }

  let html: string;
  try {
    const res = await safeFetch(
      url,
      {
        headers: { "User-Agent": USER_AGENT },
        signal: probeSignal(cancelSignal),
      },
      [hostname],
    );
    if (!res.ok) return notRead();
    html = await readProbeBody(res);
  } catch {
    return notRead();
  }

  const keyOf = (form: TestForm) => {
    const { origin, pathname } = new URL(form.action);
    const names = [...Object.keys(form.hiddenFields), ...form.testableFields];
    return JSON.stringify([
      probe,
      form.method,
      origin + pathname,
      [...new Set(names)].sort(),
    ]);
  };
  const onPage = new Set<string>();
  const forms = (await find(html))
    .filter((f) => f.testableFields.length > 0)
    .map((f, index) => ({ ...f, index }))
    .filter((f) => {
      const key = keyOf(f);
      if (tested.has(key) || onPage.has(key)) return false;
      onPage.add(key);
      return true;
    })
    .slice(0, MAX_FORMS_TO_PROBE);
  if (forms.length === 0) return null;

  let stopped = false;
  // The forms this call sent first, so its follow-ups still go out while a page
  // scanned alongside sends nothing.
  const reserved = new Set<string>();
  return {
    hostname,
    forms,
    baselineHtml: html,
    async submit(form, value) {
      if (new URL(form.action).hostname !== hostname) return null;
      if (stopped || cancelSignal?.aborted) return notRead();
      const key = keyOf(form);
      if (tested.has(key) && !reserved.has(key)) return null;
      tested.add(key);
      reserved.add(key);
      const { url: probeUrl, init } = form.json
        ? jsonProbeRequest(form, value, cancelSignal)
        : buildProbeRequest(
            form.action,
            form.method,
            form.hiddenFields,
            form.testableFields,
            value,
            cancelSignal,
          );
      try {
        const res = await safeFetch(probeUrl, init, [hostname]);
        const { status, headers } = res;
        const body = await readProbeBody(res);
        if (stopReasonOf({ status, headers, body })) {
          stopped = true;
          return notRead();
        }
        return { headers, body };
      } catch (err) {
        // The form worked and then sent the visitor to another site.
        if ((err as { code?: string }).code === "cross_host_redirect")
          return null;
        return notRead();
      }
    },
  };
}
