import { blockedForAuthenticatedRequest } from "../auth/logout-guard";
import { tokenize } from "../html/tokenizer";
import { safeFetch } from "../safe-fetch";
import { ownScriptUrls } from "../script-secrets";
import type { Vulnerability } from "../types";
import { probeFormsForCommandInjection } from "./command-injection";
import {
  MAX_FORMS_TO_PROBE,
  USER_AGENT,
  discoverProbableForms,
  probeSignal,
  readProbeBody,
  type TestForm,
} from "./shared";
import { probeFormsForSqlErrors } from "./sqli-error-based";
import { probeFormsForSsti } from "./ssti";

const MAX_SCRIPTS = 12;
/** Longer than any options object a person writes by hand. */
const MAX_OBJECT_CHARS = 2000;

/**
 * shortcut: calls past this many in one file are not read. Each one can cost a
 * full MAX_OBJECT_CHARS read; raise it if a real script holds more.
 */
const MAX_CALLS = 1000;

/** The text between `{` at `open` and its `}`, or null when it never closes. */
function objectAt(code: string, open: number): string | null {
  const closes: string[] = [];
  const end = Math.min(code.length, open + MAX_OBJECT_CHARS);
  for (let i = open; i < end; i++) {
    const c = code[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < end && code[i] !== c; i++) if (code[i] === "\\") i++;
    } else if (c === "{" || c === "[" || c === "(")
      closes.push(c === "{" ? "}" : c === "[" ? "]" : ")");
    else if (c === "}" || c === "]" || c === ")") {
      if (closes.pop() !== c) return null;
      if (closes.length === 0) return code.slice(open + 1, i);
    }
  }
  return null;
}

const FIXED: Record<string, unknown> = {
  true: true,
  "!0": true,
  false: false,
  "!1": false,
  null: null,
};

/**
 * What a flat object literal sends: the values written in the script, and the
 * names whose value the visitor's input decides. Null for one with nested
 * objects, spreads or computed names, which cannot be rebuilt from here.
 */
function fieldsOf(object: string) {
  const fixed: Record<string, unknown> = {};
  const open: string[] = [];
  let rest = object.trim();
  while (rest) {
    const entry =
      /^(?:([\w$]+)|"([^"\\]+)"|'([^'\\]+)')\s*(?::\s*("[^"\\]*"|'[^'\\]*'|[^"'`{}[\],]+))?\s*(?:,\s*|$)/.exec(
        rest,
      );
    if (!entry) return null;
    const name = entry[1] ?? entry[2] ?? entry[3];
    const value = entry[4]?.trim();
    // Left out, as the form tests do: no password is ever made up or sent.
    if (/pass|pwd/i.test(name)) {
      rest = rest.slice(entry[0].length);
      continue;
    }
    if (value === undefined || !/^["'\d!]|^(?:true|false|null)$/.test(value))
      open.push(name);
    else if (/^["']/.test(value)) fixed[name] = value.slice(1, -1);
    else if (value in FIXED) fixed[name] = FIXED[value];
    else if (/^\d+(?:\.\d+)?$/.test(value)) fixed[name] = Number(value);
    else open.push(name);
    rest = rest.slice(entry[0].length);
  }
  return open.length > 0 ? { fixed, open } : null;
}

/**
 * The JSON requests a script sends to the page's own host, as far as they are
 * written out: a fixed address and a flat body, in fetch or an axios-style
 * .post(). jQuery's $.post sends a form, not JSON.
 */
export function jsonRequests(code: string, pageUrl: string): TestForm[] {
  const { host } = new URL(pageUrl);
  const found: TestForm[] = [];
  let calls = 0;
  for (const call of code.matchAll(
    /(?:\bfetch|(?<!\$|\bjQuery)\.post)\(\s*(["'`])([^"'`\s\\]{1,300})\1\s*,\s*(?=\{)/g,
  )) {
    if (++calls > MAX_CALLS) break;
    let body = objectAt(code, call.index + call[0].length);
    if (body !== null && call[0].startsWith("fetch")) {
      const json = /\bJSON\.stringify\(\s*(?=\{)/.exec(body);
      body =
        json && /\bmethod["']?\s*:\s*(["'`])post\1/i.test(body)
          ? objectAt(body, json.index + json[0].length)
          : null;
    }
    const fields = body === null ? null : fieldsOf(body);
    if (!fields || call[2].includes("${")) continue;
    let url: URL;
    try {
      url = new URL(call[2], pageUrl);
    } catch {
      continue;
    }
    if (url.host !== host || !/^https?:$/.test(url.protocol)) continue;
    if (blockedForAuthenticatedRequest(url.href)) continue;
    found.push({
      action: url.href,
      method: "POST",
      hiddenFields: {},
      testableFields: fields.open,
      json: fields.fixed,
    });
  }
  return found;
}

/**
 * Sends the three form tests to the JSON requests the site's own scripts make.
 * Its own switch, never part of the form tests: these are requests no visible
 * form on the page shows.
 */
export async function checkJsonBodyProbe(
  url: string,
  cancelSignal?: AbortSignal,
  onIncomplete?: () => void,
  tested = new Set<string>(),
): Promise<Vulnerability[]> {
  const findRequests = async (html: string): Promise<TestForm[]> => {
    const code: string[] = [];
    let inScript = false;
    for (const token of tokenize(html)) {
      if (token.kind === "start") inScript = token.tag === "script";
      else if (token.kind === "end") inScript = false;
      else if (token.kind === "text" && inScript) code.push(token.text);
    }
    // The pages of a crawl load the same files, and one reading is enough.
    const unread = ownScriptUrls(url, html).filter(
      (file) => !tested.has(`script ${file}`),
    );
    if (unread.length > MAX_SCRIPTS) onIncomplete?.();
    await Promise.all(
      unread.slice(0, MAX_SCRIPTS).map(async (file) => {
        tested.add(`script ${file}`);
        try {
          const res = await safeFetch(
            file,
            {
              headers: { "User-Agent": USER_AGENT },
              signal: probeSignal(cancelSignal),
            },
            [new URL(url).hostname],
          );
          if (res.ok) code.push(await readProbeBody(res));
          else void res.body?.cancel().catch(() => {});
        } catch {
          onIncomplete?.();
        }
      }),
    );
    const requests = code.flatMap((text) => jsonRequests(text, url));
    if (requests.length > MAX_FORMS_TO_PROBE) onIncomplete?.();
    return requests;
  };

  const discovered = await discoverProbableForms(
    url,
    cancelSignal,
    onIncomplete,
    "json-body",
    tested,
    findRequests,
  );
  if (!discovered) return [];
  const findings: Vulnerability[] = [];
  for (const probe of [
    probeFormsForSqlErrors,
    probeFormsForSsti,
    probeFormsForCommandInjection,
  ])
    findings.push(...(await probe(url, discovered, cancelSignal)));
  return findings;
}
