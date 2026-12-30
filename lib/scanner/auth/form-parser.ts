/**
 * Login form parsing.
 *
 * Enough HTML understanding to find a login form, work out which input is
 * the identifier and which is the secret, and carry every hidden field
 * through untouched. That last part is what makes CSRF work: Django's
 * `csrfmiddlewaretoken`, Rails' `authenticity_token` and Laravel's `_token`
 * are all just hidden inputs, so copying every hidden input verbatim covers
 * all three without special-casing any of them.
 *
 * This is a parser for the scanner's own use against a site the user owns.
 * It is not a security boundary and it does not need to be a real HTML
 * parser: a login form that this cannot read is a case for the cookie
 * injection escape hatch.
 */

import { openTags, openingTagOf, tagElements } from "../checks/_tag-scan";
import { decodeEntities, startTagAttributes } from "../html/tokenizer";
import { blockedForAuthenticatedRequest } from "./logout-guard";

/** Names an identifier input commonly uses, most specific first. */
const IDENTIFIER_NAMES = [
  "email",
  "username",
  "user",
  "login",
  "userid",
  "user_id",
  "user_name",
  "identifier",
  "identity",
  "account",
  "j_username",
  "user[email]",
  "session[email]",
  "user[login]",
];

const IDENTIFIER_TYPES = new Set(["email", "text", "tel", ""]);

export interface ParsedInput {
  name: string;
  value: string;
  type: string;
}

export interface ParsedLoginForm {
  /** Absolute URL the form submits to. */
  action: string;
  method: "GET" | "POST";
  /** Every hidden field, carried through so CSRF tokens survive. */
  hiddenFields: Record<string, string>;
  identifierField: string;
  secretField: string;
}

/**
 * The attributes of each opening `<tag ...>`, and of each `<form>` its body.
 *
 * These came from `/<form\b([^>]*)>([\s\S]*?)<\/form>/` and
 * `/<input\b([^>]*?)\/?>/`, which rescan to the end of the document from every
 * tag that never closes. The page is the scanned site's, and the active
 * probes read every form on it, so they use the scanner's one-pass tag walk.
 *
 * Attributes are read by the tokenizer's rules rather than a second parser kept
 * here. The local one decoded six named entities and no numeric reference, so
 * a hidden CSRF value that a template engine escaped as `a&#43;b&#34;c` (Go's
 * html/template, MarkupSafe) was replayed as that literal text instead of
 * `a+b"c`, and a form `action="http&#58;//x"` was resolved as a relative path.
 */
function tagAttributes(html: string, tag: string): Record<string, string>[] {
  return openTags(html, tag, Infinity).map((t) => startTagAttributes(t));
}

function formBlocks(
  html: string,
): { attrs: Record<string, string>; body: string }[] {
  return tagElements(html, "form").map((el) => {
    const open = openingTagOf(el);
    return {
      attrs: startTagAttributes(open),
      body: el.slice(open.length, el.lastIndexOf("</")),
    };
  });
}

function parseInputs(formBody: string): ParsedInput[] {
  const inputs: ParsedInput[] = [];
  for (const attrs of tagAttributes(formBody, "input")) {
    const name = attrs.name ?? "";
    if (!name) continue;
    inputs.push({
      name,
      value: attrs.value ?? "",
      type: (attrs.type ?? "").toLowerCase(),
    });
  }
  return inputs;
}

/** Words for what a test submission must not set off. */
const RISKY_FORM =
  /\b(delete|destroy|remove|deactivate|unsubscribe|close account|cancel (account|subscription|plan|order)|pay|payments?|checkout|billing|purchase|buy|place order|donate|transfer)\b/i;

function readsRisky(text: string): boolean {
  return RISKY_FORM.test(text.replace(/[^a-z0-9]+/gi, " "));
}

/** What a select sends when left alone: its selected option, else its first.
 *  `risky` when that choice reads like a delete or a payment. */
function selectDefault(
  select: string,
): { value: string; risky: boolean } | null {
  const options = openTags(select, "option", Infinity);
  const tag =
    options.find((o) => "selected" in startTagAttributes(o)) ?? options[0];
  if (!tag) return null;
  const { value } = startTagAttributes(tag);
  // `</option>` may be left out, so the text ends at whatever tag comes next.
  const from = select.indexOf(tag) + tag.length;
  const to = select.indexOf("<", from);
  const text = select.slice(from, to === -1 ? select.length : to);
  const label = decodeEntities(text).replace(/\s+/g, " ").trim();
  const sent = value ?? label;
  return { value: sent, risky: readsRisky(`${sent} ${label}`) };
}

/**
 * Whether a form with no text input, which a textarea or select alone would
 * newly get submitted, looks like a sign-in, delete or payment form.
 */
// shortcut: English words in the address and button labels only; widen this if
// a risky form that says it some other way is reported.
function riskyToOpen(
  body: string,
  action: string,
  hiddenFields: Record<string, string>,
): boolean {
  if (hasPasswordInput(body)) return true;
  const target = new URL(action);
  for (const [name, value] of Object.entries(hiddenFields))
    target.searchParams.set(name, value);
  if (blockedForAuthenticatedRequest(target.href)) return true;
  const labels = [
    target.pathname,
    ...tagElements(body, "button"),
    ...tagAttributes(body, "input")
      .filter((a) => /^(submit|button|image)$/i.test(a.type ?? ""))
      .map((a) => `${a.value ?? ""} ${a.alt ?? ""}`),
  ];
  return readsRisky(labels.join(" "));
}

/** True when the markup contains a password input. */
export function hasPasswordInput(html: string): boolean {
  return tagAttributes(html, "input").some(
    (attrs) => (attrs.type ?? "").toLowerCase() === "password",
  );
}

/**
 * Read a CSRF token out of a meta tag. Rails, Laravel and several SPA
 * frameworks put it there and accept it back as an X-CSRF-Token header.
 */
export function extractMetaCsrfToken(html: string): string | null {
  for (const attrs of tagAttributes(html, "meta")) {
    const name = (attrs.name ?? attrs.property ?? "").toLowerCase();
    if (
      name === "csrf-token" ||
      name === "csrf_token" ||
      name === "_csrf" ||
      name === "xsrf-token"
    ) {
      const content = attrs.content ?? "";
      if (content) return content;
    }
  }
  return null;
}

/**
 * Find every candidate login form on the page and describe how to submit
 * each one. A "candidate" is any `<form>` with a resolvable password field
 * and a resolvable identifier field; a form offering, say, an SSO button
 * with no password input never becomes a candidate here.
 *
 * `configuredIdentifier` and `configuredSecret` let the caller override the
 * field names when a form is unusual enough to defeat detection.
 */
export function findLoginFormCandidates(
  html: string,
  baseUrl: string,
  options: {
    configuredIdentifier?: string;
    configuredSecret?: string;
    submitUrl?: string;
  } = {},
): ParsedLoginForm[] {
  const rawCandidates: Array<{ attrs: Record<string, string>; body: string }> =
    [];
  rawCandidates.push(...formBlocks(html));
  if (rawCandidates.length === 0) return [];

  const results: ParsedLoginForm[] = [];

  for (const candidate of rawCandidates) {
    const inputs = parseInputs(candidate.body);

    const secretField =
      pickByName(inputs, options.configuredSecret) ??
      inputs.find((input) => input.type === "password")?.name ??
      null;
    if (!secretField) continue;

    const identifierField =
      pickByName(inputs, options.configuredIdentifier) ??
      pickIdentifier(inputs, secretField);
    if (!identifierField) continue;

    const hiddenFields: Record<string, string> = {};
    for (const input of inputs) {
      if (input.type !== "hidden") continue;
      if (input.name === identifierField || input.name === secretField)
        continue;
      hiddenFields[input.name] = input.value;
    }

    const rawAction = options.submitUrl || candidate.attrs.action || baseUrl;
    let action: string;
    try {
      action = new URL(rawAction, baseUrl).href;
    } catch {
      continue;
    }

    const method =
      (candidate.attrs.method ?? "").toUpperCase() === "GET" ? "GET" : "POST";

    results.push({
      action,
      method,
      hiddenFields,
      identifierField,
      secretField,
    });
  }

  return results;
}

/** Input types worth injecting a probe value into. Excludes password
 *  (never overwrite credentials), hidden (not user-controlled input), and
 *  every non-text control (submit/button/checkbox/radio/file/image/reset)
 *  that can't carry an arbitrary string. */
const PROBEABLE_TYPES = new Set([
  "text",
  "search",
  "email",
  "tel",
  "url",
  "number",
  "",
]);

export interface DiscoveredForm {
  /** Absolute URL the form submits to. */
  action: string;
  method: "GET" | "POST";
  /** Every hidden field, carried through unchanged so a probe submission
   *  still passes CSRF tokens and other required hidden state. */
  hiddenFields: Record<string, string>;
  /** Names of fields worth probing with a canary value (see
   *  lib/scanner/checks/page-checks -- the reflected-input probe walks this
   *  list). Password fields are deliberately never included. */
  testableFields: string[];
}

/**
 * Find every form on the page and describe its submittable, non-secret
 * input surface, for checks that need an actual place to try a value (e.g.
 * a reflected-input/XSS probe) rather than just locating a login form.
 *
 * Unlike `findLoginFormCandidates`, this does not require a password field
 * or a resolvable identifier -- a search box, contact form, or comment
 * form with no password input is a candidate here, and none of those are
 * candidates there. A form with zero testable fields (e.g. only a submit
 * button) is still returned with an empty `testableFields` array rather
 * than dropped, so a caller counting "forms on this page" gets an accurate
 * count even if none of them are useful to probe.
 */
export function findAllForms(html: string, baseUrl: string): DiscoveredForm[] {
  const results: DiscoveredForm[] = [];
  for (const form of formBlocks(html)) {
    const attrs = form.attrs;
    const inputs = parseInputs(form.body);

    const hiddenFields: Record<string, string> = {};
    const testableFields: string[] = [];
    for (const input of inputs) {
      if (input.type === "hidden") {
        hiddenFields[input.name] = input.value;
      } else if (PROBEABLE_TYPES.has(input.type)) {
        testableFields.push(input.name);
      }
    }

    const rawAction = attrs.action || baseUrl;
    let action: string;
    try {
      action = new URL(rawAction, baseUrl).href;
    } catch {
      continue;
    }

    const textareas = tagAttributes(form.body, "textarea")
      .map((a) => a.name ?? "")
      .filter(Boolean);
    const selects: string[] = [];
    let riskySelect = false;
    for (const el of tagElements(form.body, "select")) {
      const { name } = startTagAttributes(openingTagOf(el));
      const chosen = selectDefault(el);
      if (!name || !chosen) continue;
      // Left out, as every select was before these were read.
      if (chosen.risky) {
        riskySelect = true;
        continue;
      }
      hiddenFields[name] = chosen.value;
      selects.push(name);
    }
    if (
      testableFields.length > 0 ||
      (!riskySelect && !riskyToOpen(form.body, action, hiddenFields))
    ) {
      testableFields.push(...textareas);
      // A made-up choice is mostly refused, so only when there is nothing else.
      if (testableFields.length === 0) testableFields.push(...selects);
    }

    // As the HTML standard has it: a form that names no method is a GET, and
    // method="dialog" only closes a dialog and sends nothing. The login form
    // above keeps POST as its guess, so a password never lands in an address.
    const named = (attrs.method ?? "").toLowerCase();
    if (named === "dialog") continue;
    const method = named === "post" ? "POST" : "GET";

    results.push({ action, method, hiddenFields, testableFields });
  }
  return results;
}

/**
 * Find the login form and describe how to submit it. Returns the first
 * candidate `findLoginFormCandidates` finds; use that function directly
 * when the caller needs to know whether the page held more than one.
 */
export function parseLoginForm(
  html: string,
  baseUrl: string,
  options: {
    configuredIdentifier?: string;
    configuredSecret?: string;
    submitUrl?: string;
  } = {},
): ParsedLoginForm | null {
  return findLoginFormCandidates(html, baseUrl, options)[0] ?? null;
}

function pickByName(
  inputs: ParsedInput[],
  configured: string | undefined,
): string | null {
  if (!configured) return null;
  const found = inputs.find((input) => input.name === configured);
  return found ? found.name : null;
}

function pickIdentifier(
  inputs: ParsedInput[],
  secretField: string,
): string | null {
  const usable = inputs.filter(
    (input) =>
      input.name !== secretField &&
      input.type !== "hidden" &&
      input.type !== "password" &&
      input.type !== "submit" &&
      input.type !== "button" &&
      input.type !== "checkbox" &&
      input.type !== "radio",
  );

  for (const wanted of IDENTIFIER_NAMES) {
    const found = usable.find(
      (input) => input.name.toLowerCase() === wanted.toLowerCase(),
    );
    if (found) return found.name;
  }

  const byType = usable.find((input) => IDENTIFIER_TYPES.has(input.type));
  return byType ? byType.name : null;
}
