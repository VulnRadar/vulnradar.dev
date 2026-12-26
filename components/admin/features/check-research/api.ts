import { API } from "@/lib/config/client-constants";
import { english } from "./format";
import type { AdvisoryView, CheckView, ExportView } from "./types";
import {
  toAdvisoryPage,
  toCheck,
  toExport,
  toRunPage,
  toStatus,
  withBefore,
  type WireCheck,
  type WireStatus,
} from "./wire";

/**
 * One request to a check research route. A refusal throws with a message that
 * carries what the dialog needs to show: the route's own words, the status the
 * check is in now (a 409) and the gate's refusals (a 422). The dialog that
 * made the request stays open and prints it.
 */
export async function researchRequest<T>(
  url: string,
  init?: { method?: string; body?: unknown },
  fallback?: string,
  t = english,
): Promise<T> {
  const res = await fetch(url, {
    method: init?.method ?? "GET",
    ...(init?.body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(init.body),
        }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    status?: string;
    refusals?: string[];
  };
  if (res.ok) return body as T;
  const parts = [
    typeof body.error === "string"
      ? body.error
      : (fallback ?? t("api.requestFailed")),
  ];
  if (res.status === 409 && body.status) {
    parts.push(t("api.statusNow", { status: body.status }));
  }
  if (res.status === 422 && Array.isArray(body.refusals)) {
    parts.push(
      ...body.refusals.map((reason) => t("api.gateRefusal", { reason })),
    );
  }
  throw new Error(parts.join(" "));
}

const CHECKS_PAGE = 100;
/** A server with more than this many checks and proposals has bigger problems than this panel. */
const CHECKS_MAX_PAGES = 20;

export const fetchStatus = async (t = english) =>
  toStatus(
    await researchRequest<WireStatus>(
      API.ADMIN_CHECK_RESEARCH,
      undefined,
      t("loadFailed"),
      t,
    ),
  );

/**
 * Every check, proposal and draft. The route pages newest-change first and the
 * list also holds rejected rows, so one page would push a draft that has
 * waited a while out of sight: all pages are read.
 */
export async function fetchChecks(t = english): Promise<CheckView[]> {
  const byId = new Map<number, CheckView>();
  for (let page = 1; page <= CHECKS_MAX_PAGES; page++) {
    const body = await researchRequest<{ checks: WireCheck[]; total: number }>(
      `${API.ADMIN_CHECK_RESEARCH_CHECKS}?limit=${CHECKS_PAGE}&page=${page}`,
      undefined,
      t("api.loadChecks"),
      t,
    );
    for (const raw of body.checks) byId.set(raw.id, toCheck(raw));
    if (body.checks.length < CHECKS_PAGE || byId.size >= body.total) break;
  }
  return withBefore([...byId.values()]);
}

export const fetchAdvisories = async (params: URLSearchParams, t = english) =>
  toAdvisoryPage(
    await researchRequest<Parameters<typeof toAdvisoryPage>[0]>(
      `${API.ADMIN_CHECK_RESEARCH_ADVISORIES}?${params}`,
      undefined,
      t("api.loadAdvisories"),
      t,
    ),
  );

/** Every advisory the filters match, not only the page on screen. */
export async function fetchAllAdvisories(
  filters: URLSearchParams,
  t = english,
): Promise<AdvisoryView[]> {
  const byId = new Map<string, AdvisoryView>();
  for (let page = 1; ; page++) {
    const params = new URLSearchParams(filters);
    params.set("limit", String(CHECKS_PAGE));
    params.set("page", String(page));
    const { advisories, total } = await fetchAdvisories(params, t);
    for (const a of advisories) byId.set(a.advisoryId, a);
    if (advisories.length < CHECKS_PAGE || page * CHECKS_PAGE >= total) break;
  }
  return [...byId.values()];
}

export const fetchRuns = async (page: number, t = english) =>
  toRunPage(
    await researchRequest<Parameters<typeof toRunPage>[0]>(
      `${API.ADMIN_CHECK_RESEARCH_RUNS}?page=${page}`,
      undefined,
      t("api.loadRuns"),
      t,
    ),
  );

export const fetchExport = async (id: number, t = english) =>
  toExport(
    await researchRequest<{ export: ExportView }>(
      API.ADMIN_CHECK_RESEARCH_CHECK_EXPORT(id),
      undefined,
      t("api.exportFailed"),
      t,
    ),
  );

/**
 * The advisories a check was drafted from, by the keys it stores. The list
 * route finds one by its id, so each key is one search and the exact key wins.
 * A key that no longer matches (the row was pruned) is left out.
 */
export async function fetchSourceAdvisories(
  keys: readonly string[],
  t = english,
): Promise<AdvisoryView[]> {
  const found = await Promise.all(
    keys.map(async (key) => {
      const id = key.slice(key.indexOf(":") + 1);
      const page = await fetchAdvisories(new URLSearchParams({ q: id }), t);
      return page.advisories.find((a) => a.advisoryId === key) ?? null;
    }),
  );
  return found.filter((a): a is AdvisoryView => a !== null);
}
