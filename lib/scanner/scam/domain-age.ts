/**
 * When a domain was registered, from its registry's RDAP service.
 *
 * One question, asked of one public service: the registry named in IANA's own
 * list. Only the registrable domain is sent. Every failure is "not checked";
 * nothing here ever turns a missing answer into a good sign.
 */
import { isIP } from "node:net";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { platformOf } from "../platform-hosts";
import { readBoundedBody } from "../read-bounded-body";
import { registrableDomain } from "../root-domain";
import { safeFetch } from "../safe-fetch";
import { SCANNER_UA_DISCOVERY } from "../user-agent";
import { isSharedHost } from "./shared-hosts";

export type DomainAge =
  | { registeredAt: string }
  | {
      notChecked:
        "ageNoRegistry" | "ageFailed" | "ageSharedHost" | "ageNoDomain";
    };

const BOOTSTRAP_URL = "https://data.iana.org/rdap/dns.json";
const TIMEOUT_MS = 4_000;
const MAX_LIST_BYTES = 1024 * 1024;
const MAX_ANSWER_BYTES = 256 * 1024;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const RETRY_MS = 10 * 60_000;
const MAX_CACHED = 5_000;

/** Endings whose registry does not allow automated look-ups. */
const NOT_ASKED = new Set(["de"]);
/** Registries that allow few of them: at most one a second, and a daily stop
 *  well under their published limit. */
const GENTLE_GAP_MS = 1_000;
const GENTLE_PER_DAY = 500;
const GENTLE = new Set(["uk"]);

interface State {
  /** Ending to its registry's address. */
  servers: Map<string, string> | null;
  serversUntil: number;
  loading: Promise<Map<string, string> | null> | null;
  ages: Map<string, { age: DomainAge; until: number }>;
  /** Server to the time it may be asked again. */
  pausedUntil: Map<string, number>;
  gentle: Map<string, { day: number; asked: number; last: number }>;
}

const freshState = (): State => ({
  servers: null,
  serversUntil: 0,
  loading: null,
  ages: new Map(),
  pausedUntil: new Map(),
  gentle: new Map(),
});
const state = globalSingleton("vulnradar.domain-age.state", freshState);

type Answer =
  { ok: true; json: unknown } | { ok: false; status: number; retry: number };

/** One JSON document over https, through the same guard a scan target gets.
 *  Throws on anything that is not a whole, readable answer. */
async function ask(url: string, maxBytes: number): Promise<Answer> {
  const res = await safeFetch(
    url,
    {
      headers: {
        "User-Agent": SCANNER_UA_DISCOVERY,
        Accept: "application/rdap+json, application/json",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
    [new URL(url).hostname],
  );
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => {});
    const retry = Number(res.headers.get("retry-after"));
    return { ok: false, status: res.status, retry };
  }
  const { text, truncated } = await readBoundedBody(res, maxBytes, TIMEOUT_MS);
  if (truncated) throw new Error("answer cut short");
  return { ok: true, json: JSON.parse(text) };
}

/** A registry address out of the list, or null when it is not a plain https
 *  one. The list is somebody else's data like any other. */
function usableServer(value: unknown): string | null {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    return null;
  }
  return `${url.origin}${url.pathname.replace(/\/?$/, "/")}`;
}

function readServers(list: unknown): Map<string, string> {
  const servers = new Map<string, string>();
  const services = (list as { services?: unknown } | null)?.services;
  if (!Array.isArray(services)) return servers;
  for (const entry of services) {
    if (!Array.isArray(entry)) continue;
    const [endings, addresses] = entry as unknown[];
    if (!Array.isArray(endings) || !Array.isArray(addresses)) continue;
    const server = addresses.map(usableServer).find((s) => s !== null);
    if (!server) continue;
    for (const ending of endings) {
      if (typeof ending === "string") servers.set(ending.toLowerCase(), server);
    }
  }
  return servers;
}

async function registryServers(): Promise<Map<string, string> | null> {
  if (Date.now() < state.serversUntil) return state.servers;
  state.loading ??= ask(BOOTSTRAP_URL, MAX_LIST_BYTES)
    .then((answer) => (answer.ok ? readServers(answer.json) : new Map()))
    .catch(() => new Map<string, string>())
    .then((servers) => {
      // A failed read keeps the list already held and is tried again soon.
      if (servers.size > 0) state.servers = servers;
      state.serversUntil = Date.now() + (servers.size > 0 ? DAY_MS : RETRY_MS);
      state.loading = null;
      return state.servers;
    });
  return state.loading;
}

/** Spend one of the few questions a careful registry allows us. */
function gentleTurn(server: string, now: number): boolean {
  const day = Math.floor(now / DAY_MS);
  const seen = state.gentle.get(server);
  const asked = seen?.day === day ? seen.asked : 0;
  if (seen && now - seen.last < GENTLE_GAP_MS) return false;
  if (asked >= GENTLE_PER_DAY) return false;
  state.gentle.set(server, { day, asked: asked + 1, last: now });
  return true;
}

/** The latest registration date in an RDAP answer about `domain`, or null. */
function registrationDate(json: unknown, domain: string): string | null {
  if (typeof json !== "object" || json === null) return null;
  const { ldhName, events } = json as { ldhName?: unknown; events?: unknown };
  if (typeof ldhName === "string" && ldhName !== "") {
    if (ldhName.toLowerCase().replace(/\.$/, "") !== domain) return null;
  }
  if (!Array.isArray(events)) return null;
  let latest = 0;
  for (const event of events as unknown[]) {
    const { eventAction, eventDate } = (event ?? {}) as Record<string, unknown>;
    if (eventAction !== "registration" && eventAction !== "reregistration") {
      continue;
    }
    const at = typeof eventDate === "string" ? Date.parse(eventDate) : NaN;
    // Nothing was registered before 1985 or tomorrow.
    if (at > Date.UTC(1985, 0) && at < Date.now() + DAY_MS) {
      latest = Math.max(latest, at);
    }
  }
  return latest > 0 ? new Date(latest).toISOString() : null;
}

async function lookUp(domain: string, ending: string): Promise<DomainAge> {
  const servers = await registryServers();
  if (!servers) return { notChecked: "ageFailed" };
  const server = servers.get(ending);
  if (!server) return { notChecked: "ageNoRegistry" };

  const now = Date.now();
  if (now < (state.pausedUntil.get(server) ?? 0)) {
    return { notChecked: "ageFailed" };
  }
  if (GENTLE.has(ending) && !gentleTurn(server, now)) {
    return { notChecked: "ageFailed" };
  }
  const answer = await ask(`${server}domain/${domain}`, MAX_ANSWER_BYTES);
  if (!answer.ok) {
    if (answer.status === 429 || answer.status === 403) {
      const wait = answer.retry > 0 ? answer.retry * 1000 : HOUR_MS;
      state.pausedUntil.set(
        server,
        now + Math.min(Math.max(wait, 60_000), DAY_MS),
      );
    }
    return { notChecked: "ageFailed" };
  }
  const registeredAt = registrationDate(answer.json, domain);
  return registeredAt ? { registeredAt } : { notChecked: "ageFailed" };
}

/** When the domain behind `host` was registered, or why that is not known. */
export async function domainAge(host: string): Promise<DomainAge> {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (isIP(name.replace(/^\[|\]$/g, "")) !== 0) {
    return { notChecked: "ageNoDomain" };
  }
  if (platformOf(name) || isSharedHost(name)) {
    return { notChecked: "ageSharedHost" };
  }
  const domain = registrableDomain(name);
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) {
    return { notChecked: "ageNoDomain" };
  }
  const ending = domain.slice(domain.lastIndexOf(".") + 1);
  if (NOT_ASKED.has(ending)) return { notChecked: "ageNoRegistry" };

  const now = Date.now();
  const cached = state.ages.get(domain);
  if (cached && now < cached.until) return cached.age;

  const age = await lookUp(domain, ending).catch((): DomainAge => ({
    notChecked: "ageFailed",
  }));
  if (state.ages.size >= MAX_CACHED) {
    state.ages.delete(state.ages.keys().next().value!);
  }
  state.ages.delete(domain);
  state.ages.set(domain, {
    age,
    until: now + ("registeredAt" in age ? DAY_MS : RETRY_MS),
  });
  return age;
}

/** Test-only: forget every registry, date and pause. */
export function __resetDomainAgeForTests(): void {
  Object.assign(state, freshState());
}
