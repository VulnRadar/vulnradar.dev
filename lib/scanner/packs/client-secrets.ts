import type { CheckHit, CodeExample } from "../check-types";
import { excerpt, lineAt } from "../check-types";
import {
  extractScriptContents,
  redactSecret,
  shannonEntropy,
  stripExampleContent,
} from "../_helpers";
import { isChosenPassword } from "../checks/code";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import type { PageContext } from "../page-context";
import type { CheckPack, PackPageCheck } from "./types";

/**
 * Check pack: secrets shipped to the client.
 *
 * Only providers and validations the older secret checks lack
 * (checks/secrets-extended.ts, checks/code.ts's hardcoded-secrets and
 * page-checks/leaked-secrets.ts). Each matches a format that prose and
 * placeholders do not produce: a provider prefix of its own, or a structure
 * the check verifies (a checksum, a decoded id, a decoded claim). A token
 * never leaves here whole: findings show the provider, where it was and its
 * first and last four characters.
 *
 * What each list holds: lib/scanner/packs/types.ts.
 */

// ── What the checks read ───────────────────────────────────────────────────

/**
 * The page with documentation examples taken out (<pre>, <code> and the like,
 * so a docs page showing a token does not count), plus its authored inline
 * scripts, where a leaked key usually sits. The same view the older provider
 * detectors read, built once per body for the whole pack.
 */
const lastSearch = globalSingleton(
  "vulnradar.scanner.packs.client-secrets.searchText",
  () => ({ body: null as string | null, text: "" }),
);
function searchText(body: string): string {
  if (body !== lastSearch.body) {
    lastSearch.text = [
      stripExampleContent(body),
      ...extractScriptContents(body),
    ].join("\n");
    lastSearch.body = body;
  }
  return lastSearch.text;
}

// The words and shapes a documentation value is built from. Real tokens are
// random, so none of these turns up in one often enough to matter.
const PLACEHOLDER =
  /x{4}|example|sample|dummy|placeholder|your|fake|redacted|(.)\1{5}/i;

function looksLikePlaceholder(token: string): boolean {
  return PLACEHOLDER.test(token) || shannonEntropy(token) < 3;
}

interface Found {
  token: string;
  /** What the check learned beyond the token, already safe to show. */
  detail: string;
  /** Raw page text the token was read from, when it is not the token as is. */
  anchor?: string;
}

/**
 * Up to five distinct tokens the pattern finds. `accept` returns null to
 * reject a match, or a short detail (empty when there is none) to keep it.
 */
function scan(
  ctx: PageContext,
  pattern: RegExp,
  accept?: (token: string, text: string, at: number) => string | null,
): Found[] {
  const text = searchText(ctx.body);
  const found: Found[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(pattern)) {
    const token = m[0];
    if (seen.has(token)) continue;
    seen.add(token);
    if (looksLikePlaceholder(token)) continue;
    const detail = accept ? accept(token, text, m.index ?? 0) : "";
    if (detail === null) continue;
    found.push({ token, detail });
    if (found.length >= 5) break;
  }
  return found;
}

function where(ctx: PageContext, f: Pick<Found, "token" | "anchor">): string {
  if (!ctx.isHtml) return "the response body";
  return ctx.inlineScript.includes(f.anchor ?? f.token)
    ? "an inline script"
    : "the page markup";
}

/** One hit for every token found, in the provider's words, redacted. */
function report(
  ctx: PageContext,
  label: string,
  found: Found[],
): CheckHit | null {
  if (found.length === 0) return null;
  const shown = (f: Found) =>
    redactSecret(f.token) + (f.detail ? `, ${f.detail}` : "");
  const [first] = found;
  const more = found.length > 1 ? `, and ${found.length - 1} more` : "";
  return {
    evidence: `${label} in ${where(ctx, first)}: ${shown(first)}${more}.`,
    excerpts: found.map((f) =>
      excerpt(
        label,
        shown(f),
        lineAt(ctx.body, ctx.body.indexOf(f.anchor ?? f.token)),
      ),
    ),
  };
}

// A token starts and ends where a run of token characters does, so a match
// inside a longer random run (a hash, an inlined image) is not one.
const B = String.raw`(?<![A-Za-z0-9_-])`;
const E = String.raw`(?![A-Za-z0-9_-])`;
const bounded = (source: string) => new RegExp(B + source + E, "g");

/** The names a server's settings have. Any other name can be a label or a form field. */
const SERVER_PASSWORD =
  /\b((?:[A-Z][A-Z0-9]{0,20}_){0,3}(?:DB|DATABASE|POSTGRES|PG|MYSQL|MARIADB|MONGO|MONGODB|REDIS|SMTP|MAIL|EMAIL|ADMIN|ROOT|FTP|SFTP|SSH|LDAP)_(?:[A-Z]{1,12}_)?PASS(?:WORD)?)["']?\s{0,5}[:=]\s{0,5}(["'])([^"'\s]{6,100})\2/g;
const SERVER_SECRET =
  /\b((?:[A-Z][A-Z0-9]{0,20}_){0,3}(?:(?:JWT|SESSION|NEXTAUTH|AUTH|COOKIE|WEBHOOK|SIGNING|APP|CLIENT|CRON|TOKEN)_SECRET(?:_KEY)?|ENCRYPTION_KEY|TWILIO_AUTH_TOKEN)|(?:jwt|session|cookie)Secret|twilioAuthToken|[a-z]{3,12}ClientSecret)["']?\s{0,5}[:=]\s{0,5}(["'])([\w+/=.-]{16,128})\2/g;
/** Formats that a check of their own reports. */
const OWN_FORMAT = /^(?:GOCSPX-|[a-z]{2,6}_)/;

function serverSettings(ctx: PageContext): CheckHit | null {
  if (!ctx.isHtml && !ctx.isJson && !/javascript/.test(ctx.contentType ?? ""))
    return null;
  // Most pages hold none of these, and the two patterns are slow to say so.
  if (
    !/_PASS|_SECRET|_KEY|_TOKEN|Secret["']?\s{0,5}[:=]|AuthToken/.test(ctx.body)
  )
    return null;
  const text = searchText(ctx.body);
  const names = new Set<string>();
  for (const [, name, , value] of text.matchAll(SERVER_PASSWORD))
    if (isChosenPassword(value!)) names.add(name!);
  for (const [, name, , value] of text.matchAll(SERVER_SECRET))
    if (
      /\d/.test(value!) &&
      /[a-z]/i.test(value!) &&
      !/PAYPAL|STRIPE/.test(name!) &&
      !OWN_FORMAT.test(value!) &&
      !/change|replace/i.test(value!) &&
      !looksLikePlaceholder(value!)
    )
      names.add(name!);
  if (names.size === 0) return null;
  const shown = [...names].slice(0, 5);
  return {
    evidence: `A setting meant for the server in ${where(ctx, { token: shown[0]! })}: ${shown.join(", ")}. The values are not repeated here.`,
    excerpts: shown.map((name) =>
      excerpt(name, `${name}: "..."`, lineAt(ctx.body, ctx.body.indexOf(name))),
    ),
  };
}

// ── Decoders for the checks that verify structure ──────────────────────────

/** base64 or base64url without padding, or null when it does not decode. */
function decodeBase64(value: string): string | null {
  try {
    const std = value.replace(/-/g, "+").replace(/_/g, "/");
    return atob(std + "=".repeat((4 - (std.length % 4)) % 4));
  } catch {
    return null;
  }
}

function decodeJson(value: string): Record<string, unknown> | null {
  const text = decodeBase64(value);
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE 802.3), the checksum GitHub's token format uses. */
export function crc32(value: string): number {
  let c = 0xffffffff;
  for (let i = 0; i < value.length; i++)
    c = CRC_TABLE[(c ^ value.charCodeAt(i)) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * A ghp_, gho_, ghu_, ghs_ or ghr_ token whose last six characters are the
 * base62 CRC-32 of the thirty before them, left-padded with zeros: the
 * checksum GitHub added so a token can be told from random text offline.
 */
export function githubChecksumValid(value: string): boolean {
  const body = value.slice(4);
  if (body.length !== 36) return false;
  let n = crc32(body.slice(0, 30));
  let encoded = "";
  do {
    encoded = BASE62[n % 62] + encoded;
    n = Math.floor(n / 62);
  } while (n > 0);
  return encoded.padStart(6, "0") === body.slice(30);
}

const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

/** A Bech32 string (BIP 173) whose checksum holds, case ignored. */
export function bech32Valid(value: string): boolean {
  const lower = value.toLowerCase();
  const sep = lower.lastIndexOf("1");
  if (sep < 1 || lower.length - sep < 7) return false;
  const hrp = lower.slice(0, sep);
  const data = Array.from(lower.slice(sep + 1), (c) => BECH32.indexOf(c));
  if (data.some((d) => d < 0)) return false;
  const values = [
    ...[...hrp].map((c) => c.charCodeAt(0) >> 5),
    0,
    ...[...hrp].map((c) => c.charCodeAt(0) & 31),
    ...data,
  ];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= BECH32_GEN[i];
  }
  return chk === 1;
}

const DISCORD_EPOCH = BigInt(1420070400000);

/**
 * The first segment of a Discord bot token is the bot's user id in base64:
 * a snowflake, digits only, whose timestamp falls between Discord's epoch
 * and now. Random text shaped like a token decodes to bytes, not that.
 */
function discordBotId(segment: string): string | null {
  const id = decodeBase64(segment);
  if (!id || !/^\d{17,20}$/.test(id)) return null;
  const at = (BigInt(id) >> BigInt(22)) + DISCORD_EPOCH;
  return at > DISCORD_EPOCH && at < BigInt(Date.now() + 86_400_000) ? id : null;
}

// The token Discord's own reference and the libraries built on it print as an
// example. It decodes to a real-looking id, so only its spelling rules it out.
// Written in two parts so the file holds no whole token for a secret scanner.
const DISCORD_DOCUMENTED_EXAMPLE =
  "MTk4NjIy" + "NDgzNDcxOTI1MjQ4.Cl2FMQ.ZnCjm1XVW7vRze4b7Cq4se7kKWs";

// ── Patterns ───────────────────────────────────────────────────────────────

const SLACK_APP = bounded(
  String.raw`xapp-\d-[A-Z0-9]{8,14}-\d{10,16}-[a-f0-9]{64}`,
);
const OPENAI_SERVICE = bounded(
  String.raw`sk-(?:svcacct|admin)-[A-Za-z0-9_-]{40,250}`,
);
const SHOPIFY = bounded(String.raw`shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}`);
// Not `bounded`: in a Bot API URL the id follows "bot" with no separator.
const TELEGRAM = new RegExp(
  String.raw`(?<![0-9])\d{6,12}:AA[A-Za-z0-9_-]{33}` + E,
  "g",
);
const DIGITALOCEAN_OAUTH = bounded(String.raw`do[or]_v1_[a-f0-9]{64}`);
const POSTMAN = bounded(String.raw`PMAK-[a-f0-9]{24}-[a-f0-9]{34}`);
const DOPPLER = bounded(
  String.raw`dp\.(?:pt|st|sa|ct|scim|audit)\.(?:[a-z0-9_-]{1,35}\.)?[A-Za-z0-9]{40,44}`,
);
const ATLASSIAN = bounded(String.raw`ATATT3[A-Za-z0-9_=-]{150,250}`);
const GRAFANA = new RegExp(
  B +
    String.raw`(?:glsa_[A-Za-z0-9]{32}_[A-Fa-f0-9]{8}|glc_eyJ[A-Za-z0-9+/]{30,400}={0,2})(?![A-Za-z0-9+/=_-])`,
  "g",
);
const SENTRY = new RegExp(
  B +
    String.raw`(?:sntrys_eyJ[A-Za-z0-9+/=]{20,800}_[A-Za-z0-9+/]{43}|sntryu_[a-f0-9]{64})(?![A-Za-z0-9+/=_-])`,
  "g",
);
const DATABRICKS = bounded(String.raw`dapi[a-f0-9]{32}(?:-\d)?`);
const PULUMI = bounded(String.raw`pul-[a-f0-9]{40}`);
const TERRAFORM = bounded(
  String.raw`[A-Za-z0-9]{14}\.atlasv1\.[A-Za-z0-9_=-]{60,70}`,
);
const VAULT = bounded(
  String.raw`(?:hvs\.[A-Za-z0-9_-]{90,120}|hvb\.[A-Za-z0-9_-]{138,300})`,
);
const SUPABASE_SECRET = bounded(String.raw`sb_secret_[A-Za-z0-9_-]{24,64}`);
/** Services whose keys carry a prefix and a length of their own. */
const SERVICE_KEYS: { name: string; re: RegExp }[] = [
  { name: "Notion", re: bounded(String.raw`ntn_[0-9]{11}[A-Za-z0-9]{35}`) },
  {
    name: "Brevo",
    re: bounded(String.raw`xkeysib-[a-f0-9]{64}-[A-Za-z0-9]{16}`),
  },
  {
    name: "LangSmith",
    re: bounded(String.raw`lsv2_(?:pt|sk)_[a-f0-9]{32}_[a-f0-9]{10}`),
  },
  { name: "Buildkite", re: bounded(String.raw`bkua_[a-z0-9]{40}`) },
  { name: "Prefect", re: bounded(String.raw`pnu_[A-Za-z0-9]{36}`) },
  { name: "ClickHouse Cloud", re: bounded(String.raw`4b1d[A-Za-z0-9]{38}`) },
  { name: "EasyPost", re: bounded(String.raw`EZAK[A-Za-z0-9]{54}`) },
];
/** Random keys mix digits in; a run of words in the same shape does not. */
const withDigits = (token: string) =>
  /\d/.test(token.slice(token.indexOf("_", 3) + 1)) ? "" : null;
const SHIPPO = bounded(String.raw`shippo_live_[a-f0-9]{40}`);
const CONTENTFUL = bounded(String.raw`CFPAT-[A-Za-z0-9_-]{43}`);
const AIRTABLE = bounded(String.raw`pat[A-Za-z0-9]{14}\.[a-f0-9]{64}`);
const FIGMA = bounded(String.raw`figd_[A-Za-z0-9_-]{36,48}`);
const AGE = bounded(
  String.raw`AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}`,
);
const DYNATRACE = bounded(String.raw`dt0c01\.[A-Z0-9]{24}\.[A-Z0-9]{64}`);
const FLUTTERWAVE = bounded(String.raw`FLWSECK-[a-f0-9]{32}-X`);
const GITHUB = bounded(String.raw`gh[pousr]_[A-Za-z0-9]{36}`);
const DISCORD = bounded(
  String.raw`[MNO][A-Za-z0-9_-]{22,26}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,40}`,
);
const JWT = bounded(
  String.raw`eyJ[A-Za-z0-9_-]{10,200}\.eyJ[A-Za-z0-9_-]{20,1000}\.[A-Za-z0-9_-]{20,200}`,
);
const PRIVATE_KEY_BEGIN = "-----BEGIN PRIVATE KEY-----";
const PRIVATE_KEY_END = "-----END PRIVATE KEY-----";
const SERVICE_ACCOUNT_EMAIL =
  /[a-z][a-z0-9-]{4,29}@[a-z][a-z0-9-]{4,29}\.iam\.gserviceaccount\.com/;

/** Every pattern above, for the linear-time test. */
export const PATTERNS: readonly RegExp[] = [
  SERVER_PASSWORD,
  SERVER_SECRET,
  OWN_FORMAT,
  SLACK_APP,
  OPENAI_SERVICE,
  SHOPIFY,
  TELEGRAM,
  DIGITALOCEAN_OAUTH,
  POSTMAN,
  DOPPLER,
  ATLASSIAN,
  GRAFANA,
  SENTRY,
  DATABRICKS,
  PULUMI,
  TERRAFORM,
  VAULT,
  SHIPPO,
  CONTENTFUL,
  AIRTABLE,
  FIGMA,
  AGE,
  DYNATRACE,
  FLUTTERWAVE,
  GITHUB,
  DISCORD,
  JWT,
  SERVICE_ACCOUNT_EMAIL,
];

/**
 * A Google service account key file: the PEM private key with a body of the
 * length a real RSA key has, and a client_email on iam.gserviceaccount.com
 * beside it. Read with or without the JSON escaped into a string.
 */
function serviceAccountKeys(ctx: PageContext): Found[] {
  const text = searchText(ctx.body);
  const found: Found[] = [];
  let from = 0;
  let end = -1;
  while (found.length < 5) {
    const begin = text.indexOf(PRIVATE_KEY_BEGIN, from);
    if (begin === -1) break;
    const start = begin + PRIVATE_KEY_BEGIN.length;
    from = start;
    // One forward search for the END marker serves every BEGIN before it, so
    // a page of BEGIN markers with no END is read once, not once per marker.
    if (end < start) end = text.indexOf(PRIVATE_KEY_END, start);
    if (end === -1) break;
    if (end - start > 8000) continue;
    const keyBody = text.slice(start, end).replace(/\\\\n|\\n|\\r|\s/g, "");
    if (!/^[A-Za-z0-9+/]{600,}={0,2}$/.test(keyBody)) continue;
    const near = text.slice(Math.max(0, begin - 3000), end + 3000);
    if (!/service_account/.test(near)) continue;
    const email = near.match(SERVICE_ACCOUNT_EMAIL)?.[0];
    if (!email || looksLikePlaceholder(keyBody)) continue;
    found.push({
      token: keyBody,
      detail: `for ${email}`,
      anchor: text.slice(begin, start + 64),
    });
  }
  return found;
}

// ── Shared metadata ────────────────────────────────────────────────────────

const OWASP_SECRETS =
  "https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html";
const CWE_798 = "https://cwe.mitre.org/data/definitions/798.html";

const SERVER_SIDE =
  "Make the call from your server, where the token lives in an environment variable, and have the page call your server instead.";

type Meta = Omit<PackPageCheck, "id" | "run">;

function secret(
  m: Pick<
    Meta,
    | "title"
    | "severity"
    | "description"
    | "riskImpact"
    | "explanation"
    | "evidenceNote"
  > & {
    rotate: string;
    code: CodeExample;
    references: string[];
    evidenceClass?: Meta["evidenceClass"];
    confidence?: number;
    dedupeGroup?: string;
  },
): Meta {
  return {
    title: m.title,
    category: "secrets-extended",
    severity: m.severity,
    method: "body-pattern",
    needs: ["body"],
    description: m.description,
    riskImpact: m.riskImpact,
    explanation: m.explanation,
    fixSteps: [
      m.rotate,
      SERVER_SIDE,
      "Search the rest of the site and its repository for the same value: a token that reached one page usually came from a shared config file.",
    ],
    codeExamples: [m.code],
    references: [...m.references, CWE_798, OWASP_SECRETS],
    cwe: "CWE-798",
    owasp: "A07:2021",
    evidenceClass: m.evidenceClass ?? "proof",
    evidenceNote: m.evidenceNote,
    tier: "exploitable",
    ...(m.confidence === undefined ? {} : { confidence: m.confidence }),
    ...(m.dedupeGroup ? { dedupeGroup: m.dedupeGroup } : {}),
  };
}

const proxy = (label: string, env: string, call: string): CodeExample => ({
  label,
  language: "typescript",
  code: `// app/api/${label.toLowerCase().split(" ")[0]}/route.ts: runs on the server, the token never reaches the page\nexport async function POST(req: Request) {\n  const token = process.env.${env}!;\n  ${call}\n}`,
});

// ── The checks ─────────────────────────────────────────────────────────────

export const pack: CheckPack = {
  pageChecks: [
    {
      ...secret({
        title: "Server setting with a secret is sent to the browser",
        severity: "high",
        description:
          "Settings the site sends to every visitor include one only a server should have, such as a mail password or a session secret.",
        riskImpact:
          "Anyone can read the value in the page source. With a session or JWT secret they can sign themselves in as any user, and with a database or mail password they can use that service directly.",
        explanation:
          "Front ends often load their settings from window._env_, env.js or config.json, and it is easy to pass on the server's settings along with the public ones. The name says what the value opens, and the value itself is random or a chosen password, not a placeholder.",
        evidenceNote:
          "The name of the setting says it belongs on a server; whether the value still works was not tried.",
        rotate:
          "Change the value now, then send the browser a short list of public settings instead of everything the server has.",
        code: {
          label: "Sending only public settings",
          language: "typescript",
          code: '// app/env.js/route.ts: name every setting the browser needs, never pass on process.env\nexport function GET() {\n  const settings = { apiUrl: process.env.PUBLIC_API_URL };\n  return new Response(`window._env_ = ${JSON.stringify(settings)}`, {\n    headers: { "Content-Type": "text/javascript" },\n  });\n}',
        },
        references: [
          "https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html",
        ],
        evidenceClass: "observed",
        confidence: 88,
        dedupeGroup: "nuxt-state-secret",
      }),
      id: "client-secret-server-setting",
      run: (ctx) => serverSettings(ctx),
    },
    {
      ...secret({
        title: "Slack app-level token in the page",
        severity: "high",
        description:
          "The page carries a Slack app-level token (xapp-), the credential an app uses to open a Socket Mode connection.",
        riskImpact:
          "With the token anyone can open the app's Socket Mode connection and receive the events Slack sends it: messages, mentions, slash commands and button clicks from every workspace the app is in. Whoever connects also gets to acknowledge those events, so the real app stops seeing them.",
        explanation:
          "Slack issues app-level tokens with the xapp- prefix, a version digit, the app id, a numeric id and 64 hex characters. That shape comes from Slack's token service, not from prose. It is never meant for a browser: Socket Mode runs in a server process.",
        evidenceNote:
          "A Slack token in its own xapp- format, which documentation placeholders do not produce.",
        rotate:
          "Revoke the token under Basic Information, App-Level Tokens in the app's settings at api.slack.com, and generate a new one.",
        code: proxy(
          "Slack socket client",
          "SLACK_APP_TOKEN",
          "// Socket Mode belongs in a long-running server process, e.g. @slack/bolt with appToken: token",
        ),
        references: [
          "https://api.slack.com/authentication/token-types",
          "https://api.slack.com/apis/socket-mode",
        ],
      }),
      id: "client-secret-slack-app-token",
      run: (ctx) =>
        report(ctx, "A Slack app-level token", scan(ctx, SLACK_APP)),
    },
    {
      ...secret({
        title: "OpenAI service account or admin key in the page",
        severity: "critical",
        description:
          "The page carries an OpenAI service account key (sk-svcacct-) or admin key (sk-admin-).",
        riskImpact:
          "A service account key spends the organization's credit on any model and reads the files, assistants and fine-tunes its project holds. An admin key manages the organization itself: it creates and deletes keys, invites users and changes project limits.",
        explanation:
          "OpenAI's current keys carry their kind in the prefix and the marker T3BlbkFJ (base64 for OpenAI) in the body. The check needs both, so a string that merely starts with sk- does not count. Neither kind of key is meant for a browser: OpenAI's own guidance is to call the API from your backend.",
        evidenceNote:
          "An OpenAI key in its own sk-svcacct- or sk-admin- format with the provider's marker inside.",
        rotate:
          "Delete the key in the OpenAI dashboard (Project settings, Service accounts, or Organization, Admin keys) and create a new one.",
        code: proxy(
          "OpenAI proxy",
          "OPENAI_API_KEY",
          "const res = await fetch('https://api.openai.com/v1/responses', {\n    method: 'POST',\n    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },\n    body: await req.text(),\n  });\n  return new Response(res.body, { status: res.status });",
        ),
        references: [
          "https://platform.openai.com/docs/api-reference/authentication",
          "https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety",
        ],
      }),
      id: "client-secret-openai-service-key",
      run: (ctx) =>
        report(
          ctx,
          "An OpenAI service account or admin key",
          scan(ctx, OPENAI_SERVICE, (t) =>
            t.includes("T3BlbkFJ") ? "" : null,
          ),
        ),
    },
    {
      ...secret({
        title: "Shopify Admin API token or app secret in the page",
        severity: "critical",
        description:
          "The page carries a Shopify Admin API access token (shpat_, shpca_, shppa_) or an app's shared secret (shpss_).",
        riskImpact:
          "An Admin API token acts on the store with every scope the app was granted: orders, customers with their addresses and phone numbers, products, prices and discounts. A shared secret signs webhooks and OAuth exchanges, so it lets anyone forge requests the app trusts as coming from Shopify.",
        explanation:
          "Shopify prefixes its private credentials (shpat_ for custom and private app tokens, shpca_ and shppa_ for older kinds, shpss_ for the shared secret) and follows them with 32 hex characters. The Storefront API token, which Shopify does put in pages, has no prefix and is not matched here.",
        evidenceNote:
          "A Shopify credential in its own shpat_, shpca_, shppa_ or shpss_ format.",
        rotate:
          "Uninstall and reinstall the custom app, or rotate the token in the app's API credentials page, and rotate the API secret key.",
        code: proxy(
          "Shopify admin call",
          "SHOPIFY_ADMIN_TOKEN",
          "const res = await fetch(`https://${process.env.SHOP}.myshopify.com/admin/api/2025-01/graphql.json`, {\n    method: 'POST',\n    headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' },\n    body: await req.text(),\n  });\n  return Response.json(await res.json());",
        ),
        references: [
          "https://shopify.dev/docs/api/usage/authentication",
          "https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/generate-app-access-tokens-admin",
        ],
      }),
      id: "client-secret-shopify-admin-token",
      run: (ctx) =>
        report(ctx, "A Shopify Admin API credential", scan(ctx, SHOPIFY)),
    },
    {
      ...secret({
        title: "Telegram bot token in the page",
        severity: "high",
        description:
          "The page carries a Telegram bot token: the bot's numeric id, a colon and a 35-character secret, next to the Bot API or the word Telegram.",
        riskImpact:
          "The token is the bot. Anyone holding it can read every message sent to the bot through getUpdates, send messages as it to every chat it is in, and change its webhook so the real service stops receiving anything.",
        explanation:
          "BotFather issues tokens as the bot's id, a colon and a secret that starts with AA. The check only counts that shape inside a Bot API URL (api.telegram.org/bot<token>) or right after a mention of Telegram, so a timestamp or a ratio with a colon in it does not count. The class is inferred rather than proof because the shape has no provider prefix of its own.",
        evidenceNote:
          "A token in Telegram's bot format beside a Bot API URL or a mention of Telegram.",
        evidenceClass: "inferred",
        confidence: 78,
        rotate:
          "Send /revoke to @BotFather for the bot, which issues a new token and kills the old one.",
        code: proxy(
          "Telegram send",
          "TELEGRAM_BOT_TOKEN",
          "const { chatId, text } = await req.json();\n  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {\n    method: 'POST',\n    headers: { 'Content-Type': 'application/json' },\n    body: JSON.stringify({ chat_id: chatId, text }),\n  });\n  return new Response(null, { status: 204 });",
        ),
        references: [
          "https://core.telegram.org/bots/api#authorizing-your-bot",
          "https://core.telegram.org/bots/features#botfather",
        ],
      }),
      id: "client-secret-telegram-bot-token",
      run: (ctx) =>
        report(
          ctx,
          "A Telegram bot token",
          scan(ctx, TELEGRAM, (_t, text, at) => {
            const before = text.slice(Math.max(0, at - 120), at).toLowerCase();
            return before.endsWith("/bot") || before.includes("telegram")
              ? ""
              : null;
          }),
        ),
    },
    {
      ...secret({
        title: "DigitalOcean OAuth token in the page",
        severity: "critical",
        description:
          "The page carries a DigitalOcean OAuth access token (doo_v1_) or refresh token (dor_v1_).",
        riskImpact:
          "An OAuth token acts on the account with the scopes the app was granted, usually read and write: create and destroy Droplets, databases and Spaces, read their connection details. A refresh token keeps minting new access tokens until it is revoked.",
        explanation:
          "DigitalOcean prefixes its tokens by kind: dop_v1_ for personal access tokens (which secret-digitalocean-pat already reports), doo_v1_ for OAuth access tokens and dor_v1_ for refresh tokens, each followed by 64 hex characters. This check covers the two the older one does not.",
        evidenceNote:
          "A DigitalOcean token in its own doo_v1_ or dor_v1_ format.",
        rotate:
          "Revoke the app's authorization under Settings, Applications and API in the DigitalOcean control panel, which invalidates its access and refresh tokens.",
        code: proxy(
          "DigitalOcean call",
          "DIGITALOCEAN_TOKEN",
          "const res = await fetch('https://api.digitalocean.com/v2/droplets', {\n    headers: { Authorization: `Bearer ${token}` },\n  });\n  return Response.json(await res.json());",
        ),
        references: [
          "https://docs.digitalocean.com/reference/api/oauth/",
          "https://docs.digitalocean.com/reference/api/create-personal-access-token/",
        ],
      }),
      id: "client-secret-digitalocean-oauth-token",
      run: (ctx) =>
        report(
          ctx,
          "A DigitalOcean OAuth token",
          scan(ctx, DIGITALOCEAN_OAUTH),
        ),
    },
    {
      ...secret({
        title: "Postman API key in the page",
        severity: "high",
        description: "The page carries a Postman API key (PMAK-).",
        riskImpact:
          "The key reads and edits everything its owner can in Postman: workspaces, collections, and the environments that hold the API keys and passwords those collections send. Teams keep production credentials in environments, so one key often leads to several more.",
        explanation:
          "Postman API keys are PMAK-, 24 hex characters, a hyphen and 34 more. They authenticate the Postman API as the user who made them, with no scope narrower than the user.",
        evidenceNote: "A Postman API key in its own PMAK- format.",
        rotate:
          "Delete the key under Settings, API keys in Postman, then check the environments it could read for credentials to rotate too.",
        code: proxy(
          "Postman call",
          "POSTMAN_API_KEY",
          "const res = await fetch('https://api.getpostman.com/collections', {\n    headers: { 'X-API-Key': token },\n  });\n  return Response.json(await res.json());",
        ),
        references: [
          "https://learning.postman.com/docs/developer/postman-api/authentication/",
        ],
      }),
      id: "client-secret-postman-api-key",
      run: (ctx) => report(ctx, "A Postman API key", scan(ctx, POSTMAN)),
    },
    {
      ...secret({
        title: "Doppler token in the page",
        severity: "critical",
        description:
          "The page carries a Doppler token (dp.pt., dp.st., dp.sa., dp.ct., dp.scim. or dp.audit.).",
        riskImpact:
          "Doppler is a secrets manager, so its token is a key to other keys. A service token reads every secret in its config; a personal or service account token reads every project its owner can, and can change them.",
        explanation:
          "Doppler names the kind of token in its prefix: dp.pt. personal, dp.st. service (sometimes with the environment after it), dp.sa. service account, dp.ct. CLI, then a 40 to 44 character random part. A secrets manager's token in a page undoes the reason for having one.",
        evidenceNote:
          "A Doppler token in its own dp. format, which names the kind of token.",
        rotate:
          "Revoke the token in the Doppler dashboard (the config's Access tab for a service token, or your account's tokens page), then rotate the secrets it could read.",
        code: proxy(
          "Doppler read",
          "DOPPLER_TOKEN",
          "// Better still: inject secrets at deploy time with `doppler run -- node server.js`\n  const res = await fetch('https://api.doppler.com/v3/configs/config/secrets/download?format=json', {\n    headers: { Authorization: `Bearer ${token}` },\n  });\n  return new Response(null, { status: res.ok ? 204 : 502 });",
        ),
        references: [
          "https://docs.doppler.com/reference/auth-token-formats",
          "https://docs.doppler.com/docs/service-tokens",
        ],
      }),
      id: "client-secret-doppler-token",
      run: (ctx) => report(ctx, "A Doppler token", scan(ctx, DOPPLER)),
    },
    {
      ...secret({
        title: "Atlassian API token in the page",
        severity: "high",
        description:
          "The page carries an Atlassian account API token (ATATT3).",
        riskImpact:
          "Paired with the account's email address, which pages often show too, the token signs in to Jira, Confluence and Bitbucket's APIs as that person: every issue, page and attachment they can see, and every change they are allowed to make.",
        explanation:
          "Atlassian API tokens start ATATT3 and run to about 190 characters, ending in a checksum. The token has no scopes of its own: it is the account.",
        evidenceNote: "An Atlassian API token in its own ATATT3 format.",
        rotate:
          "Revoke the token at id.atlassian.com under Security, API tokens, and create a new one with an expiry.",
        code: proxy(
          "Jira call",
          "ATLASSIAN_API_TOKEN",
          "const auth = btoa(`${process.env.ATLASSIAN_EMAIL}:${token}`);\n  const res = await fetch(`https://${process.env.ATLASSIAN_SITE}/rest/api/3/myself`, {\n    headers: { Authorization: `Basic ${auth}` },\n  });\n  return Response.json(await res.json());",
        ),
        references: [
          "https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/",
        ],
      }),
      id: "client-secret-atlassian-api-token",
      run: (ctx) => report(ctx, "An Atlassian API token", scan(ctx, ATLASSIAN)),
    },
    {
      ...secret({
        title: "Grafana service account or Cloud token in the page",
        severity: "high",
        description:
          "The page carries a Grafana service account token (glsa_) or a Grafana Cloud access policy token (glc_).",
        riskImpact:
          "A service account token acts on the Grafana instance with its role: read every dashboard and the data sources behind them, and with Editor or Admin change alerts, users and data source credentials. A Cloud token reads or writes the metrics, logs and traces its policy names.",
        explanation:
          "Grafana service account tokens are glsa_, 32 random characters, an underscore and an 8 hex character check value. Grafana Cloud tokens are glc_ followed by base64 JSON naming the stack and policy. A dashboard embed or a public snapshot needs neither.",
        evidenceNote: "A Grafana token in its own glsa_ or glc_ format.",
        rotate:
          "Delete the token under Administration, Service accounts in Grafana, or in the Grafana Cloud portal's access policies, and issue a new one.",
        code: proxy(
          "Grafana query",
          "GRAFANA_TOKEN",
          "const res = await fetch(`${process.env.GRAFANA_URL}/api/ds/query`, {\n    method: 'POST',\n    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },\n    body: await req.text(),\n  });\n  return Response.json(await res.json());",
        ),
        references: [
          "https://grafana.com/docs/grafana/latest/administration/service-accounts/",
          "https://grafana.com/docs/grafana-cloud/security-and-account-management/authentication-and-permissions/access-policies/",
        ],
      }),
      id: "client-secret-grafana-token",
      run: (ctx) => report(ctx, "A Grafana token", scan(ctx, GRAFANA)),
    },
    {
      ...secret({
        title: "Sentry auth token in the page",
        severity: "high",
        description:
          "The page carries a Sentry organization auth token (sntrys_) or user auth token (sntryu_). This is not the DSN, which Sentry means to be public.",
        riskImpact:
          "An organization token uploads releases and source maps, so anyone holding it can replace the maps the team reads stack traces through. A user token acts as that person on the Sentry API: it reads every event, with the request data, cookies and user details the SDK captured.",
        explanation:
          "Sentry's auth tokens carry their own prefix: sntrys_ and a base64 payload naming the organization for org tokens, sntryu_ and 64 hex characters for user tokens. They usually reach a page through a build plugin's config that was bundled by mistake. The DSN, which pages do carry on purpose, has neither prefix.",
        evidenceNote:
          "A Sentry auth token in its own sntrys_ or sntryu_ format, not a DSN.",
        rotate:
          "Revoke the token under Settings, Auth Tokens (organization) or User Settings, Personal Tokens in Sentry, and keep the new one in the build's environment only.",
        code: {
          label: "Upload source maps at build time, not from the page",
          language: "bash",
          code: '# CI only: the token is a build secret and never reaches the bundle\nSENTRY_AUTH_TOKEN="$SENTRY_AUTH_TOKEN" npx @sentry/cli sourcemaps upload ./dist',
        },
        references: ["https://docs.sentry.io/account/auth-tokens/"],
      }),
      id: "client-secret-sentry-auth-token",
      run: (ctx) =>
        report(
          ctx,
          "A Sentry auth token",
          scan(ctx, SENTRY, (t) => {
            if (t.startsWith("sntryu_")) return "";
            const payload = decodeJson(t.slice(7, t.lastIndexOf("_")));
            if (!payload || typeof payload.iat !== "number") return null;
            return typeof payload.org === "string" &&
              /^[a-z0-9-]{1,64}$/.test(payload.org)
              ? `for the organization ${payload.org}`
              : "";
          }),
        ),
    },
    {
      ...secret({
        title: "Databricks personal access token in the page",
        severity: "critical",
        description:
          "The page carries a Databricks personal access token (dapi followed by 32 hex characters).",
        riskImpact:
          "The token acts as its owner on the workspace's REST API: run notebooks and jobs on the company's compute, read the tables and files they can, and read the secrets scopes those jobs use.",
        explanation:
          "Databricks personal access tokens are dapi, 32 hex characters and sometimes a hyphen and a digit. The prefix is short, so the check needs the token to stand alone rather than sit inside a longer run, and the class is inferred rather than proof.",
        evidenceNote:
          "A Databricks token in its dapi format, standing on its own.",
        evidenceClass: "inferred",
        confidence: 75,
        rotate:
          "Revoke the token under User Settings, Developer, Access tokens in the workspace, or ask a workspace admin to revoke it through the Token Management API.",
        code: proxy(
          "Databricks query",
          "DATABRICKS_TOKEN",
          "const res = await fetch(`${process.env.DATABRICKS_HOST}/api/2.0/sql/statements`, {\n    method: 'POST',\n    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },\n    body: await req.text(),\n  });\n  return Response.json(await res.json());",
        ),
        references: ["https://docs.databricks.com/en/dev-tools/auth/pat.html"],
      }),
      id: "client-secret-databricks-token",
      run: (ctx) =>
        report(
          ctx,
          "A Databricks personal access token",
          scan(ctx, DATABRICKS),
        ),
    },
    {
      ...secret({
        title: "Pulumi access token in the page",
        severity: "critical",
        description:
          "The page carries a Pulumi Cloud access token (pul- followed by 40 hex characters).",
        riskImpact:
          "The token reads every stack its owner can, and a stack's state holds its outputs and decrypts its config secrets. It can also run updates, which change or destroy the cloud resources the stack manages.",
        explanation:
          "Pulumi Cloud access tokens are pul- and 40 hex characters. The prefix is short, so the check needs the token to stand on its own, and the class is inferred rather than proof.",
        evidenceNote: "A Pulumi token in its pul- format, standing on its own.",
        evidenceClass: "inferred",
        confidence: 75,
        rotate:
          "Delete the token under Access Tokens in Pulumi Cloud and review the stacks' recent updates for ones nobody ran.",
        code: {
          label: "Keep the token in CI, never in a bundle",
          language: "bash",
          code: '# CI secret, read by the Pulumi CLI from the environment\nexport PULUMI_ACCESS_TOKEN="$PULUMI_ACCESS_TOKEN"\npulumi up --yes --stack prod',
        },
        references: [
          "https://www.pulumi.com/docs/pulumi-cloud/access-management/access-tokens/",
        ],
      }),
      id: "client-secret-pulumi-token",
      run: (ctx) => report(ctx, "A Pulumi access token", scan(ctx, PULUMI)),
    },
    {
      ...secret({
        title: "Terraform Cloud API token in the page",
        severity: "critical",
        description:
          "The page carries an HCP Terraform (Terraform Cloud) API token, the form with .atlasv1. in the middle.",
        riskImpact:
          "A user or team token reads the workspaces it can see, their state files (which hold every resource attribute, passwords included) and their sensitive variables' names, and can queue runs that change the infrastructure. An organization token manages the organization's teams and workspaces.",
        explanation:
          "HCP Terraform tokens are 14 characters, .atlasv1., and 60 to 70 more. The middle segment is fixed by the service and does not occur in prose.",
        evidenceNote: "A Terraform Cloud token in its own .atlasv1. format.",
        rotate:
          "Delete the token under User Settings, Tokens (or the team's or organization's API token page) in HCP Terraform, and review recent runs.",
        code: {
          label: "Keep the token in the CLI config on the runner",
          language: "bash",
          code: '# CI secret only\nexport TF_TOKEN_app_terraform_io="$TF_API_TOKEN"\nterraform plan',
        },
        references: [
          "https://developer.hashicorp.com/terraform/cloud-docs/users-teams-organizations/api-tokens",
        ],
      }),
      id: "client-secret-terraform-cloud-token",
      // The fixed part first: the pattern starts on any word of 14 characters.
      run: (ctx) =>
        ctx.body.includes(".atlasv1.")
          ? report(ctx, "A Terraform Cloud API token", scan(ctx, TERRAFORM))
          : null,
    },
    {
      ...secret({
        title: "Supabase secret key in the page",
        severity: "critical",
        description:
          "The page carries a Supabase secret key (sb_secret_), which skips every row level security rule of the project.",
        riskImpact:
          "Anyone can read, change and delete every row of every table through the project's public API, list its users and open its private files. Row level security does not apply to this key, so correct rules do not help.",
        explanation:
          "Supabase issues two kinds of key. The publishable key (sb_publishable_) belongs in a page and is not reported. The secret key starts with sb_secret_ and is for servers only. The check needs the full key standing on its own, not the prefix a guide shows.",
        evidenceNote: "A Supabase key in its own sb_secret_ format.",
        rotate:
          "Create a new secret key under Project Settings, API Keys, move the server to it, then delete the old one.",
        code: proxy(
          "Orders query",
          "SUPABASE_SECRET_KEY",
          "const db = createClient(process.env.SUPABASE_URL!, token);\n  const { data } = await db.from('orders').select('id, total').eq('user_id', await signedInUser(req));\n  return Response.json(data);",
        ),
        references: ["https://supabase.com/docs/guides/api/api-keys"],
      }),
      id: "client-secret-supabase-secret-key",
      run: (ctx) =>
        report(
          ctx,
          "A Supabase secret key",
          scan(ctx, SUPABASE_SECRET, withDigits),
        ),
    },
    {
      ...secret({
        title: "Live API key of a connected service in the page",
        severity: "high",
        description:
          "The page carries a live API key of Notion, Brevo, LangSmith, Buildkite, Prefect, ClickHouse Cloud or EasyPost.",
        riskImpact:
          "The key does what its owner can do in that service: read the workspace's pages, send email to its contacts, read the prompts and answers it logged, start builds or buy postage. The service cannot tell a stranger from the site.",
        explanation:
          "Each of these services issues keys with a prefix and a length of its own, and none of them is meant for a browser. The finding names the service whose format matched. The check needs the whole key, so a prefix in a guide does not count.",
        evidenceNote:
          "A key in the format only the named service issues, standing on its own.",
        evidenceClass: "inferred",
        confidence: 75,
        rotate:
          "Delete the key in the settings of the service the finding names, and create a new one for the server.",
        code: proxy(
          "Newsletter signup",
          "BREVO_API_KEY",
          "const { email } = await req.json();\n  await fetch('https://api.brevo.com/v3/contacts', {\n    method: 'POST',\n    headers: { 'api-key': token, 'Content-Type': 'application/json' },\n    body: JSON.stringify({ email }),\n  });\n  return Response.json({ ok: true });",
        ),
        references: [
          "https://developers.notion.com/docs/authorization",
          "https://developers.brevo.com/docs/getting-started",
        ],
      }),
      id: "client-secret-service-api-key",
      run(ctx) {
        for (const { name, re } of SERVICE_KEYS) {
          const hit = report(ctx, `A ${name} API key`, scan(ctx, re));
          if (hit) return hit;
        }
        return null;
      },
    },
    {
      ...secret({
        title: "HashiCorp Vault token in the page",
        severity: "critical",
        description:
          "The page carries a HashiCorp Vault service token (hvs.) or batch token (hvb.).",
        riskImpact:
          "A Vault token reads every secret its policies allow, from static key-value secrets to the database and cloud credentials Vault generates on request. A service token can also be renewed and used to create child tokens, so one leak can outlive the original.",
        explanation:
          "Since Vault 1.10, service tokens start hvs. and batch tokens hvb., followed by a long random body. Vault exists to keep exactly these values out of application code, so one in a page means a server-side token was bundled into the client.",
        evidenceNote: "A Vault token in its own hvs. or hvb. format.",
        rotate:
          "Revoke it with `vault token revoke <token>` (or revoke its accessor), then rotate the secrets its policies could read.",
        code: proxy(
          "Vault read",
          "VAULT_TOKEN",
          "const res = await fetch(`${process.env.VAULT_ADDR}/v1/secret/data/app`, {\n    headers: { 'X-Vault-Token': token },\n  });\n  return new Response(null, { status: res.ok ? 204 : 502 });",
        ),
        references: [
          "https://developer.hashicorp.com/vault/docs/concepts/tokens",
        ],
      }),
      id: "client-secret-vault-token",
      run: (ctx) => report(ctx, "A Vault token", scan(ctx, VAULT)),
    },
    {
      ...secret({
        title: "Shippo live API token in the page",
        severity: "high",
        description: "The page carries a Shippo live API token (shippo_live_).",
        riskImpact:
          "The token buys shipping labels charged to the account's card and reads every shipment and the names and home addresses on them.",
        explanation:
          "Shippo tokens name their mode: shippo_live_ or shippo_test_, then 40 hex characters. Only the live one is reported; a test token buys nothing.",
        evidenceNote: "A Shippo token in its own shippo_live_ format.",
        rotate:
          "Regenerate the live token under Settings, API in the Shippo dashboard.",
        code: proxy(
          "Shippo label",
          "SHIPPO_API_TOKEN",
          "const res = await fetch('https://api.goshippo.com/transactions/', {\n    method: 'POST',\n    headers: { Authorization: `ShippoToken ${token}`, 'Content-Type': 'application/json' },\n    body: await req.text(),\n  });\n  return Response.json(await res.json());",
        ),
        references: [
          "https://docs.goshippo.com/docs/guides_general/authentication/",
        ],
      }),
      id: "client-secret-shippo-live-token",
      run: (ctx) => report(ctx, "A Shippo live API token", scan(ctx, SHIPPO)),
    },
    {
      ...secret({
        title: "Contentful management token in the page",
        severity: "high",
        description:
          "The page carries a Contentful personal access token (CFPAT-), which authenticates the Content Management API.",
        riskImpact:
          "The token writes as well as reads: it can publish, change or delete any entry and asset in every space its owner can reach, which on a site built from Contentful means changing what the site says.",
        explanation:
          "Contentful's Content Delivery and Preview tokens are meant for the front end and carry no prefix. Management tokens start CFPAT- and are meant only for tooling and servers.",
        evidenceNote: "A Contentful management token in its own CFPAT- format.",
        rotate:
          "Revoke the token under Account settings, CMA tokens in Contentful, and use a Delivery API key in the page instead.",
        code: {
          label: "The page reads content with the delivery token",
          language: "typescript",
          code: "import { createClient } from 'contentful';\n\n// Delivery tokens are read-only and meant for the browser; CFPAT- tokens are not.\nconst client = createClient({\n  space: process.env.NEXT_PUBLIC_CONTENTFUL_SPACE!,\n  accessToken: process.env.NEXT_PUBLIC_CONTENTFUL_DELIVERY_TOKEN!,\n});",
        },
        references: [
          "https://www.contentful.com/developers/docs/references/authentication/",
        ],
      }),
      id: "client-secret-contentful-management-token",
      run: (ctx) =>
        report(ctx, "A Contentful management token", scan(ctx, CONTENTFUL)),
    },
    {
      ...secret({
        title: "Airtable personal access token in the page",
        severity: "high",
        description:
          "The page carries an Airtable personal access token (pat, 14 characters, a dot and 64 hex characters).",
        riskImpact:
          "The token reads, and usually writes, the records of every base its scopes name. Airtable bases often hold form submissions, customer lists and order data, so the page hands that table to anyone who reads its source.",
        explanation:
          "Airtable's personal access tokens are pat, a 14-character id, a dot and a 64 hex character secret. The old unprefixed API keys are retired; this shape is the current one.",
        evidenceNote:
          "An Airtable personal access token in its own pat format.",
        rotate:
          "Delete the token at airtable.com/create/tokens and create one scoped to the bases and actions the server needs.",
        code: proxy(
          "Airtable read",
          "AIRTABLE_TOKEN",
          "const res = await fetch(`https://api.airtable.com/v0/${process.env.AIRTABLE_BASE}/Products`, {\n    headers: { Authorization: `Bearer ${token}` },\n  });\n  return Response.json(await res.json());",
        ),
        references: [
          "https://airtable.com/developers/web/guides/personal-access-tokens",
        ],
      }),
      id: "client-secret-airtable-token",
      run: (ctx) =>
        report(ctx, "An Airtable personal access token", scan(ctx, AIRTABLE)),
    },
    {
      ...secret({
        title: "Figma personal access token in the page",
        severity: "high",
        description: "The page carries a Figma personal access token (figd_).",
        riskImpact:
          "The token reads every file its owner can open in Figma, often unreleased product designs, and with write scopes it posts comments and changes variables and dev resources.",
        explanation:
          "Figma personal access tokens start figd_. They are meant for scripts and plugins run by their owner, not for a page.",
        evidenceNote: "A Figma token in its own figd_ format.",
        rotate:
          "Revoke the token under Settings, Security, Personal access tokens in Figma.",
        code: proxy(
          "Figma file",
          "FIGMA_TOKEN",
          "const res = await fetch(`https://api.figma.com/v1/files/${process.env.FIGMA_FILE}`, {\n    headers: { 'X-Figma-Token': token },\n  });\n  return Response.json(await res.json());",
        ),
        references: ["https://www.figma.com/developers/api#authentication"],
      }),
      id: "client-secret-figma-token",
      run: (ctx) =>
        report(ctx, "A Figma personal access token", scan(ctx, FIGMA)),
    },
    {
      ...secret({
        title: "age secret key in the page",
        severity: "critical",
        description:
          "The page carries an age encryption secret key (AGE-SECRET-KEY-1) whose Bech32 checksum is valid.",
        riskImpact:
          "The key decrypts every file encrypted to its public key: backups, secrets files kept in a repository with sops or age, anything the team chose age to protect. Unlike a token, it cannot be revoked; the only fix is to re-encrypt the data to a new key.",
        explanation:
          "age writes secret keys in Bech32 with the AGE-SECRET-KEY- prefix, which ends in a six-character checksum. The check verifies that checksum, so a made-up or edited key does not count. The public key (age1...) is meant to be shared and is not reported.",
        evidenceNote:
          "An age secret key whose Bech32 checksum the scanner verified.",
        rotate:
          "Generate a new key with age-keygen, re-encrypt everything that was encrypted to the old public key, and delete the old copies.",
        code: {
          label:
            "Decrypt on the server, from a key file the web root cannot serve",
          language: "bash",
          code: "age-keygen -o /etc/app/age.key\nchmod 600 /etc/app/age.key\nage -d -i /etc/app/age.key secrets.json.age > /run/app/secrets.json",
        },
        references: [
          "https://age-encryption.org/v1",
          "https://github.com/bitcoin/bips/blob/master/bip-0173.mediawiki",
        ],
      }),
      id: "client-secret-age-secret-key",
      run: (ctx) =>
        report(
          ctx,
          "An age secret key",
          scan(ctx, AGE, (t) => (bech32Valid(t) ? "" : null)),
        ),
    },
    {
      ...secret({
        title: "Dynatrace API token in the page",
        severity: "high",
        description: "The page carries a Dynatrace API token (dt0c01.).",
        riskImpact:
          "Depending on its scopes the token reads the environment's monitoring data, which names every host, service and endpoint and often carries request details, or writes settings, ingests fake metrics and changes alerting.",
        explanation:
          "Dynatrace tokens are dt0c01., a 24-character public id, a dot and a 64-character secret. The browser agent does not need one; a token in a page is a server credential that leaked.",
        evidenceNote: "A Dynatrace token in its own dt0c01. format.",
        rotate:
          "Delete the token under Access tokens in the Dynatrace environment and create one with only the scopes the server uses.",
        code: proxy(
          "Dynatrace query",
          "DYNATRACE_API_TOKEN",
          "const res = await fetch(`${process.env.DT_ENV_URL}/api/v2/metrics/query?metricSelector=builtin:host.cpu.usage`, {\n    headers: { Authorization: `Api-Token ${token}` },\n  });\n  return Response.json(await res.json());",
        ),
        references: [
          "https://docs.dynatrace.com/docs/manage/access-control/access-tokens",
        ],
      }),
      id: "client-secret-dynatrace-token",
      run: (ctx) => report(ctx, "A Dynatrace API token", scan(ctx, DYNATRACE)),
    },
    {
      ...secret({
        title: "Flutterwave live secret key in the page",
        severity: "critical",
        description:
          "The page carries a Flutterwave live secret key (FLWSECK-, ending -X).",
        riskImpact:
          "The secret key moves money: it initiates transfers and payouts from the merchant balance, issues refunds and reads every transaction with its customer details.",
        explanation:
          "Flutterwave live secret keys are FLWSECK-, 32 hex characters and -X; test keys say FLWSECK_TEST- instead and are not reported. The public key (FLWPUBK-) is the one meant for the page.",
        evidenceNote:
          "A Flutterwave live secret key in its own FLWSECK- format.",
        rotate:
          "Generate new API keys under Settings, API in the Flutterwave dashboard, then review transfers and refunds for ones nobody made.",
        code: proxy(
          "Flutterwave verify",
          "FLW_SECRET_KEY",
          "const { id } = await req.json();\n  const res = await fetch(`https://api.flutterwave.com/v3/transactions/${id}/verify`, {\n    headers: { Authorization: `Bearer ${token}` },\n  });\n  return Response.json(await res.json());",
        ),
        references: ["https://developer.flutterwave.com/docs/authentication"],
      }),
      id: "client-secret-flutterwave-secret-key",
      run: (ctx) =>
        report(ctx, "A Flutterwave live secret key", scan(ctx, FLUTTERWAVE)),
    },
    {
      ...secret({
        title: "GitHub token with a valid checksum in the page",
        severity: "critical",
        description:
          "The page carries a GitHub token (ghp_, gho_, ghu_, ghs_ or ghr_) whose built-in CRC-32 checksum is valid.",
        riskImpact:
          "A token GitHub generated acts as its user or app on every repository it can reach: read private code, push commits, open and merge pull requests, read Actions secrets' names and trigger workflows, depending on its scopes.",
        explanation:
          "GitHub tokens end in six characters that are the base62 CRC-32 of the thirty before them, added so a real token can be told from random text offline. The older checks match the shape; this one verifies the checksum, so a made-up or truncated token does not count. Both report under the same group and only one finding survives.",
        evidenceNote:
          "A GitHub token whose CRC-32 checksum the scanner verified.",
        dedupeGroup: "secret-github-token",
        rotate:
          "Revoke the token in GitHub under Settings, Developer settings (or the app's settings for an app token), and check the account's security log for its use.",
        code: proxy(
          "GitHub call",
          "GITHUB_TOKEN",
          "const res = await fetch('https://api.github.com/repos/acme/site/issues', {\n    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },\n  });\n  return Response.json(await res.json());",
        ),
        references: [
          "https://github.blog/engineering/platform-security/behind-githubs-new-authentication-token-formats/",
          "https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/about-authentication-to-github#githubs-token-formats",
        ],
      }),
      id: "client-secret-github-token-checksum",
      run: (ctx) =>
        report(
          ctx,
          "A GitHub token with a valid checksum",
          scan(ctx, GITHUB, (t) => (githubChecksumValid(t) ? "" : null)),
        ),
    },
    {
      ...secret({
        title: "Discord bot token in the page",
        severity: "critical",
        description:
          "The page carries a Discord bot token whose first segment decodes to the bot's user id.",
        riskImpact:
          "The token logs in as the bot: it reads every channel the bot can see, sends and deletes messages, and uses whatever permissions the bot holds in each server, which for moderation bots includes kicking and banning members.",
        explanation:
          "A bot token is three dot-separated segments, and the first is the bot's user id in base64: a Discord snowflake, digits only, with a timestamp after Discord's 2015 epoch. The check decodes it, so a string that only looks like a token does not count. hardcoded-secrets matches the shape; this check also finds the tokens of newer bots, whose ids encode with a leading O, and those with the older 27-character last segment.",
        evidenceNote:
          "A Discord bot token whose first segment the scanner decoded to a snowflake id.",
        rotate:
          "Reset the token under Bot in the application's page on the Discord Developer Portal.",
        code: {
          label: "The bot runs on the server",
          language: "typescript",
          code: "import { Client, GatewayIntentBits } from 'discord.js';\n\nconst client = new Client({ intents: [GatewayIntentBits.Guilds] });\nawait client.login(process.env.DISCORD_BOT_TOKEN); // never shipped to a browser",
        },
        references: [
          "https://discord.com/developers/docs/reference#authentication",
          "https://discord.com/developers/docs/reference#snowflakes",
        ],
      }),
      id: "client-secret-discord-bot-token",
      run: (ctx) =>
        report(
          ctx,
          "A Discord bot token",
          scan(ctx, DISCORD, (t) => {
            if (t === DISCORD_DOCUMENTED_EXAMPLE) return null;
            const id = discordBotId(t.slice(0, t.indexOf(".")));
            return id ? `for the bot ${id}` : null;
          }),
        ),
    },
    {
      ...secret({
        title: "Supabase service_role key in the page",
        severity: "critical",
        description:
          "The page carries a Supabase JWT whose role claim decodes to service_role, issued by Supabase for a hosted project.",
        riskImpact:
          "The service_role key bypasses row-level security entirely. Anyone holding it reads, changes and deletes every row in every table of the project's database, and every file in its storage buckets, through the same public API URL the page already uses.",
        explanation:
          "Supabase signs two keys for each project: anon, which pages use and row-level security limits, and service_role, which skips it. They look the same; only the role claim inside the JWT tells them apart. This check decodes the payload instead of looking for the word service_role nearby, so it finds the key however the variable is named and ignores an anon key with that word beside it. Keys from the local development stack (issuer supabase-demo) are public and not reported.",
        evidenceNote:
          "A Supabase JWT whose decoded role claim is service_role.",
        rotate:
          "Rotate the JWT secret (or switch to the new API keys and revoke the legacy ones) in the project's API settings, which invalidates the leaked key, then check the tables for changes.",
        code: {
          label: "The page uses the anon key, the server the service key",
          language: "typescript",
          code: "import { createClient } from '@supabase/supabase-js';\n\n// Browser: anon key, limited by row-level security\nexport const supabase = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);\n\n// Server only (route handler, edge function): service_role key\nexport const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!);",
        },
        references: [
          "https://supabase.com/docs/guides/api/api-keys",
          "https://supabase.com/docs/guides/database/postgres/row-level-security",
        ],
      }),
      id: "client-secret-supabase-service-role-jwt",
      dedupeGroup: "supabase-service-role-key",
      run: (ctx) =>
        report(
          ctx,
          "A Supabase service_role key",
          scan(ctx, JWT, (t) => {
            const claims = decodeJson(t.split(".")[1]);
            if (
              !claims ||
              claims.role !== "service_role" ||
              claims.iss !== "supabase"
            )
              return null;
            return typeof claims.ref === "string" &&
              /^[a-z0-9]{10,40}$/.test(claims.ref)
              ? `for the project ${claims.ref}`
              : "";
          }),
        ),
    },
    {
      ...secret({
        title: "Google Cloud service account key in the page",
        severity: "critical",
        description:
          "The page carries a Google Cloud service account key file: a full private key beside the service account's client_email.",
        riskImpact:
          "The key file signs in as the service account from anywhere, with every role it has been granted: often Storage, Firestore or BigQuery across the project, sometimes Editor. It stays valid until someone deletes the key, which Google does not do on its own.",
        explanation:
          "A service account key file is JSON with type service_account, a client_email on iam.gserviceaccount.com and a PEM private_key. The check needs the email and a key body of the length a real RSA key has, read whether the JSON sits in the page as is or escaped inside a string, so a documentation snippet with a shortened key does not count. hardcoded-secrets matches the type field alone, and the PEM checks the key alone; this check reports the identity the key belongs to, and the PEM findings for the same key fold into it.",
        evidenceNote:
          "A full private key beside a service account email, the shape of a downloaded key file.",
        dedupeGroup: "secret-private-key",
        rotate:
          "Delete the key under IAM, Service accounts, Keys in the Google Cloud console, check the audit logs for its use, and prefer workload identity federation over downloaded keys.",
        code: {
          label: "Server code uses Application Default Credentials",
          language: "typescript",
          code: "import { Storage } from '@google-cloud/storage';\n\n// On Cloud Run, GKE or with workload identity federation no key file exists at all.\nconst storage = new Storage();",
        },
        references: [
          "https://cloud.google.com/iam/docs/keys-create-delete",
          "https://cloud.google.com/iam/docs/best-practices-for-managing-service-account-keys",
        ],
      }),
      id: "client-secret-gcp-service-account-key",
      run: (ctx) =>
        report(
          ctx,
          "A Google Cloud service account private key",
          serviceAccountKeys(ctx),
        ),
    },
  ],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
