import { SCANNER_UA } from "./user-agent";
import { extractCheckId } from "./check-id";
import { runSyncChecksYielding } from "./engine";
import { startTagAt } from "./html/tokenizer";
import {
  describeResponse,
  isHtmlContentType,
  type ResponseInfo,
} from "./response-scope";
import { safeFetch } from "./safe-fetch";
import { readBoundedBody } from "./read-bounded-body";
import { generateId } from "./_helpers";
import type { Vulnerability } from "./types";

/**
 * Keys that ship inside the site's own script files. The page checks read the
 * HTML only, and a build tool puts a leaked key in main.js, not in the page.
 *
 * Reads what a browser loading the page would load anyway, from the page's own
 * host, and runs the provider key checks the page already gets. Only the high
 * and critical ones: a Firebase or Sentry browser key belongs in a script.
 */

// Plugins and code splitting put many small files on an ordinary page, so the
// bytes below are the real limit. This one only stops a page built of tags.
export const MAX_SCRIPT_FILES = 60;
/** What the checks get at once: their time limit is set for 1 MB. */
const SLICE_CHARS = 1024 * 1024;
/** Longer than any key and the words a check looks for around it. */
const SLICE_OVERLAP = 8192;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 5000;
const TOTAL_TIMEOUT_MS = 12_000;
const IN_FLIGHT = 4;
const MAX_TAGS = 1000;
const MAX_TAG_CHARS = 4000;

/**
 * The checks a script file gets, all of them high or critical. The quiet ones
 * (a Firebase, Maps, Sentry or Supabase anon key, a generic high-entropy value)
 * are left out on purpose: script-secrets.test.ts asks for a decision when a
 * provider check is added.
 */
export const SCRIPT_CHECKS: ReadonlySet<string> = new Set([
  "hardcoded-secrets",
  "aws-credentials-exposed",
  "secret-stripe-webhook-endpoint",
  "secret-google-oauth-client-secret",
  "secret-aws-secret-key",
  "secret-github-pat",
  "secret-npm-token",
  "secret-pypi-token",
  "secret-cloudflare-api-key",
  "secret-tailscale-key",
  "secret-algolia-admin-key",
  "secret-mapbox-secret-token",
  "secret-pagerduty-key",
  "secret-datadog-api-key",
  "secret-huggingface-write-token",
  "secret-pinecone-api-key",
  "secret-supabase-service-role",
  "secret-private-key-pem",
  "secret-oracle-cloud-credentials",
  "secret-ibm-cloud-iam-key",
  "secret-digitalocean-pat",
  "secret-linode-api-key",
  "secret-vultr-api-key",
  "secret-rubygems-api-key",
  "secret-nuget-api-key",
  "secret-jfrog-api-key",
  "secret-honeycomb-write-key",
  "secret-gitlab-deploy-token",
  "secret-gitlab-runner-registration",
  "secret-bitbucket-app-password",
  "secret-paypal-client-secret",
  "secret-braintree-token",
  "secret-square-webhook-signature",
  "secret-messagebird-access-key",
  "secret-vonage-nexmo-key",
  "secret-replicate-api-token",
  "secret-cohere-api-key",
  "secret-mistral-api-key",
  "secret-groq-api-key",
  "secret-meilisearch-master-key",
  "secret-typesense-admin-key",
  "secret-planetscale-password",
  "secret-auth0-client-secret",
  "secret-okta-api-token",
  "secret-keycloak-realm-key",
  "secret-cloudflare-r2-access-key",
  "secret-perplexity-api-key",
  "secret-resend-api-key",
  "secret-linear-api-key",
  "client-secret-slack-app-token",
  "client-secret-openai-service-key",
  "client-secret-shopify-admin-token",
  "client-secret-telegram-bot-token",
  "client-secret-digitalocean-oauth-token",
  "client-secret-postman-api-key",
  "client-secret-doppler-token",
  "client-secret-atlassian-api-token",
  "client-secret-grafana-token",
  "client-secret-sentry-auth-token",
  "client-secret-databricks-token",
  "client-secret-pulumi-token",
  "client-secret-supabase-secret-key",
  "client-secret-service-api-key",
  "client-secret-terraform-cloud-token",
  "client-secret-vault-token",
  "client-secret-shippo-live-token",
  "client-secret-contentful-management-token",
  "client-secret-airtable-token",
  "client-secret-figma-token",
  "client-secret-age-secret-key",
  "client-secret-dynatrace-token",
  "client-secret-flutterwave-secret-key",
  "client-secret-github-token-checksum",
  "client-secret-discord-bot-token",
  "client-secret-supabase-service-role-jwt",
  "client-secret-gcp-service-account-key",
  "client-secret-server-setting",
]);

/**
 * What hardcoded-secrets may report from a script, by the name it prints. It
 * holds many providers under one id. Left out are those a check above already
 * reports, and the ones too loose for library code: any client_secret: "...",
 * a bare PEM header, an account id that is public by itself.
 */
const SCRIPT_KINDS = new Set([
  "Azure Storage Key",
  "Stripe Secret Key",
  "Stripe Restricted Key",
  "Square Access Token",
  "Square OAuth Secret",
  "GitLab Token",
  "Slack Token",
  "SendGrid Key",
  "Mailgun Key",
  "MongoDB URI",
  "PostgreSQL URI",
  "MySQL URI",
  "Redis URI",
  "OpenAI Key",
  "OpenAI Project Key",
  "Anthropic Key",
  "OpenRouter Key",
  "xAI Key",
  "New Relic Key",
]);

const DATABASE_ADDRESS =
  /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|rediss?):(?:\\?\/){2}([^\s"'`<>:@/]{1,256}:[^\s"'`<>@/]{1,512}@)?/g;
/** `${user}:${password}@`, {user}:{password}@ or %s:%s@. */
const LOGIN_SLOT = /\$\{|\{[\w.]+\}|%s|\[\w+\]/i;
/** user:password@, where the password is the word for one. */
const LOGIN_HINT =
  /:(?:(?:db|my|your)[_-]?)?(?:pass(?:word|wd)?|pwd|secret|\*+|\.+|x+)@$/i;

/**
 * Database tools carry the shape of an address in their code: a template that
 * fills the login in, or an input's hint. Only a login written out is a leak.
 */
function withoutAddressTemplates(code: string): string {
  return code.replace(DATABASE_ADDRESS, (all, login?: string) =>
    login && !LOGIN_SLOT.test(login) && !LOGIN_HINT.test(login) ? all : " ",
  );
}

/**
 * hardcoded-secrets as one finding for each provider, each with an id of its
 * own, so that a second key is not hidden behind the first one's.
 */
function byProvider(finding: Vulnerability, identity: string): Vulnerability[] {
  if (extractCheckId(finding.id) !== "hardcoded-secrets") return [finding];
  const lines = new Map<string, string[]>();
  for (const line of finding.evidence.split("\n")) {
    const kind = line.split(": ", 1)[0]!;
    if (!SCRIPT_KINDS.has(kind)) continue;
    lines.set(kind, [...(lines.get(kind) ?? []), line]);
  }
  return [...lines].map(([kind, found]) => ({
    ...finding,
    id: generateId("hardcoded-secrets", identity, kind),
    evidence: found.join("\n"),
  }));
}

const FILE_PREFIX = /^Script file \S+: /;

/** Only for a page the site served, and only when secrets were asked for. */
export function readsScriptFiles(
  scanners: readonly string[] | null | undefined,
  info: ResponseInfo | undefined,
): boolean {
  return (
    info?.verdict.kind === "page" &&
    isHtmlContentType(info.contentType) &&
    (!scanners?.length || scanners.includes("secrets-extended"))
  );
}

/**
 * The page's own copy of a finding wins: it says where on the page it is. A
 * provider's lines from hardcoded-secrets have an id of their own here, so
 * those are known when the page's finding quotes all of them.
 */
export function withoutKnownIds(
  findings: Vulnerability[],
  known: readonly Vulnerability[],
): Vulnerability[] {
  const ids = new Set(known.map((f) => f.id));
  const quoted = new Set(known.flatMap((f) => f.evidence.split("\n")));
  return findings.filter(
    (f) =>
      !ids.has(f.id) &&
      !f.evidence
        .replace(FILE_PREFIX, "")
        .split("\n")
        .every((line) => quoted.has(line)),
  );
}

/** The scripts a page loads from its own host, in page order, each once. */
export function ownScriptUrls(pageUrl: string, body: string): string[] {
  const host = new URL(pageUrl).host;
  const urls = new Set<string>();
  let tags = 0;
  let readTo = 0;
  for (const { 0: open, index } of body.matchAll(/<(?:script|link)\s/gi)) {
    // Inside the tag just read, so it is not a tag of its own.
    if (index < readTo) continue;
    if (++tags > MAX_TAGS) break;
    const { attrs, end } = startTagAt(body.slice(index, index + MAX_TAG_CHARS));
    readTo = index + end;
    const ref = /script/i.test(open)
      ? attrs.src
      : attrs.rel?.toLowerCase() === "modulepreload"
        ? attrs.href
        : undefined;
    if (!ref) continue;
    try {
      const url = new URL(ref, pageUrl);
      url.hash = "";
      if (/^https?:$/.test(url.protocol) && url.host === host)
        urls.add(url.href);
    } catch {
      /* not an address */
    }
  }
  return [...urls];
}

/**
 * One finding for each kind of key found, naming the file it is in. `identity`
 * is the scanned URL: ids are keyed on it, so a triage mark survives a rebuild
 * that renames the file. `alreadyRead` lets the pages of a crawl share the
 * files they have in common. Never rejects.
 */
export async function findScriptSecrets(
  identity: string,
  pageUrl: string,
  body: string,
  opts: {
    signal?: AbortSignal;
    alreadyRead?: Set<string>;
    /**
     * Called when a file was not read or not checked to its end, so the
     * scripts must not count as clean. A file that is gone is not one.
     */
    onCutOff?: () => void;
  } = {},
): Promise<Vulnerability[]> {
  const cutOff = () => opts.onCutOff?.();
  const found = new Map<string, Vulnerability>();
  try {
    const read = opts.alreadyRead ?? new Set<string>();
    const unread = ownScriptUrls(pageUrl, body).filter((u) => !read.has(u));
    const urls = unread.slice(0, MAX_SCRIPT_FILES);
    if (urls.length < unread.length) cutOff();
    for (const u of urls) read.add(u);
    const deadline = AbortSignal.timeout(TOTAL_TIMEOUT_MS);
    const signal = opts.signal
      ? AbortSignal.any([opts.signal, deadline])
      : deadline;
    let bytes = 0;
    let refused = false;

    const readOne = async (url: string): Promise<void> => {
      const res = await safeFetch(
        url,
        {
          headers: { "User-Agent": SCANNER_UA, Accept: "*/*" },
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(FETCH_TIMEOUT_MS),
          ]),
        },
        [new URL(url).hostname],
      );
      if (res.status === 429 || res.status === 403) refused = true;
      const type = res.headers.get("content-type") ?? "";
      // A single-page app answers a file that is gone with its HTML shell.
      if (!res.ok || isHtmlContentType(type.toLowerCase())) {
        if (!res.ok && res.status !== 404 && res.status !== 410) cutOff();
        void res.body?.cancel().catch(() => {});
        return;
      }
      const { text, truncated } = await readBoundedBody(
        res,
        MAX_TOTAL_BYTES - bytes,
        FETCH_TIMEOUT_MS,
      );
      // Files are read side by side, so what is left is only known now.
      const room = MAX_TOTAL_BYTES - bytes;
      if (truncated || text.length > room) cutOff();
      const code = text.slice(0, room);
      bytes += code.length;
      const info = describeResponse(res.status, res.headers, code);
      for (
        let at = 0;
        at === 0 || at + SLICE_OVERLAP < code.length;
        at += SLICE_CHARS - SLICE_OVERLAP
      ) {
        const { findings, checksErrored } = await runSyncChecksYielding(
          identity,
          res.headers,
          withoutAddressTemplates(code.slice(at, at + SLICE_CHARS)),
          ["secrets-extended", "content", "code"],
          undefined,
          url,
          info,
          SCRIPT_CHECKS,
        );
        if (checksErrored > 0) cutOff();
        for (const f of findings.flatMap((f) => byProvider(f, identity))) {
          if (found.has(f.id)) continue;
          found.set(f.id, {
            ...f,
            evidence: `Script file ${url}: ${f.evidence}`,
          });
        }
      }
    };

    const next = urls.values();
    await Promise.all(
      Array.from({ length: IN_FLIGHT }, async () => {
        for (const url of next) {
          if (refused || signal.aborted || bytes >= MAX_TOTAL_BYTES) {
            cutOff();
            return;
          }
          await readOne(url).catch((err: { code?: unknown } | null) => {
            // Moved to another host: not the site's own file.
            if (err?.code !== "cross_host_redirect") cutOff();
          });
        }
      }),
    );
  } catch {
    /* an unreadable page address: nothing to read */
  }
  return [...found.values()];
}
