import type { CodeExample } from "../check-types";
import type { CheckPack, ProbeResponse } from "./types";
import type { PageContext } from "../page-context";
import { isPlausibleCredentialValue } from "../_helpers";
import { pluralize } from "@/lib/ui/plural";
import { isRecord, pathOf } from "./_probe-helpers";
import { tagsWith } from "../checks/_tag-scan";
import { startTagAttributes } from "../html/tokenizer";

/**
 * Check pack: exposed backups, dumps and logs.
 *
 * Every check here is a GET of a path beside the scanned page, and fires only
 * on something the answer contains: a file signature, a dump header, a log
 * line in the format that tool writes. An answer that merely has a 200 status
 * or a plausible name is never evidence (the probe runner has already dropped
 * the ones that look like the site's own not-found page).
 *
 * Skipped on purpose, each already covered by a check that exists:
 *   /backup.sql        database-dump-file-exposed (exposed-files.ts)
 *   /debug.log         debug-log-file-publicly-accessible (exposed-files.ts)
 *   /.DS_Store         exposed-files.ts
 *   crossdomain.xml    the cross-domain policy checks
 * Not built: <host>.zip (a pack declares fixed paths, and the runner has no
 * placeholder for the scanned host) and Thumbs.db (an informational check
 * whose OLE header is not ASCII, so the corpus cannot store a case for it).
 */

/** Text formats: enough lines to tell a log from a quoted line, a small read. */
const TEXT_RANGE = { start: 0, end: 8191 } as const;

const served = (r: ProbeResponse): boolean =>
  r.status === 200 || r.status === 206;

/** A page of markup is never one of these files, whatever it is named. */
function looksLikeHtml(r: ProbeResponse): boolean {
  if ((r.headers.get("content-type") ?? "").toLowerCase().includes("html"))
    return true;
  return /^\s*<(?:!doctype html|html|head|body)/i.test(r.body.slice(0, 512));
}

/** A text file answer: served, not markup. */
const isTextFile = (r: ProbeResponse): boolean =>
  served(r) && !looksLikeHtml(r);

const startsWith = (
  bytes: Uint8Array,
  magic: readonly number[],
  at = 0,
): boolean =>
  bytes.length >= at + magic.length &&
  magic.every((b, i) => bytes[at + i] === b);

const ascii = (text: string): number[] =>
  Array.from(text, (c) => c.charCodeAt(0));

/** ASCII text from `from` up to a NUL or `to`; "" when anything else is in the way. */
function printable(bytes: Uint8Array, from: number, to: number): string {
  let out = "";
  const end = Math.min(to, bytes.length);
  for (let i = from; i < end && bytes[i] !== 0; i++) {
    const c = bytes[i]!;
    if (c < 0x20 || c > 0x7e) return "";
    out += String.fromCharCode(c);
  }
  return out;
}

/** The first `max` lines, each cut short so a pattern never meets a huge one. */
const linesOf = (body: string, max = 400): string[] =>
  body
    .split(/\r?\n/, max)
    .map((l) => l.slice(0, 600))
    .filter((l) => l !== "");

const countMatching = (lines: readonly string[], re: RegExp): number =>
  lines.reduce((n, l) => n + (re.test(l) ? 1 : 0), 0);

/** nginx and Apache rules that refuse a file shape, with no backslash to mangle. */
const denyExamples = (nginx: string, apache: string): CodeExample[] => [
  {
    label: "nginx: refuse the files",
    language: "nginx",
    code: `location ~* ${nginx} {\n  deny all;\n  return 404;\n}`,
  },
  {
    label: "Apache: refuse the files",
    language: "apache",
    code: `<FilesMatch "${apache}">\n  Require all denied\n</FilesMatch>`,
  },
];

const WSTG_BACKUPS =
  "https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/02-Configuration_and_Deployment_Management_Testing/04-Review_Old_Backup_and_Unreferenced_Files_for_Sensitive_Information";

// --- site archives -----------------------------------------------------

const ZIP_LOCAL_HEADER = [0x50, 0x4b, 0x03, 0x04];
const GZIP_MAGIC = [0x1f, 0x8b, 0x08];

// --- SQL dumps ---------------------------------------------------------

const SQL_DUMP_MARKERS: readonly (readonly [RegExp, string])[] = [
  [/^-- MySQL dump \d/m, "a mysqldump header"],
  [/^-- MariaDB dump \d/m, "a MariaDB dump header"],
  [/^-- PostgreSQL database dump[ \t\r]*$/m, "a pg_dump header"],
  [/^-- phpMyAdmin SQL Dump/m, "a phpMyAdmin export header"],
  [/^-- Adminer \d[\d.]* [^\r\n]{0,40} dump/m, "an Adminer export header"],
  [
    /^PRAGMA foreign_keys=OFF;[ \t\r]*\n[ \t\r]*BEGIN TRANSACTION;/m,
    "a sqlite3 .dump preamble",
  ],
];

// --- logs --------------------------------------------------------------

/** [28-Oct-2023 12:34:56 UTC] PHP Warning:  ... (php.ini error_log, WordPress debug.log) */
const PHP_LOG_LINE =
  /^\[\d{1,2}-[A-Za-z]{3}-\d{4} \d{2}:\d{2}:\d{2}(?: [^\]\r\n]{1,32})?\] PHP (?:Warning|Notice|Fatal error|Parse error|Deprecated|Strict Standards|Catchable fatal error):/;
const PHP_LOG_PATH = / in ((?:\/|[A-Za-z]:\\)[^\s:]{1,200}) on line \d+/;

function phpLogEvidence(r: ProbeResponse): string | null {
  const lines = linesOf(r.body);
  const hits = lines.filter((l) => PHP_LOG_LINE.test(l));
  if (hits.length === 0) return null;
  const named = hits.map((l) => PHP_LOG_PATH.exec(l)?.[1]).find(Boolean);
  return `${pathOf(r)} answered ${r.status} with ${pluralize(hits.length, "PHP error line")} in the part read${named ? `, the first naming the server path ${named}` : ""}.`;
}

/** 203.0.113.9 - - [28/Oct/2023:12:34:56 +0000] "GET /x HTTP/1.1" 200 512 */
const ACCESS_LOG_LINE =
  /^(\S{1,64}) \S{1,64} \S{1,64} \[\d{2}\/[A-Za-z]{3}\/\d{4}:\d{2}:\d{2}:\d{2} [+-]\d{4}\] "[A-Z]{3,10} [^"\r\n]{1,300}" \d{3} (?:\d+|-)/;

const APACHE_ERROR_LINE =
  /^\[[A-Za-z]{3} [A-Za-z]{3} \d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)? \d{4}\] \[[^\]\r\n]{1,60}\]/;
const NGINX_ERROR_LINE =
  /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2} \[(?:emerg|alert|crit|error|warn|notice|info|debug)\] \d+#\d+: /;

/** Monolog's default line, which Laravel writes to storage/logs/laravel.log. */
const MONOLOG_LINE =
  /^\[\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[+-]\d{2}:\d{2})?\] ([A-Za-z_-]{1,24})\.(DEBUG|INFO|NOTICE|WARNING|ERROR|CRITICAL|ALERT|EMERGENCY): /;

/** The first word of a history line, for the commands people actually type. */
const SHELL_COMMANDS = new Set(
  (
    "sudo cd ls cat vi vim nano git ssh scp rsync mysql mysqldump psql pg_dump " +
    "npm npx yarn pnpm node php python python3 pip pip3 docker docker-compose " +
    "kubectl curl wget chmod chown mkdir rm mv cp tar unzip zip systemctl " +
    "service apt apt-get yum dnf export echo grep tail head history exit clear " +
    "pwd whoami top htop ps kill crontab composer touch find df du ping nginx " +
    "certbot ln less more source make sed awk"
  ).split(" "),
);
const ZSH_HISTORY_PREFIX = /^: \d{9,11}:\d+;/;

// --- sqlite, vim, core --------------------------------------------------

const SQLITE_MAGIC = [...ascii("SQLite format 3"), 0];

/** /backup/shop-2026-01.sql.gz, /files/prod_db.dump, /db.bak */
const DATABASE_FILE = /\.(?:sql|dump|bak)(?:\.(?:gz|zip|bz2|xz|zst))?$/i;
const BACKUP_WORD =
  /(?:^|[^a-z])(?:backups?|dumps?|db|database|prod|production|mysql|postgres)(?=[^a-z]|$)/i;
/** A file meant to be downloaded: course material and sample data. */
const SAMPLE_WORD =
  /(?:^|[^a-z])(?:samples?|examples?|demo|tests?|schema|seeds?|tutorials?|courses?|lessons?|exercises?|northwind|sakila|chinook|world|open-?data|datasets?)(?=[^a-z]|$)/i;

// --- the scanned address is itself the file -------------------------------

/** Code that builds a table, or the rows a project ships to try it out with. */
const PROJECT_FILE =
  /(?:^|[^a-z])(?:migrations?|fixtures?|mocks?|docs?)(?=[^a-z]|$)/i;

/** The lines of a scanned answer that is a file of data, or null for the rest. */
function dataFileLines({ isHtml, contentType, path, body }: PageContext) {
  if (isHtml || /script|json|css|image/.test(contentType)) return null;
  if (SAMPLE_WORD.test(path) || PROJECT_FILE.test(path)) return null;
  return linesOf(body);
}

/** A column that holds what a person's account or identity rests on. */
const PRIVATE_COLUMN =
  /[`"'(,\s](?:e_?mail(?:_address)?|user_email|password(?:_hash)?|passwd|user_pass|ssn|card_number)[`"'),\s]/i;

/** A dated line, which is how an application's own log begins each entry. */
const DATED_LINE = /^\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/;
const LOGGED_PASSWORD =
  /\b(?:password|passwd|pwd)(?:=|["']\s{0,3}[:=]>?\s{0,3}["'])([^\s"',;&]{4,200})/i;

function logsPassword(line: string): boolean {
  const value = DATED_LINE.test(line) && LOGGED_PASSWORD.exec(line)?.[1];
  return (
    !!value &&
    // "password=policy" is a sentence about passwords.
    /[^a-z]/i.test(value) &&
    isPlausibleCredentialValue(value) &&
    !/redacted|filtered|masked|hidden|removed|secret|null|undefined/i.test(
      value,
    )
  );
}

const EMAIL_COLUMN = /^(?:user_|customer_|contact_)?e_?mail(?:_address)?$/;
/** With an email address beside it, each of these is nobody else's business. */
const PRIVATE_FIELD =
  /^(?:password|passwd|pwd|password_hash|ssn|social_security_(?:number|no)|national_id|passport(?:_(?:number|no))?|card_number|credit_card(?:_number)?|cvv|cvc|iban|dob|date_of_birth|birth_?da(?:te|y))$/;
const SAMPLE_EMAIL = /@(?:example\.(?:com|org|net)|test\.com|email\.com)$/i;

const NAME_COLUMN =
  /^(?:(?:first|last|full|customer|user|account)_?)?(?:name|user)$/;
/** These need no email address beside them: a name is enough. */
const OPENS_SOMETHING = /^(?:pass(?:word|wd)|pwd|ssn|card|credit|cvv|cvc)/;
/** A cell somebody filled in, not blanks, stars or a card number for testing. */
const FILLED = /^(?!4111|4242|5555555555554444|(.)\1*$).*[a-z0-9]{3}/i;

/** The private columns of a table of people, when at least two rows fill them. */
function privateColumns(lines: readonly string[]): [string[], number] | null {
  const split = (line: string, by: string) =>
    line.split(by).map((cell) => cell.trim().replace(/^"|"$/g, ""));
  const head = lines[0] ?? "";
  const by = [",", ";", "\t"].find((c) => head.includes(c));
  if (!by) return null;
  const columns = split(head, by).map((c) =>
    c.toLowerCase().replace(/[\s-]+/g, "_"),
  );
  const email = columns.findIndex((c) => EMAIL_COLUMN.test(c));
  const named = email === -1 && columns.some((c) => NAME_COLUMN.test(c));
  const fields = columns.filter(
    (c) => PRIVATE_FIELD.test(c) && (email !== -1 || OPENS_SOMETHING.test(c)),
  );
  if ((email === -1 && !named) || fields.length === 0) return null;
  const rows = lines
    .slice(1)
    .map((line) => split(line, by))
    .filter(
      (cells) =>
        (named ||
          (/^[^\s@]{1,100}@[^\s@]{1,100}\.[a-z]{2,24}$/i.test(
            cells[email] ?? "",
          ) &&
            !SAMPLE_EMAIL.test(cells[email]!))) &&
        fields.some((f) => FILLED.test(cells[columns.indexOf(f)] ?? "")),
    );
  return rows.length < 2 ? null : [fields, rows.length];
}

/** Lists a cluster only hands to a signed-in client. */
const CLUSTER_LIST =
  /^(?:Pod|Secret|ConfigMap|Node|Namespace|Service|Deployment)List$/;

const holds = (
  value: unknown,
  test: (item: Record<string, unknown>) => unknown,
) => Array.isArray(value) && value.some((item) => isRecord(item) && test(item));

/**
 * The tool that answered, and what it let the visitor see. Each one is a page
 * or a list the tool keeps back once a login is set; a version or a welcome
 * line it gives to everybody is not enough.
 */
function openTool({ isHtml, body }: PageContext): string | null {
  if (isHtml) {
    const title = /<title[^>]{0,80}>([^<]{1,120})<\/title>/i.exec(body)?.[1];
    if (!title) return null;
    if (
      /\bMongo Express\b/.test(title) &&
      /\bhref="[^"]{0,80}\/db\//.test(body)
    )
      return "Mongo Express, with its list of databases";
    if (/^\s*Redis Commander\b/.test(title) && /\bid="keyTree"/.test(body))
      return "Redis Commander, with its tree of keys";
    if (/\bFlower\b/.test(title) && /\bid="workers-table"/.test(body))
      return "Flower, the control page for Celery workers";
    if (/^\s*Envoy Admin\b/.test(title) && body.includes("quitquitquit"))
      return "the admin page of Envoy, which can also shut it down";
    return null;
  }
  // Ollama has no login of its own, so an answer is an open one.
  if (/^\s{0,20}Ollama is running\s{0,20}$/.test(body)) return "Ollama";
  if (/^\s*(?:<\?xml[^>]{0,100}>\s*)?<ListAllMyBucketsResult\b/.test(body))
    return body.includes("<Bucket>")
      ? "an object store, with the names of its buckets"
      : null;
  if (!/^\s*[[{]/.test(body)) return null;
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return null;
  }
  if (Array.isArray(data))
    return data.includes("_users") || data.includes("_replicator")
      ? "CouchDB, with the names of its databases"
      : null;
  if (!isRecord(data)) return null;
  if (holds(data.models, (m) => m.digest && isRecord(m.details)))
    return "Ollama, with the models it runs";
  if (
    isRecord(data.result) &&
    data.status === "ok" &&
    typeof data.time === "number" &&
    holds(data.result.collections, (c) => c.name)
  )
    return "Qdrant, with the names of its collections";
  if (holds(data.classes, (c) => c.class && c.vectorizer))
    return "Weaviate, with the classes of its data";
  if (
    typeof data.kind === "string" &&
    CLUSTER_LIST.test(data.kind) &&
    data.apiVersion &&
    holds(data.items, (i) => i.metadata)
  )
    return `a Kubernetes API, with its ${data.kind}`;
  return null;
}

/** The setup files of a server, by what they open with and what they hold. */
const SERVER_SETUP: [
  name: string,
  opens: RegExp,
  holds: RegExp,
  min: number,
][] = [
  [
    "an nginx setup file",
    /^(?:server|upstream|map|http|events|stream|user|worker_\w+|include|load_module|pid|error_log|limit_\w+|log_format|proxy_\w+|ssl_\w+|gzip\w*)\b[^:=]*[;{]/,
    /^(?:listen|server_name|root|proxy_pass|fastcgi_pass|ssl_certificate(?:_key)?)\s[^;]{1,300};/,
    2,
  ],
  [
    "an Apache setup file",
    /^(?:<(?:VirtualHost|IfModule|Directory)\b|Listen\s|Define\s|ServerRoot\s|LoadModule\s)/,
    /^(?:<VirtualHost\s|DocumentRoot\s|ServerName\s|ServerRoot\s|ProxyPass\s|SSLCertificate\w*\s)/,
    3,
  ],
  [
    "the setup file of an SSH server",
    /^(?:Port|Include|ListenAddress|AddressFamily|HostKey|Protocol|PermitRootLogin|PasswordAuthentication)\s/,
    /^(?:PermitRootLogin|PasswordAuthentication|PermitEmptyPasswords|PubkeyAuthentication|AuthorizedKeysFile|AllowUsers|AllowGroups|KbdInteractiveAuthentication|ChallengeResponseAuthentication|UsePAM|X11Forwarding)\s{1,10}\S/,
    3,
  ],
  [
    "a PHP setup file",
    /^\[PHP\]$/,
    /^(?:display_errors|expose_php|memory_limit|disable_functions|open_basedir|allow_url_\w+|error_log|upload_tmp_dir)\s{0,10}=/,
    2,
  ],
  [
    "the access list of a PostgreSQL server",
    /^(?:local|host(?:no)?(?:ssl|gssenc)?)\s/,
    /^(?:local|host(?:no)?(?:ssl|gssenc)?)\s{1,80}\S{1,100}\s{1,80}\S{1,100}\s{1,80}(?:\S{1,100}\s{1,80})?(?:trust|md5|scram-sha-256|password|peer|ident|cert|reject|ldap|gss)\b/,
    1,
  ],
];

/** Settings that are a hole on their own, whoever reads the file. */
const SETUP_HOLES: [found: RegExp, says: string][] = [
  [
    /^[ \t]{0,40}autoindex\s{1,10}on;/m,
    "lists the files of a folder to every visitor",
  ],
  [
    /^[ \t]{0,40}location\s{1,10}(?:\^~\s{1,10})?\/[^\s{]{0,200}[^\s{/]\s{0,10}\{[^{}]{0,1000}\balias\s[^;{}]{1,300}\/;/m,
    "lets a visitor step out of a folder (a location without a closing slash beside an alias with one)",
  ],
  [
    /^PermitEmptyPasswords\s{1,10}yes\b/m,
    "accepts logins with an empty password",
  ],
  [
    /^allow_url_include\s{0,10}=\s{0,10}(?:on|1)\b/im,
    "lets PHP run code from another server",
  ],
  [
    /^host(?:no)?(?:ssl|gssenc)?\s{1,80}\S{1,100}\s{1,80}\S{1,100}\s{1,80}(?:0\.0\.0\.0\/0|::\/0|all)\s{1,80}trust\b/m,
    "lets any address into the database without a password",
  ],
];

function serverSetup(ctx: PageContext): string | null {
  if (!dataFileLines(ctx)) return null;
  // php.ini explains itself for hundreds of lines.
  const lines = linesOf(ctx.body, 3000)
    .map((line) => line.trim())
    .filter((line) => line && !/^[#;]/.test(line));
  const kind = SERVER_SETUP.find(
    ([, opens, holds, min]) =>
      opens.test(lines[0] ?? "") && countMatching(lines, holds) >= min,
  );
  if (!kind) return null;
  const hole = SETUP_HOLES.find(([found]) => found.test(ctx.body));
  return `The address answered with ${kind[0]}.${hole ? ` One of its settings also ${hole[1]}.` : ""} No setting is copied into this report.`;
}

/** allow read, write; with no condition, one that is always true, or a date. */
const FIRESTORE_ALLOW =
  /\ballow\s{1,5}([a-z, \t]{4,60}?)\s{0,5}(?:;|:\s{0,5}if\s{1,5}([^;]{1,300});)/g;
/** schema.sql and supabase/seed.sql are the real ones here. */
const RULES_TO_SHOW =
  /(?:^|[^a-z])(?:samples?|examples?|demo|tests?|tutorials?|courses?|lessons?)(?=[^a-z]|$)/i;
const OPEN_UNTIL_A_DATE =
  /^request\.time\s{0,5}<\s{0,5}timestamp\.date\([^)]{0,40}\)$/;
const ONLY_SIGNED_IN = /^request\.auth(?:\.uid)?\s{0,5}!=\s{0,5}null$/;

function firestoreHole(body: string): string | null {
  if (!/\bservice\s{1,5}(?:cloud\.firestore|firebase\.storage)\b/.test(body))
    return null;
  const rules = body.replace(/\/\/[^\n]*/g, "");
  for (const { 1: verbs, 2: condition, index } of rules.matchAll(
    FIRESTORE_ALLOW,
  )) {
    const test = condition?.trim() ?? "true";
    // A public list of posts is normal; letting anyone change it is not.
    if (!/\b(?:write|update|delete)\b/.test(verbs)) continue;
    if (test === "true") return "lets anyone change or delete what is stored";
    if (OPEN_UNTIL_A_DATE.test(test))
      return "lets anyone read and change everything until a date (the test mode of Firebase)";
    // The match block the rule stands in begins a few lines up.
    const block = rules
      .slice(Math.max(0, index - 400), index)
      .match(/\bmatch\s{1,5}\S{1,200}/g)
      ?.at(-1);
    if (ONLY_SIGNED_IN.test(test) && /=\*\*\}/.test(block ?? ""))
      return "lets everyone who signs up change everything that is stored";
  }
  return null;
}

function realtimeHole(body: string): string | null {
  if (!/^\s*\{\s{0,50}"rules"\s{0,5}:\s{0,5}\{/.test(body)) return null;
  if (/"\.write"\s{0,5}:\s{0,5}"?true"?\s{0,5}[,}\n]/.test(body))
    return "lets anyone change what is stored";
  return /"rules"\s{0,5}:\s{0,5}\{\s{0,50}(?:"\.write"[^\n,]{0,200},\s{0,50})?"\.read"\s{0,5}:\s{0,5}"?true"?\s{0,5}[,}\n]/.test(
    body,
  )
    ? "lets anyone read the whole database"
    : null;
}

const USES_SUPABASE =
  /supabase|\bauth\.(?:uid\(\)|users\b)|\bservice_role\b|\bto\s{1,5}"?(?:anon|authenticated)\b/i;
const RLS_OFF =
  /\balter\s{1,5}table\s{1,5}(?:if\s{1,5}exists\s{1,5})?(?:only\s{1,5})?([\w".]{1,120})\s{1,5}disable\s{1,5}row\s{1,5}level\s{1,5}security/gi;
const POLICY = /\bcreate\s{1,5}policy\b[^;]{1,1500};/gi;

function supabaseHole({ body, path }: PageContext): string | null {
  if (!USES_SUPABASE.test(body) && !/supabase/i.test(path)) return null;
  const sql = body.replace(/--[^\n]*/g, "");
  const lower = sql.toLowerCase();
  // shortcut: the first 200 tables, raise it if a schema really has more.
  for (const { 1: table, index } of [...sql.matchAll(RLS_OFF)].slice(0, 200))
    if (
      !lower.includes(
        `${table.toLowerCase()} enable row level security`,
        index + 10,
      )
    )
      return `turns row level security off for ${table.replace(/"/g, "")}, so the public key reads and changes it`;
  for (const [policy] of sql.matchAll(POLICY)) {
    if (!/\busing\s{0,5}\(\s{0,5}\(?\s{0,5}true\s{0,5}\)/i.test(policy))
      continue;
    // Reading for everyone is often meant. With no "for", it is every action.
    if (/\bfor\s{1,5}(?:select|insert)\b/i.test(policy)) continue;
    const roles = /\bto\s{1,5}([\w", ]{1,120})/i.exec(policy)?.[1] ?? "public";
    if (
      /^"?(?:service_role|postgres|supabase_admin|dashboard_user)\b/i.test(
        roles,
      )
    )
      continue;
    const table = /\bon\s{1,5}([\w".]{1,120})/i.exec(policy)?.[1] ?? "a table";
    return `lets ${/authenticated/i.test(roles) ? "everyone who signs up" : "anyone"} change every row of ${table.replace(/"/g, "")}`;
  }
  return null;
}

/** Appwrite: what anyone may do with a collection. Adding is a contact form. */
const APPWRITE_ANYONE =
  /"\$?permissions"\s{0,5}:\s{0,5}\[[^\]]{0,1000}"(?:write|update|delete)\(\\"any\\"\)"/;
/** PocketBase: an empty rule lets anyone, null only its own admin. */
const POCKETBASE_ANYONE = /"(?:update|delete)Rule"\s{0,5}:\s{0,5}""/;
/** Hasura: a filter with nothing in it is every row. */
const HASURA_ANYONE =
  /"role"\s{0,40}:\s{0,40}"(?:anonymous|public|anon)"\s{0,40},\s{0,40}"permission"\s{0,40}:\s{0,40}\{[^{}]{0,2000}"filter"\s{0,40}:\s{0,40}\{\s{0,40}\}/;
/** Amplify: with no list of operations, it is all of them. */
const AMPLIFY_ANYONE = /\{\s{0,5}allow\s{0,5}:\s{0,5}public\s{0,5}\}/;

function backendHole(body: string): string | null {
  const change = "lets anyone change or delete what is stored";
  if (/"projectId"/.test(body) && APPWRITE_ANYONE.test(body)) return change;
  if (/"listRule"\s{0,5}:/.test(body) && POCKETBASE_ANYONE.test(body))
    return change;
  for (const kind of ["update_permissions", "delete_permissions"]) {
    const at = body.indexOf(`"${kind}"`);
    if (at < 0) continue;
    const list = body.slice(at, at + 5000).split("_permissions")[1];
    if (HASURA_ANYONE.test(list)) return change;
  }
  return /@model\b/.test(body) && AMPLIFY_ANYONE.test(body)
    ? "lets anyone who has the public key of the app change or delete what is stored"
    : null;
}

function openDatabaseRules(ctx: PageContext): string | null {
  if (ctx.isHtml || RULES_TO_SHOW.test(ctx.path)) return null;
  const hole =
    firestoreHole(ctx.body) ??
    realtimeHole(ctx.body) ??
    supabaseHole(ctx) ??
    backendHole(ctx.body);
  return (
    hole && `The address answered with database rules. One of them ${hole}.`
  );
}

interface PolicyStatement {
  Effect?: unknown;
  Principal?: unknown;
  Action?: unknown;
  Condition?: unknown;
}
const listOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v) => typeof v === "string");
/** Reading a public file, and calling a function that is a public address. */
const MEANT_FOR_EVERYONE =
  /^(?:[\w-]{1,40}:(?:Get|List|Describe|Head|BatchGet|BatchCheck)\w{0,60}\*?|lambda:InvokeFunction(?:Url)?|execute-api:Invoke)$/i;

/** A policy of Amazon's cloud, written as JSON. */
function amazonHole(body: string): string | null {
  if (!/^\s*\{/.test(body) || !/"Statement"\s{0,5}:/.test(body)) return null;
  let policy: { Statement?: unknown };
  try {
    policy = JSON.parse(body);
  } catch {
    return null;
  }
  const statements = policy.Statement;
  for (const s of (Array.isArray(statements)
    ? statements
    : [statements]) as (PolicyStatement | null)[]) {
    if (!s || s.Effect !== "Allow" || !s.Principal) continue;
    const who = s.Principal as { AWS?: unknown; Federated?: unknown };
    const actions = listOf(s.Action);
    const limits = JSON.stringify(s.Condition ?? "");
    if (
      listOf(who.Federated).some((f) =>
        f.endsWith("oidc-provider/token.actions.githubusercontent.com"),
      ) &&
      !/actions\.githubusercontent\.com:(?:sub|repository|job_workflow_ref)/.test(
        limits,
      )
    )
      return "lets a workflow in any GitHub repository take the role";
    if (s.Condition || ![s.Principal, ...listOf(who.AWS)].includes("*"))
      continue;
    const open = actions.find((action) => !MEANT_FOR_EVERYONE.test(action));
    if (open) return `lets anyone use ${open}`;
  }
  return null;
}

/** The same in Terraform: an open bucket, or a role for allUsers. */
const TERRAFORM_ACL = /^\s{0,20}acl\s{0,20}=\s{0,20}"public-read-write"/m;
const TERRAFORM_BINDING =
  /^resource\s{1,5}"google_\w{1,60}_iam_(?:member|binding)"[^{\n]{0,200}\{([^}]{1,1000})\}/gm;

function terraformHole(body: string): string | null {
  if (!/^resource\s{1,5}"/m.test(body)) return null;
  if (TERRAFORM_ACL.test(body))
    return "lets anyone add and replace files in a bucket";
  for (const [, block] of body.matchAll(TERRAFORM_BINDING)) {
    const role = /\brole\s{0,20}=\s{0,20}"([^"\n]{1,120})"/.exec(block)?.[1];
    if (
      role &&
      /"all(?:Authenticated)?Users"/.test(block) &&
      !/(?:viewer|invoker|reader|get)$/i.test(role)
    )
      return `gives everyone the role ${role}`;
  }
  return null;
}

function openCloudRights({ isHtml, path, body }: PageContext): string | null {
  if (isHtml || RULES_TO_SHOW.test(path)) return null;
  const hole = amazonHole(body) ?? terraformHole(body);
  return (
    hole &&
    `The address answered with access rules for a cloud. One of them ${hole}.`
  );
}

/** For the linear-time test. */
export const RULE_PATTERNS: readonly RegExp[] = [
  FIRESTORE_ALLOW,
  OPEN_UNTIL_A_DATE,
  ONLY_SIGNED_IN,
  USES_SUPABASE,
  RLS_OFF,
  POLICY,
  APPWRITE_ANYONE,
  POCKETBASE_ANYONE,
  HASURA_ANYONE,
  AMPLIFY_ANYONE,
  TERRAFORM_ACL,
  TERRAFORM_BINDING,
];

export const pack: CheckPack = {
  pageChecks: [
    {
      id: "served-cloud-rights-open",
      method: "body-pattern",
      title: "These cloud access rules let everyone in",
      category: "information-disclosure",
      severity: "high",
      description:
        "The scanned address answered with access rules for Amazon or Google Cloud that let strangers write files or take a role.",
      riskImpact:
        "With a rule like this, no password is needed. Anyone who knows the name of the bucket can replace your files with their own, and anyone who can take the role can use everything it reaches.",
      explanation:
        "The check reads the answer as a policy of Amazon's cloud in JSON, or as Terraform. It reports a rule for everyone that allows more than reading, a role that any GitHub repository can take because the rule does not name yours, a bucket anyone may write to, and a Google Cloud role for all users that can change things. Public reading, which a website's own files need, is not reported, nor is a rule with a condition. Whether these rules are the ones in use was not tested.",
      fixSteps: [
        "Name who may come in instead of *: an account, a role or a service.",
        "For GitHub Actions, add a condition on token.actions.githubusercontent.com:sub with your own repository and branch.",
        "Turn on Block Public Access for buckets that do not serve a website, and use signed links for uploads.",
        "Look at the files and the access log for changes nobody on your team made, and take the file off the web server.",
      ],
      codeExamples: [
        {
          label: "A role only one repository can take",
          language: "json",
          code: '"Condition": {\n  "StringEquals": {\n    "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",\n    "token.actions.githubusercontent.com:sub": "repo:your-org/your-repo:ref:refs/heads/main"\n  }\n}',
        },
      ],
      references: [
        "https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html",
        "https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services",
      ],
      cwe: "CWE-732",
      owasp: "A01:2021",
      seoDescription:
        "Finds cloud access rules that let anyone write to a bucket or take a role, such as Principal * with s3:PutObject, and shows how to close them.",
      evidenceClass: "observed",
      confidence: 88,
      evidenceNote:
        "The scanner read the rules themselves. It did not send anything to the cloud.",
      tier: "exploitable",
      run(ctx) {
        const evidence = openCloudRights(ctx);
        return evidence ? { evidence } : null;
      },
    },
    {
      id: "served-database-rules-open",
      method: "body-pattern",
      title: "These database rules let everyone in",
      category: "information-disclosure",
      severity: "high",
      description:
        "The scanned address answered with database rules, such as those of Firebase or Supabase, that let strangers change or read what is stored.",
      riskImpact:
        "Firebase and Supabase are asked straight from the browser with a key that is public. The rules are the only lock, so with an open rule anyone can change, delete or copy the data without touching your site.",
      explanation:
        "The check reads the answer as a file of rules: Firestore and Storage rules, the JSON of the Realtime Database, or SQL with row level security policies for Supabase. It reports writing that is open to everyone or to everyone who signs up, row level security that is turned off, and a database that can be read as a whole. Permission files of Appwrite, PocketBase, Hasura and Amplify are read the same way. A list that anyone may read, and a form that anyone may add to, are not reported. Whether these rules are the ones in use was not tested.",
      fixSteps: [
        "Tie every rule to the owner of the row: request.auth.uid == userId in Firebase, auth.uid() = user_id in Supabase.",
        "Turn on row level security for every table in the public schema, then add only the policies the app needs.",
        "Look at the data for changes nobody on your team made, and take the rules file off the web server.",
      ],
      codeExamples: [
        {
          label: "Firestore",
          language: "javascript",
          code: "match /users/{userId} {\n  allow read, write: if request.auth.uid == userId;\n}",
        },
        {
          label: "Supabase",
          language: "sql",
          code: 'alter table profiles enable row level security;\ncreate policy "own row" on profiles for all\n  using (auth.uid() = id) with check (auth.uid() = id);',
        },
      ],
      references: [
        "https://firebase.google.com/docs/rules/insecure-rules",
        "https://supabase.com/docs/guides/database/postgres/row-level-security",
      ],
      cwe: "CWE-862",
      owasp: "A01:2021",
      seoDescription:
        "Finds Firebase and Supabase rules that let anyone change or read your database, such as allow write: if true, and shows how to close them.",
      evidenceClass: "observed",
      confidence: 88,
      evidenceNote:
        "The scanner read the rules themselves. It did not send anything to the database.",
      tier: "exploitable",
      run(ctx) {
        const evidence = openDatabaseRules(ctx);
        return evidence ? { evidence } : null;
      },
    },
    {
      id: "served-server-setup-file",
      method: "body-pattern",
      title: "This address serves a server's own setup file",
      category: "information-disclosure",
      severity: "medium",
      description:
        "The scanned address answered with a setup file of nginx, Apache, PHP, SSH or PostgreSQL.",
      riskImpact:
        "The file shows how the server is put together: folders, internal addresses, which accounts may log in, and what is not protected. That saves an attacker most of the guessing.",
      explanation:
        "The check reads the answer as a file. It has to open with a setting of that program and hold more of them, such as server_name and proxy_pass for nginx or PermitRootLogin for SSH. A web page that shows such settings is never read this way, and files named as samples or documentation are left out. When the file has a setting that is a hole on its own, such as a folder listing or a database that trusts every address, the report names it.",
      fixSteps: [
        "Take the file off the web server. Setup files belong in /etc, not in the web root.",
        "Look at what it named: close internal addresses from outside, and correct any setting the report points out.",
        "Deploy only the folder that is meant to be public, so files beside it are never copied along.",
      ],
      codeExamples: denyExamples("[.](conf|ini)$", "[.](conf|ini)$"),
      references: [
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/538.html",
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Finds an address on your site that hands out an nginx, Apache, PHP, SSH or PostgreSQL setup file, and how to take it down.",
      evidenceClass: "proof",
      evidenceNote:
        "The answer itself is the file: the scanner read its settings.",
      tier: "exploitable",
      run(ctx) {
        const evidence = serverSetup(ctx);
        return evidence ? { evidence } : null;
      },
    },
    {
      id: "served-tool-without-login",
      method: "body-pattern",
      title: "This address serves a data or admin tool without a login",
      category: "information-disclosure",
      severity: "high",
      description:
        "The scanned address answered as a database, model server, cluster or queue tool that lets any visitor in.",
      riskImpact:
        "Tools like these are made for a private network. Whoever reaches one can usually read what it stores, and often change it, delete it or run work on your hardware.",
      explanation:
        "The check reads the answer of the scanned address and looks for a page or a list that the tool keeps back once a login is set: the databases in Mongo Express or CouchDB, the keys in Redis Commander, the workers in Flower, the models in Ollama, the collections in Qdrant, the classes in Weaviate, the buckets of an object store, or a list from a Kubernetes API. A version number, a login page and a refusal are not reported. The names in the lists are not copied into the report.",
      fixSteps: [
        "Bind the tool to 127.0.0.1 or to a private network, and close its port in the firewall.",
        "If people need it from outside, put a VPN or a proxy with a login in front of it, and turn on the tool's own login where it has one.",
        "Look through the access log for visitors you do not know, and change any password or key the tool could show.",
      ],
      codeExamples: [
        {
          label: "Docker Compose: reachable from this server only",
          language: "yaml",
          code: 'services:\n  ollama:\n    image: ollama/ollama\n    ports:\n      - "127.0.0.1:11434:11434"',
        },
      ],
      references: [
        "https://cwe.mitre.org/data/definitions/306.html",
        "https://owasp.org/Top10/A05_2021-Security_Misconfiguration/",
      ],
      cwe: "CWE-306",
      owasp: "A05:2021",
      seoDescription:
        "Finds Ollama, CouchDB, Qdrant, Mongo Express, Kubernetes and similar tools that answer any visitor without a login, and how to close them.",
      evidenceClass: "proof",
      evidenceNote:
        "The answer itself is the tool's own page or list, given without a login.",
      tier: "exploitable",
      run(ctx) {
        const tool = openTool(ctx);
        return tool
          ? {
              evidence: `The address answered as ${tool}, without asking for a login.`,
            }
          : null;
      },
    },
    {
      id: "served-database-dump",
      method: "body-pattern",
      title: "This address serves a database dump with people's data",
      category: "information-disclosure",
      severity: "critical",
      description:
        "The scanned address answered with a SQL dump that holds rows and a column for email addresses or passwords.",
      riskImpact:
        "Anyone with the address can download the accounts in it. Email addresses are used for phishing, and password hashes are cracked offline and tried on other sites.",
      explanation:
        "The check reads the answer as a file. It looks for the header a dump tool writes, or for CREATE TABLE statements, and then needs at least one INSERT or COPY statement and a column named for an email address, a password, a card or an identity number. A web page that shows SQL is never read this way, and files named as samples, schemas, migrations or course material are left out. No row is copied into the report.",
      fixSteps: [
        "Take the file off the web server now and keep dumps where it cannot serve them.",
        "Treat the accounts as disclosed: reset the passwords, revoke tokens stored in the tables, and find out whether the law where you are wants the breach reported.",
        "Look through the access log for the address to see who fetched it and when.",
      ],
      codeExamples: denyExamples(
        "[.](sql|sqlite3?|dump)$",
        "[.](sql|sqlite3?|dump)$",
      ),
      references: [
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/530.html",
      ],
      cwe: "CWE-530",
      owasp: "A05:2021",
      seoDescription:
        "Finds an address on your site that hands out a SQL dump with email addresses or password hashes in it, and how to take it down.",
      evidenceClass: "proof",
      evidenceNote:
        "The answer itself is the dump: the scanner read its statements and column names.",
      tier: "exploitable",
      run(ctx) {
        const lines = dataFileLines(ctx);
        if (!lines) return null;
        const marker = SQL_DUMP_MARKERS.find(([re]) => re.test(ctx.body))?.[1];
        const rows = countMatching(
          lines,
          /^[ \t]*(?:INSERT INTO\b|COPY \S{1,100} ?\([^)]{1,500}\) FROM stdin)/i,
        );
        if (rows === 0 || !lines.some((l) => PRIVATE_COLUMN.test(l)))
          return null;
        if (!marker && countMatching(lines, /^[ \t]*CREATE TABLE\b/i) === 0)
          return null;
        return {
          evidence: `The address answered with a SQL dump (${marker ?? "CREATE TABLE and INSERT INTO statements"}) that fills a column for email addresses, passwords or identity numbers. No rows are copied into this report.`,
        };
      },
    },
    {
      id: "served-log-file",
      method: "body-pattern",
      title: "This address serves a log of visits or passwords",
      category: "information-disclosure",
      severity: "high",
      description:
        "The scanned address answered with a web server access log, or with an application log that has passwords written in it.",
      riskImpact:
        "An access log lists who asked for what, with every token that was in a URL, such as a password reset link. A password in a log works for whoever reads it first.",
      explanation:
        "The check reads the answer as a file. It needs two lines in the combined format that Apache and nginx write, or a dated log line in which a password has a value that is not masked. A web page that shows log lines is never read this way, and files named as samples or course material are left out. The report counts the lines and copies none of them.",
      fixSteps: [
        "Take the file off the web server and write logs outside the web root, for example to /var/log.",
        "Change every password that is in the log, and end the sessions and reset links whose tokens are in it.",
        "Stop logging passwords: log who signed in and whether it worked.",
      ],
      codeExamples: denyExamples("[.]log([.][0-9]+)?$", "[.]log"),
      references: [
        "https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html",
        "https://cwe.mitre.org/data/definitions/532.html",
      ],
      cwe: "CWE-532",
      owasp: "A09:2021",
      seoDescription:
        "Finds an address on your site that hands out a server log with visitors' requests or written-out passwords, and how to take it down.",
      evidenceClass: "proof",
      evidenceNote: "The answer itself is the log: the scanner read its lines.",
      tier: "exploitable",
      run(ctx) {
        const lines = dataFileLines(ctx);
        if (!lines) return null;
        const passwords = lines.filter(logsPassword).length;
        if (passwords > 0)
          return {
            evidence: `The address answered with a log in which ${pluralize(passwords, "line")} in the part read shows a password. None is copied into this report.`,
          };
        const visits = countMatching(lines, ACCESS_LOG_LINE);
        if (visits < 2) return null;
        return {
          evidence: `The address answered with a web server access log: ${pluralize(visits, "request line")} in the part read. No address or URL is copied into this report.`,
        };
      },
    },
    {
      id: "served-table-of-personal-data",
      method: "body-pattern",
      title: "This address serves a table of people's private data",
      category: "information-disclosure",
      severity: "high",
      description:
        "The scanned address answered with a CSV table that lists people beside passwords, card numbers, identity numbers or dates of birth.",
      riskImpact:
        "Anyone with the address can download the list. That is enough to open accounts in someone's name, and in most countries the people in it have to be told.",
      explanation:
        "The check reads the first line of the answer as column names. It needs an email column and one that is private beside it (a password, a card, bank or identity number, or a date of birth), and at least two rows that fill both. Beside a password, a card or a social security number, a column of names is enough. A list of names and email addresses alone is not reported, because contact lists are often public on purpose. Files named as samples and rows with example.com addresses are left out. No row is copied into the report.",
      fixSteps: [
        "Take the file off the web server now, and check the access log for who fetched it.",
        "Hand exports out through a page that checks who is asking, or a link that expires soon.",
        "Find out whether the law where you are wants the people in the list or a regulator told.",
      ],
      codeExamples: denyExamples("[.](csv|tsv)$", "[.](csv|tsv)$"),
      references: [
        "https://owasp.org/Top10/A01_2021-Broken_Access_Control/",
        "https://cwe.mitre.org/data/definitions/359.html",
      ],
      cwe: "CWE-359",
      owasp: "A01:2021",
      seoDescription:
        "Finds an address on your site that hands out a CSV of people with their passwords, card numbers or dates of birth, and how to fix it.",
      evidenceClass: "observed",
      evidenceNote:
        "The column names and the filled rows are in the answer. Whether the people are real is not something the scanner can tell.",
      tier: "exploitable",
      run(ctx) {
        const lines = dataFileLines(ctx);
        const found = lines && privateColumns(lines);
        if (!found) return null;
        const [fields, rows] = found;
        return {
          evidence: `The address answered with a table of people with the columns ${fields.join(", ")} filled in on ${pluralize(rows, "row")} in the part read. No row is copied into this report.`,
        };
      },
    },
    {
      id: "served-storage-listing",
      method: "body-pattern",
      title: "This address lists the files of a storage bucket",
      category: "information-disclosure",
      severity: "medium",
      description:
        "The scanned address answered with the XML file list that Amazon S3, Google Cloud Storage or Azure Blob Storage gives to anyone who may list a bucket.",
      riskImpact:
        "Files that were only safe because nobody knew their names can now be found: uploads, invoices, exports and old backups.",
      explanation:
        "The check looks for the list format of the storage service with at least one file in it. Some buckets are open on purpose, such as public data sets, so this is rated medium and the scanner does not open the files. If the bucket holds anything people uploaded, treat it as urgent.",
      fixSteps: [
        "Take away the permission to list: s3:ListBucket for everyone on S3, storage.objects.list for allUsers on Google Cloud, container access on Azure.",
        "Read through the list as a stranger would and move anything private to a bucket that is closed.",
        "Put the files behind a CDN that may read single files and not the list.",
      ],
      codeExamples: [
        {
          label: "AWS CLI: close a bucket to the public",
          language: "bash",
          code: "aws s3api put-public-access-block --bucket NAME --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true",
        },
      ],
      references: [
        "https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html",
        "https://learn.microsoft.com/azure/storage/blobs/anonymous-read-access-prevent",
        "https://cwe.mitre.org/data/definitions/548.html",
      ],
      cwe: "CWE-548",
      owasp: "A05:2021",
      seoDescription:
        "Finds an address on your site that answers with the file list of an S3, Google Cloud or Azure storage bucket, and how to close it.",
      evidenceClass: "proof",
      evidenceNote:
        "The answer itself is the list: the scanner read the format and a file name in it.",
      tier: "exploitable",
      run({ body }) {
        const s3 =
          /^\s{0,20}(?:<\?xml[^>]{0,200}>\s{0,20})?<ListBucketResult[\s>]/.test(
            body,
          );
        const azure =
          !s3 &&
          /^\s{0,20}(?:<\?xml[^>]{0,200}>\s{0,20})?<EnumerationResults[\s>]/.test(
            body,
          );
        if (!s3 && !azure) return null;
        const files = body.split(s3 ? "<Contents>" : "<Blob>").length - 1;
        if (files === 0) return null;
        return {
          evidence: `The address answered with the file list of ${s3 ? "a storage bucket in the S3 format" : "an Azure storage container"}: ${pluralize(files, "file")} in the part read.`,
        };
      },
    },
    {
      id: "page-links-database-backup",
      method: "dom-structure",
      title: "The page links to a database backup",
      category: "information-disclosure",
      severity: "medium",
      description:
        "A link on the page points to a file on this site that is named like a database backup, such as /backup/shop-2026-01.sql.gz.",
      riskImpact:
        "If the file opens, anyone who follows the link gets the database: names, email addresses, orders and password hashes. Search engines follow links too, so the file can turn up in their results.",
      explanation:
        "The check reads the links of the page and looks for a file on the same host that ends in .sql, .dump or .bak, packed or not, and has a word such as backup, dump or db in its path. The scanner did not open the file, so it cannot say what is in it or whether it still exists, and the rating stays at medium for that reason. Files named as samples, schemas, course material or open data are left out.",
      fixSteps: [
        "Open the link in a private window. If the file downloads, move it out of the web root now.",
        "Treat what was in it as read by others: change the passwords and keys it holds, and check the access log for the path.",
        "Keep backups where the web server cannot serve them, and hand them out through a page that asks who is asking.",
        "Remove the link.",
      ],
      codeExamples: denyExamples(
        "[.](sql|dump|bak)([.](gz|zip|bz2|xz))?$",
        "[.](sql|dump|bak)([.](gz|zip|bz2|xz))?$",
      ),
      references: [
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/530.html",
      ],
      cwe: "CWE-530",
      owasp: "A05:2021",
      seoDescription:
        "Finds a link on your page to a database backup such as backup.sql.gz on the same site, which anyone who follows it could download.",
      evidenceClass: "inferred",
      confidence: 70,
      evidenceNote:
        "The link and the file name are in the page. The scanner did not open the file.",
      tier: "exploitable",
      run({ url, body }) {
        const page = URL.parse(url);
        if (!page) return null;
        for (const tag of tagsWith(body, "a", /\.(?:sql|dump|bak)\b/i)) {
          const link = URL.parse(startTagAttributes(tag).href ?? "", url);
          if (!link || link.host !== page.host) continue;
          const path = link.pathname;
          if (
            DATABASE_FILE.test(path) &&
            BACKUP_WORD.test(path) &&
            !SAMPLE_WORD.test(path)
          )
            return {
              evidence: `The page links to ${path.slice(0, 200)}, a file named like a database backup. The scanner did not open it.`,
            };
        }
        return null;
      },
    },
  ],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [
    {
      id: "exposed-site-archive",
      title: "Site archive downloadable at a backup-style path",
      category: "information-disclosure",
      severity: "high",
      description:
        "A request for a file named like a site backup (backup.zip, www.zip, site.zip, backup.tar.gz) was answered with the bytes of a ZIP or gzip archive.",
      riskImpact:
        "Anyone who guesses the name can download the archive. A site archive usually holds the application's source, its configuration files with database passwords and API keys, and sometimes uploads and a database dump, so the download hands over everything needed to read the code and log in to the backend.",
      explanation:
        "The scanner asked for the first 512 bytes of each path and read the file signature: PK followed by 03 04 for ZIP, or 1f 8b 08 for gzip. A page that merely answers 200, such as a single-page app or a custom not-found page, has no such signature and never fires this. The scanner did not download the archive or open it, so it cannot say what is inside, which is why the evidence class is observed and not proof. Severity is high because backup-named archives at the web root nearly always hold source and configuration, but a harmless download of the same name exists.",
      fixSteps: [
        "Delete the archive from the web root, and keep backups in storage that the web server does not serve.",
        "Assume the archive was downloaded: rotate every credential that was in the site's configuration at the time it was made, starting with database and API keys.",
        "Check the web server's access log for requests to the path to see when it was first fetched.",
        "Stop the job or habit that writes archives into the web root, and refuse these extensions in the web server as a second line.",
      ],
      codeExamples: denyExamples(
        "(backup|www|site|public_html)[.](zip|tar[.]gz|tgz)$",
        "(backup|www|site|public_html)[.](zip|tar[.]gz|tgz)$",
      ),
      references: [
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/530.html",
        "https://www.rfc-editor.org/rfc/rfc1952",
      ],
      cwe: "CWE-530",
      owasp: "A05:2021",
      seoDescription:
        "Finds a ZIP or gzip site archive such as backup.zip or www.zip that anyone can download from the web root, and what to do about it.",
      evidenceClass: "observed",
      evidenceNote:
        "The file's first bytes are an archive signature, read from a request the scanner made.",
      tier: "exploitable",
      paths: ["/backup.zip", "/www.zip", "/site.zip", "/backup.tar.gz"],
      method: "GET",
      range: { start: 0, end: 511 },
      scanTier: "deep",
      verify(r) {
        if (!served(r) || looksLikeHtml(r)) return null;
        if (startsWith(r.bytes, ZIP_LOCAL_HEADER)) {
          const nameLength = (r.bytes[26] ?? 0) | ((r.bytes[27] ?? 0) << 8);
          const first =
            nameLength > 0 ? printable(r.bytes, 30, 30 + nameLength) : "";
          return {
            evidence: `${pathOf(r)} answered ${r.status} with a ZIP archive${first ? ` whose first entry is ${first}` : ""}. It was not downloaded in full or opened.`,
          };
        }
        // Reserved flag bits must be zero in a real gzip header.
        if (startsWith(r.bytes, GZIP_MAGIC) && ((r.bytes[3] ?? 0) & 0xe0) === 0)
          return {
            evidence: `${pathOf(r)} answered ${r.status} with a gzip stream (1f 8b 08). It was not downloaded in full or opened.`,
          };
        return null;
      },
    },
    {
      id: "exposed-sql-dump",
      title: "SQL database dump downloadable from the web root",
      category: "information-disclosure",
      severity: "critical",
      description:
        "A request for dump.sql, db.sql, database.sql or mysql.sql was answered with a SQL dump written by mysqldump, pg_dump, phpMyAdmin, Adminer or sqlite3, or with CREATE TABLE and INSERT INTO statements.",
      riskImpact:
        "The dump is the database: every table, every row, and the password hashes, email addresses, tokens and personal data in them. An attacker needs no account and no vulnerability, only the file name, and can then crack the hashes offline and use the schema to target the live application.",
      explanation:
        "The scanner read the start of the file and looked for the header a dump tool writes (a mysqldump or pg_dump comment, a phpMyAdmin or Adminer export banner, a sqlite3 .dump preamble) or, failing that, CREATE TABLE and INSERT INTO statements at the start of lines. An HTML page, which is what a catch-all site or a login wall returns, is never read as a dump, and a query pasted into a text file has no dump header and no CREATE TABLE next to an INSERT. The finding stores counts and the marker, never rows. It is critical because what the check saw is the data itself. /backup.sql is covered by the older database-dump-file-exposed check, so this one asks for the other common names.",
      fixSteps: [
        "Remove the file from the web root now, and keep dumps in a directory the web server does not serve or in access-controlled object storage.",
        "Treat the data as disclosed: rotate every credential, token and API key stored in the database, force password resets, and decide whether the breach must be reported.",
        "Look through the access log for requests to the path to learn when it was first fetched and from where.",
        "Change the backup job so it writes outside the web root, and refuse .sql files in the web server.",
      ],
      codeExamples: denyExamples(
        "[.](sql|sqlite3?|dump)$",
        "[.](sql|sqlite3?|dump)$",
      ),
      references: [
        WSTG_BACKUPS,
        "https://dev.mysql.com/doc/refman/8.4/en/mysqldump.html",
        "https://www.postgresql.org/docs/current/app-pgdump.html",
        "https://cwe.mitre.org/data/definitions/530.html",
      ],
      cwe: "CWE-530",
      owasp: "A05:2021",
      seoDescription:
        "Finds a mysqldump, pg_dump or phpMyAdmin SQL dump such as dump.sql or db.sql that anyone can download, and how to remove it safely.",
      evidenceClass: "proof",
      evidenceNote:
        "The answer is a SQL dump: the scanner read its header or its statements.",
      tier: "exploitable",
      paths: ["/dump.sql", "/db.sql", "/database.sql", "/mysql.sql"],
      method: "GET",
      range: TEXT_RANGE,
      scanTier: "quick",
      verify(r) {
        if (!isTextFile(r)) return null;
        const marker = SQL_DUMP_MARKERS.find(([re]) => re.test(r.body))?.[1];
        const lines = linesOf(r.body);
        const creates = countMatching(lines, /^[ \t]*CREATE TABLE\b/i);
        const inserts = countMatching(lines, /^[ \t]*INSERT INTO\b/i);
        if (!marker && !(creates > 0 && inserts > 0)) return null;
        return {
          evidence: `${pathOf(r)} answered ${r.status} with a SQL dump (${marker ?? "CREATE TABLE and INSERT INTO statements"}): ${pluralize(creates, "CREATE TABLE statement")} and ${pluralize(inserts, "INSERT INTO statement")} in the part read. No rows are copied into this report.`,
        };
      },
    },
    {
      id: "exposed-postgres-custom-dump",
      title: "PostgreSQL dump downloadable from the web root",
      category: "information-disclosure",
      severity: "critical",
      description:
        "A request for a path such as backup.dump or db.dump was answered with a PostgreSQL pg_dump custom-format archive, which starts with the bytes PGDMP.",
      riskImpact:
        "A custom-format dump holds the whole database. pg_restore opens it with no password, so whoever downloads it can restore it locally and read every table, including password hashes, tokens and personal data.",
      explanation:
        "The scanner read the first bytes: PGDMP, then the archive version (major 1, minor 10 to 20) and an integer size of 4. A plain-text answer or an HTML page cannot pass that. pg_dump's plain SQL format is covered by the SQL dump check; this one is for the compressed -Fc format that has no readable header. It is critical for the same reason a SQL dump is: what the check saw is the database.",
      fixSteps: [
        "Remove the file from the web root and keep dumps outside it, or in object storage that needs credentials.",
        "Treat the data as disclosed: rotate credentials and tokens stored in it and force password resets.",
        "Check the web server's access log for earlier requests to the path.",
        "Add a rule that refuses .dump and .backup files, and fix the job that wrote the file there.",
      ],
      codeExamples: denyExamples(
        "[.](dump|backup|pgdump)$",
        "[.](dump|backup|pgdump)$",
      ),
      references: [
        WSTG_BACKUPS,
        "https://www.postgresql.org/docs/current/app-pgdump.html",
        "https://www.postgresql.org/docs/current/app-pgrestore.html",
      ],
      cwe: "CWE-530",
      owasp: "A05:2021",
      seoDescription:
        "Finds a PostgreSQL custom-format dump (PGDMP) such as backup.dump or db.dump that anyone can download, and how to remove it.",
      evidenceClass: "proof",
      evidenceNote:
        "The file starts with the PGDMP signature and a valid archive version.",
      tier: "exploitable",
      paths: [
        "/backup.dump",
        "/db.dump",
        "/dump.dump",
        "/database.dump",
        "/backup.backup",
      ],
      method: "GET",
      range: { start: 0, end: 63 },
      scanTier: "deep",
      verify(r) {
        if (!served(r) || looksLikeHtml(r)) return null;
        const b = r.bytes;
        if (!startsWith(b, ascii("PGDMP"))) return null;
        const [major, minor, , intSize] = [b[5], b[6], b[7], b[8]];
        if (major !== 1 || minor === undefined || minor < 10 || minor > 20)
          return null;
        if (intSize !== 4) return null;
        return {
          evidence: `${pathOf(r)} answered ${r.status} with a pg_dump custom-format archive (PGDMP, archive version 1.${minor}). It was not downloaded in full or restored.`,
        };
      },
    },
    {
      id: "exposed-sqlite-database",
      title: "SQLite database file downloadable from the web root",
      category: "information-disclosure",
      severity: "critical",
      description:
        "A request for a path such as db.sqlite3, database.sqlite or data.db was answered with a SQLite 3 database file.",
      riskImpact:
        "The file is the application's data. Anyone can open it with the sqlite3 command and read every table, including users, password hashes, session rows and whatever the application stores. Django, Laravel and many small apps keep their only database in one such file.",
      explanation:
        "The scanner read the first 100 bytes, the SQLite file header: the string SQLite format 3, a NUL, then a page size that is a power of two between 512 and 65536 and file-format versions of 1 or 2. Text that merely mentions SQLite does not have that layout. The finding records the page size and nothing from the tables. It is critical because the file is the data, readable with no credentials.",
      fixSteps: [
        "Move the database file out of the web root, or point the web server's document root at a public subdirectory that does not contain it.",
        "Treat the data as disclosed: rotate secrets and tokens stored in it and force password resets.",
        "Look in the access log for earlier requests to the path.",
        "Refuse .sqlite, .sqlite3 and .db files in the web server as a second line.",
      ],
      codeExamples: denyExamples("[.](sqlite3?|db)$", "[.](sqlite3?|db)$"),
      references: [
        "https://www.sqlite.org/fileformat.html",
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/538.html",
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Finds a SQLite database file such as db.sqlite3 or database.sqlite that anyone can download from the web root, and how to move it.",
      evidenceClass: "proof",
      evidenceNote:
        "The file starts with the SQLite 3 header and a valid page size.",
      tier: "exploitable",
      paths: [
        "/db.sqlite3",
        "/db.sqlite",
        "/database.sqlite",
        "/database/database.sqlite",
        "/database.db",
        "/data.db",
      ],
      method: "GET",
      range: { start: 0, end: 99 },
      scanTier: "deep",
      verify(r) {
        if (!served(r) || !startsWith(r.bytes, SQLITE_MAGIC)) return null;
        const raw = ((r.bytes[16] ?? 0) << 8) | (r.bytes[17] ?? 0);
        const pageSize = raw === 1 ? 65536 : raw;
        const powerOfTwo = pageSize > 0 && (pageSize & (pageSize - 1)) === 0;
        if (!powerOfTwo || pageSize < 512 || pageSize > 65536) return null;
        const versions = [r.bytes[18], r.bytes[19]];
        if (!versions.every((v) => v === 1 || v === 2)) return null;
        return {
          evidence: `${pathOf(r)} answered ${r.status} with a SQLite 3 database (page size ${pageSize} bytes). No table was read.`,
        };
      },
    },
    {
      id: "exposed-php-error-log",
      title: "PHP error log downloadable from the web root",
      category: "information-disclosure",
      severity: "medium",
      description:
        "A request for error_log or php_errors.log was answered with PHP's own error log: dated lines that begin PHP Warning, PHP Notice or PHP Fatal error.",
      riskImpact:
        "The log names the server's file paths, the scripts that fail and the line they fail on, and often the SQL or values that were being handled. That is a map of the application and, on a busy site, a feed of the failures an attacker can try to trigger.",
      explanation:
        "The scanner read the start of the file and matched PHP's log line format: a bracketed date and time, then PHP and a level such as Warning or Fatal error. A page of markup is never read as a log, and prose that talks about PHP errors does not start its lines that way. Medium, because paths and error text help an attacker plan but are not a credential. The finding names the first server path it saw and copies nothing else.",
      fixSteps: [
        "Delete the file from the web root and set error_log in php.ini to a path outside the document root, such as /var/log/php/error.log.",
        "Keep display_errors off in production so errors go to the log and not to visitors.",
        "On cPanel, set the log location from the PHP settings screen, not the default of writing error_log into each directory.",
        "Review the log for secrets that were printed into it, and rotate any you find.",
      ],
      codeExamples: [
        {
          label: "php.ini",
          language: "ini",
          code: "display_errors = Off\nlog_errors = On\nerror_log = /var/log/php/error.log",
        },
        ...denyExamples(
          "(^|/)(error_log|php_errors[.]log)$",
          "(error_log|php_errors[.]log)",
        ),
      ],
      references: [
        "https://www.php.net/manual/en/errorfunc.configuration.php#ini.error-log",
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/532.html",
      ],
      cwe: "CWE-532",
      owasp: "A05:2021",
      seoDescription:
        "Finds a PHP error_log or php_errors.log that anyone can download from the web root, and how to move it out of reach.",
      evidenceClass: "proof",
      evidenceNote:
        "The answer is a PHP error log: its lines are in the format PHP writes.",
      paths: ["/error_log", "/php_errors.log"],
      method: "GET",
      range: TEXT_RANGE,
      scanTier: "deep",
      verify(r) {
        if (!isTextFile(r)) return null;
        const evidence = phpLogEvidence(r);
        return evidence ? { evidence } : null;
      },
    },
    {
      id: "exposed-laravel-log",
      title: "Laravel application log downloadable from the web root",
      category: "information-disclosure",
      severity: "high",
      description:
        "A request for storage/logs/laravel.log was answered with a Laravel log: dated lines such as local.ERROR or production.ERROR.",
      riskImpact:
        "Laravel writes exception messages and stack traces to this file, and those can include SQL with bound values, file paths, email addresses, tokens in URLs and, when someone logs a request or a config array, secrets. It is also a live feed of what fails, which tells an attacker what to probe next.",
      explanation:
        "The scanner read the start of the file and matched the line Laravel's logger (Monolog) writes: a bracketed timestamp, an environment name, a dot and a level such as ERROR. An HTML page, including a log viewer's login screen, is never read as a log. The file is only reachable when the web server's document root is the project directory instead of public/, so seeing it usually means the whole project, .env included, may be exposed too. High for that reason. The finding counts lines by level and copies none of them.",
      fixSteps: [
        "Point the web server's document root at the project's public directory, so storage/ and .env are not served at all.",
        "Check whether /.env, /storage and /vendor answer from the same host, and fix the root for all of them.",
        "Rotate APP_KEY and any credential that appears in the log, because the file may have been read already.",
        "Set APP_DEBUG=false and LOG_LEVEL to error or higher in production.",
      ],
      codeExamples: [
        {
          label: "nginx: serve only public/",
          language: "nginx",
          code: "server {\n  root /var/www/app/public;\n  location ~ /[.] { deny all; }\n}",
        },
        {
          label: ".env (production)",
          language: "ini",
          code: "APP_ENV=production\nAPP_DEBUG=false\nLOG_LEVEL=error",
        },
      ],
      references: [
        "https://laravel.com/docs/logging",
        "https://laravel.com/docs/deployment#web-server-configuration",
        "https://cwe.mitre.org/data/definitions/532.html",
      ],
      cwe: "CWE-532",
      owasp: "A05:2021",
      seoDescription:
        "Finds a Laravel storage/logs/laravel.log that anyone can download, with stack traces and paths, and why the document root is wrong.",
      evidenceClass: "proof",
      evidenceNote:
        "The answer is a Laravel log: its lines are in the format Laravel's logger writes.",
      tier: "exploitable",
      paths: ["/storage/logs/laravel.log"],
      method: "GET",
      range: TEXT_RANGE,
      scanTier: "quick",
      verify(r) {
        if (!isTextFile(r)) return null;
        const hits = linesOf(r.body).flatMap((l) => {
          const m = MONOLOG_LINE.exec(l);
          return m ? [{ env: m[1]!, level: m[2]! }] : [];
        });
        if (hits.length === 0) return null;
        const levels = [...new Set(hits.map((h) => h.level))].join(", ");
        return {
          evidence: `${pathOf(r)} answered ${r.status} with ${pluralize(hits.length, "log line")} in the part read, from the ${hits[0]!.env} environment, at the levels ${levels}. No line is copied into this report.`,
        };
      },
    },
    {
      id: "exposed-wordpress-debug-log",
      title: "WordPress debug.log downloadable from wp-content",
      category: "information-disclosure",
      severity: "medium",
      description:
        "A request for /wp-content/debug.log was answered with WordPress's debug log, whose lines begin with a date and PHP Warning, PHP Notice or PHP Fatal error.",
      riskImpact:
        "WordPress writes plugin and theme errors here when WP_DEBUG_LOG is on, with the server path of each failing file. That names the plugins and versions in use, which an attacker matches against known vulnerabilities, and sometimes includes request data or database errors.",
      explanation:
        "The scanner read the start of wp-content/debug.log and matched PHP's log line format. An HTML page is never read as a log. This is a different file from the /debug.log at the site root, which the older debug-log check covers, and it fires only when this exact path holds PHP log lines. Medium: it discloses structure and failures, not credentials by itself. The finding names the first server path it saw and copies nothing else.",
      fixSteps: [
        "Delete wp-content/debug.log and set WP_DEBUG_LOG to a path outside the web root, or turn it off once the problem is fixed.",
        "Never leave WP_DEBUG on in production; set WP_DEBUG_DISPLAY to false so errors do not reach visitors either.",
        "Refuse .log files in wp-content in the web server.",
        "Read the log for plugin names and update or remove the ones it shows failing.",
      ],
      codeExamples: [
        {
          label: "wp-config.php",
          language: "php",
          code: "define( 'WP_DEBUG', true );\ndefine( 'WP_DEBUG_DISPLAY', false );\ndefine( 'WP_DEBUG_LOG', '/var/log/wordpress/debug.log' );",
        },
        ...denyExamples("[.]log$", "[.]log"),
      ],
      references: [
        "https://developer.wordpress.org/advanced-administration/debug/debug-wordpress/",
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/532.html",
      ],
      cwe: "CWE-532",
      owasp: "A05:2021",
      seoDescription:
        "Finds a WordPress wp-content/debug.log that anyone can download, which names plugins and server paths, and how to move it.",
      evidenceClass: "proof",
      evidenceNote:
        "The answer is a PHP log at WordPress's debug log path, in the format PHP writes.",
      paths: ["/wp-content/debug.log"],
      method: "GET",
      range: TEXT_RANGE,
      scanTier: "deep",
      verify(r) {
        if (!isTextFile(r)) return null;
        const evidence = phpLogEvidence(r);
        return evidence ? { evidence } : null;
      },
    },
    {
      id: "exposed-package-manager-log",
      title: "npm or Yarn debug log downloadable from the web root",
      category: "information-disclosure",
      severity: "medium",
      description:
        "A request for npm-debug.log, yarn-error.log or yarn-debug.log was answered with the log npm or Yarn writes when a command fails.",
      riskImpact:
        "These logs record the command line, the working directory, the user's home path, the PATH, the registry in use and the dependency tree. A command line that included a token, or a registry URL with credentials in it, is written out in full.",
      explanation:
        "The scanner matched the structure each tool uses: npm's numbered lines (0 info it worked if it ends with ok, 0 verbose cli) or Yarn's Arguments, Yarn version, Node version and Platform header. A page of markup is never read as a log. The finding names which tool wrote the file and copies no line. Medium: the content is environment detail and a possible stray credential, not application data.",
      fixSteps: [
        "Delete the log and add npm-debug.log* and yarn-error.log to .gitignore and to the deploy ignore list.",
        "Stop running package installs in the directory the web server serves, or deploy only the built output.",
        "Rotate any registry token or password that appears in the command line the log recorded.",
        "Refuse .log files in the web server.",
      ],
      codeExamples: [
        {
          label: ".gitignore",
          language: "text",
          code: "npm-debug.log*\nyarn-debug.log*\nyarn-error.log*",
        },
        ...denyExamples("[.]log$", "[.]log"),
      ],
      references: [
        "https://docs.npmjs.com/cli/v10/using-npm/logging",
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/532.html",
      ],
      cwe: "CWE-532",
      owasp: "A05:2021",
      seoDescription:
        "Finds an npm-debug.log or yarn-error.log that anyone can download from the web root, and what these logs leak.",
      evidenceClass: "proof",
      evidenceNote:
        "The answer is a package manager log: its first lines have the structure npm or Yarn writes.",
      paths: ["/npm-debug.log", "/yarn-error.log", "/yarn-debug.log"],
      method: "GET",
      range: TEXT_RANGE,
      scanTier: "deep",
      verify(r) {
        if (!isTextFile(r)) return null;
        const npm = /^0 (?:info it worked if it ends with ok|verbose cli )/m;
        const yarn =
          /^Yarn version:/m.test(r.body) &&
          /^Node version:/m.test(r.body) &&
          /^(?:Platform:|Trace:)/m.test(r.body);
        const tool = npm.test(r.body) ? "npm" : yarn ? "Yarn" : null;
        if (!tool) return null;
        return {
          evidence: `${pathOf(r)} answered ${r.status} with a ${tool} debug log, recognised by the structure ${tool} writes. No line is copied into this report.`,
        };
      },
    },
    {
      id: "exposed-access-log",
      title: "Web server access log downloadable from the web root",
      category: "information-disclosure",
      severity: "high",
      description:
        "A request for access.log or access_log was answered with a web server access log in the combined log format, one line per request.",
      riskImpact:
        "The log lists every visitor's IP address and the URL they asked for, with query strings. Password-reset and invitation links, session tokens in URLs and search terms end up there, so the file can be used to take over accounts as well as to identify visitors.",
      explanation:
        "The scanner read the start of the file and counted lines in the Apache and nginx combined format (client, identity, user, a bracketed time, the quoted request, the status and a size). It needs two such lines, so one sample line in a text file is not enough, and a page of markup is never read as a log. The finding counts lines and distinct client addresses; it copies no address or URL. High because what it saw is other people's traffic, with the URLs intact.",
      fixSteps: [
        "Delete the file from the web root and write the log to /var/log, outside the document root.",
        "Treat any token that appeared in a logged URL as exposed: invalidate outstanding reset links and sessions.",
        "Check whether other logs sit beside it (error.log, access.log.1) and remove them too.",
        "Do not put secrets in query strings, so a log that does leak has less in it.",
      ],
      codeExamples: [
        {
          label: "nginx",
          language: "nginx",
          code: "access_log /var/log/nginx/access.log combined;\nerror_log  /var/log/nginx/error.log warn;",
        },
        ...denyExamples("[.]log([.][0-9]+)?$", "[.]log"),
      ],
      references: [
        "https://httpd.apache.org/docs/2.4/logs.html",
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/532.html",
      ],
      cwe: "CWE-532",
      owasp: "A05:2021",
      seoDescription:
        "Finds a web server access.log that anyone can download, which lists visitors and the URLs they requested, and how to move it.",
      evidenceClass: "proof",
      evidenceNote:
        "The answer is an access log: its lines are in the combined log format.",
      tier: "exploitable",
      paths: [
        "/access.log",
        "/logs/access.log",
        "/log/access.log",
        "/access_log",
        "/logs/access_log",
      ],
      method: "GET",
      range: TEXT_RANGE,
      scanTier: "deep",
      verify(r) {
        if (!isTextFile(r)) return null;
        const clients = linesOf(r.body).flatMap((l) => {
          const m = ACCESS_LOG_LINE.exec(l);
          return m ? [m[1]!] : [];
        });
        if (clients.length < 2) return null;
        return {
          evidence: `${pathOf(r)} answered ${r.status} with ${pluralize(clients.length, "request line")} in the combined log format from ${pluralize(new Set(clients).size, "distinct client address", "distinct client addresses")} in the part read. No address or URL is copied into this report.`,
        };
      },
    },
    {
      id: "exposed-web-server-error-log",
      title: "Web server error log downloadable from the web root",
      category: "information-disclosure",
      severity: "medium",
      description:
        "A request for error.log was answered with an Apache or nginx error log: dated lines with a severity and, in Apache, a client address.",
      riskImpact:
        "Error logs name the files the server tried to open, the client addresses that caused each error, upstream addresses and the failures of the application behind it. That reveals the layout of the server and which paths already attract scanning.",
      explanation:
        "The scanner matched two or more lines in Apache's error format (a bracketed date, then a bracketed module and level) or nginx's (year/month/day, a level in brackets and a process id). A page of markup is never read as a log. Medium: the content is infrastructure detail and client addresses, less sensitive than an access log's URLs. The finding counts lines and names the format.",
      fixSteps: [
        "Delete the file from the web root and send the error log to /var/log, outside the document root.",
        "Refuse .log files in the web server.",
        "Read the log for credentials or tokens that an application printed into it, and rotate them.",
      ],
      codeExamples: [
        {
          label: "Apache",
          language: "apache",
          code: "ErrorLog /var/log/apache2/error.log\nLogLevel warn",
        },
        ...denyExamples("[.]log$", "[.]log"),
      ],
      references: [
        "https://httpd.apache.org/docs/2.4/logs.html#errorlog",
        "https://nginx.org/en/docs/ngx_core_module.html#error_log",
        "https://cwe.mitre.org/data/definitions/532.html",
      ],
      cwe: "CWE-532",
      owasp: "A05:2021",
      seoDescription:
        "Finds an Apache or nginx error.log that anyone can download from the web root, and how to move it out of reach.",
      evidenceClass: "proof",
      evidenceNote:
        "The answer is a server error log: its lines are in the format Apache or nginx writes.",
      paths: [
        "/error.log",
        "/logs/error.log",
        "/log/error.log",
        "/logs/error_log",
      ],
      method: "GET",
      range: TEXT_RANGE,
      scanTier: "deep",
      verify(r) {
        if (!isTextFile(r)) return null;
        const lines = linesOf(r.body);
        const apache = countMatching(lines, APACHE_ERROR_LINE);
        const nginx = countMatching(lines, NGINX_ERROR_LINE);
        if (apache < 2 && nginx < 2) return null;
        return {
          evidence: `${pathOf(r)} answered ${r.status} with ${pluralize(Math.max(apache, nginx), "error line")} in ${apache >= nginx ? "Apache" : "nginx"}'s error log format in the part read. No line is copied into this report.`,
        };
      },
    },
    {
      id: "exposed-nohup-output",
      title: "nohup.out downloadable from the web root",
      category: "information-disclosure",
      severity: "medium",
      description:
        "A request for /nohup.out was answered with a file that starts with nohup's own notice, which is what nohup writes when a command's output is captured there.",
      riskImpact:
        "nohup.out is whatever a background process printed: start-up banners with configuration, stack traces, request logs and debug output. Anything the process wrote to standard output or error, including a connection string or token it printed at start-up, is readable by anyone.",
      explanation:
        "The scanner read the first line and looked for nohup's notice, nohup: ignoring input, which nohup writes at the top of the file when it redirects output there. A file of any other content at that path does not fire, because the file's contents are otherwise arbitrary and a name alone is not evidence. Medium: the notice proves the file is a process's captured output, but not how sensitive that output is.",
      fixSteps: [
        "Delete the file and run the process with its output redirected to a log directory outside the web root, or under systemd or a process manager that handles logs.",
        "Do not start long-running processes from inside the document root.",
        "Read what the file held for secrets printed at start-up and rotate them.",
      ],
      codeExamples: [
        {
          label: "systemd unit",
          language: "ini",
          code: "[Service]\nExecStart=/usr/bin/node /srv/app/server.js\nStandardOutput=journal\nStandardError=journal",
        },
        ...denyExamples("(^|/)nohup[.]out$", "nohup[.]out"),
      ],
      references: [
        "https://www.gnu.org/software/coreutils/manual/html_node/nohup-invocation.html",
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/538.html",
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Finds a nohup.out in the web root, the captured output of a background process, readable by anyone, and how to stop it.",
      evidenceClass: "proof",
      evidenceNote:
        "The file starts with the notice nohup writes when it captures a command's output.",
      paths: ["/nohup.out"],
      method: "GET",
      range: TEXT_RANGE,
      scanTier: "deep",
      verify(r) {
        if (!isTextFile(r) || !r.body.startsWith("nohup: ignoring input"))
          return null;
        return {
          evidence: `${pathOf(r)} answered ${r.status} with a file that starts with nohup's notice (nohup: ignoring input). No line after it is copied into this report.`,
        };
      },
    },
    {
      id: "exposed-shell-history",
      title: "Shell history file downloadable from the web root",
      category: "information-disclosure",
      severity: "high",
      description:
        "A request for .bash_history or .zsh_history was answered with a plain-text file whose lines are almost all shell commands.",
      riskImpact:
        "A history file is a record of what an administrator typed, including connection strings, passwords passed on the command line, hostnames, internal paths and the commands used to deploy and repair the server. It is a ready-made guide to the rest of the system, and it often holds credentials in plain text.",
      explanation:
        "A history file has no signature, so this check is a judgment and is classed inferred. It requires a served, non-HTML file of at least five lines in which at least 70 percent start with a command a shell user types (cd, ls, sudo, git, ssh, mysql, docker and so on), after removing zsh's timestamp prefix. Prose, a changelog or a log does not meet that ratio. It reaches the file only when the document root is a home directory. High because the content is what an administrator typed. The finding counts lines and copies none.",
      fixSteps: [
        "Move the document root out of the home directory, or serve a subdirectory that holds only the site.",
        "Delete the history file and treat every secret that was typed on a command line as exposed: rotate passwords, keys and tokens.",
        "Refuse dotfiles in the web server.",
        "Use environment files or a secrets manager so credentials are not typed into commands.",
      ],
      codeExamples: [
        {
          label: "nginx: refuse dotfiles",
          language: "nginx",
          code: "location ~ /[.] {\n  deny all;\n  return 404;\n}",
        },
        {
          label: "Apache: refuse dotfiles",
          language: "apache",
          code: '<FilesMatch "^[.]">\n  Require all denied\n</FilesMatch>',
        },
      ],
      references: [
        "https://www.gnu.org/software/bash/manual/html_node/Bash-History-Facilities.html",
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/538.html",
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Finds a .bash_history or .zsh_history that anyone can download from the web root, a record of commands and credentials.",
      evidenceClass: "inferred",
      evidenceNote:
        "No signature identifies a history file; the lines read as shell commands in the ratio a history has.",
      confidence: 72,
      tier: "exploitable",
      paths: ["/.bash_history", "/.zsh_history"],
      method: "GET",
      range: TEXT_RANGE,
      scanTier: "deep",
      verify(r) {
        if (!isTextFile(r)) return null;
        const lines = linesOf(r.body).map((l) =>
          l.replace(ZSH_HISTORY_PREFIX, ""),
        );
        const commands = lines.filter((l) =>
          SHELL_COMMANDS.has(l.trimStart().split(/\s+/, 1)[0] ?? ""),
        ).length;
        if (lines.length < 5 || commands / lines.length < 0.7) return null;
        return {
          evidence: `${pathOf(r)} answered ${r.status} with ${pluralize(lines.length, "line")} in the part read, ${commands} of them starting with a shell command. No command is copied into this report.`,
        };
      },
    },
    {
      id: "exposed-vim-swap-file",
      title: "Vim swap file downloadable from the web root",
      category: "information-disclosure",
      severity: "high",
      description:
        "A request for .index.php.swp, .index.html.swp, .config.php.swp or .wp-config.php.swp was answered with a Vim swap file, which starts with b0VIM.",
      riskImpact:
        "Vim keeps the text of the file being edited in its swap file. If the editor was interrupted, or is still open, the swap file holds the source of a page or configuration file, including database passwords in config.php or wp-config.php, and it is served as plain bytes because its extension is not executable.",
      explanation:
        "The scanner read the first kilobyte and checked for Vim's swap header: b0VIM, a space and a version number. The header also stores the path of the file that was being edited, which the finding reports. An HTML page or a text file that mentions Vim does not start that way. High because the swap file contains source that the web server would never show if it were requested under its real name.",
      fixSteps: [
        "Delete the swap file, and check the same directory for .swo, .bak and ~ copies of other files.",
        "Do not edit files in the live document root: edit in a checkout and deploy the result.",
        "Rotate any credential in the file the swap file shadows, because its contents may have been read.",
        "Refuse dotfiles in the web server so editor leftovers are not served.",
      ],
      codeExamples: [
        {
          label: "nginx: refuse dotfiles",
          language: "nginx",
          code: "location ~ /[.] {\n  deny all;\n  return 404;\n}",
        },
        {
          label: "Apache: refuse swap and backup files",
          language: "apache",
          code: '<FilesMatch "([.]sw[a-p]|~)$">\n  Require all denied\n</FilesMatch>',
        },
      ],
      references: [
        "https://vimhelp.org/recover.txt.html",
        WSTG_BACKUPS,
        "https://cwe.mitre.org/data/definitions/538.html",
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Finds a Vim swap file such as .index.php.swp that anyone can download, holding the source of the file being edited.",
      evidenceClass: "proof",
      evidenceNote:
        "The file starts with Vim's swap header, which also records the edited file's path.",
      tier: "exploitable",
      paths: [
        "/.index.php.swp",
        "/.index.html.swp",
        "/.config.php.swp",
        "/.wp-config.php.swp",
      ],
      method: "GET",
      range: { start: 0, end: 1023 },
      scanTier: "deep",
      verify(r) {
        if (!served(r) || !startsWith(r.bytes, ascii("b0VIM "))) return null;
        const digit = r.bytes[6] ?? 0;
        if (digit < 0x30 || digit > 0x39) return null;
        const edited = printable(r.bytes, 108, 108 + 300);
        return {
          evidence: `${pathOf(r)} answered ${r.status} with a Vim swap file (b0VIM header)${edited ? ` for ${edited}` : ""}. Its contents were not read.`,
        };
      },
    },
    {
      id: "exposed-core-dump",
      title: "Process core dump downloadable from the web root",
      category: "information-disclosure",
      severity: "high",
      description:
        "A request for /core or /core.dump was answered with an ELF core file, the memory image a Linux process leaves when it crashes.",
      riskImpact:
        "A core dump is a copy of the crashed process's memory. For a web or application server that includes request bodies, session tokens, database passwords and TLS private keys that were in memory, so reading it can yield credentials that were never written to disk.",
      explanation:
        "The scanner read the 64-byte ELF header: the bytes 7f 45 4c 46, a valid class and byte order, and the file type field set to 4, which is ET_CORE. An ordinary ELF executable or library at the same path has type 2 or 3 and does not fire. The scanner did not download the dump. High because the file is memory, which holds whatever secrets the process used.",
      fixSteps: [
        "Delete the file and set core dumps to go elsewhere: /proc/sys/kernel/core_pattern can point to a directory outside the web root or to systemd-coredump.",
        "Turn core dumps off for the service if you do not need them (LimitCORE=0 in the unit).",
        "Treat secrets held by that process as exposed and rotate them.",
        "Investigate why the process crashed in the web root's working directory.",
      ],
      codeExamples: [
        {
          label: "systemd unit",
          language: "ini",
          code: "[Service]\nLimitCORE=0",
        },
        {
          label: "Send core files out of the web root",
          language: "bash",
          code: "sysctl -w kernel.core_pattern=/var/crash/core.%e.%p",
        },
      ],
      references: [
        "https://man7.org/linux/man-pages/man5/core.5.html",
        "https://refspecs.linuxfoundation.org/elf/elf.pdf",
        "https://cwe.mitre.org/data/definitions/538.html",
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Finds an ELF core dump named core or core.dump that anyone can download from the web root, and how to stop crash dumps landing there.",
      evidenceClass: "proof",
      evidenceNote:
        "The file's ELF header says it is a core file, which is a process's memory.",
      tier: "exploitable",
      paths: ["/core", "/core.dump"],
      method: "GET",
      range: { start: 0, end: 63 },
      scanTier: "deep",
      verify(r) {
        if (!served(r) || !startsWith(r.bytes, [0x7f, 0x45, 0x4c, 0x46]))
          return null;
        const [cls, data] = [r.bytes[4], r.bytes[5]];
        if ((cls !== 1 && cls !== 2) || (data !== 1 && data !== 2)) return null;
        const type =
          data === 1
            ? (r.bytes[16] ?? 0) | ((r.bytes[17] ?? 0) << 8)
            : ((r.bytes[16] ?? 0) << 8) | (r.bytes[17] ?? 0);
        if (type !== 4) return null;
        return {
          evidence: `${pathOf(r)} answered ${r.status} with an ELF core file (${cls === 2 ? "64" : "32"}-bit, file type ET_CORE). It was not downloaded in full.`,
        };
      },
    },
    {
      id: "permissive-clientaccesspolicy",
      title: "Wildcard clientaccesspolicy.xml",
      category: "configuration",
      severity: "low",
      description:
        'The site serves a clientaccesspolicy.xml that allows any domain (uri="*") to request the path / and everything under it.',
      riskImpact:
        "Silverlight, which read this file, treats the policy as permission for a page on any other site to make authenticated requests to this origin and read the answers. Silverlight is unsupported, so the practical risk today is small, but the file states a trust that no longer has a purpose and it is still read by some legacy clients.",
      explanation:
        "The scanner read the policy as served and looked for an allow-from block whose domain is a wildcard and whose grant covers the resource path / with include-subpaths set to true. A policy that names one domain, or grants only a subpath, does not fire. The file is XML and an HTML answer is ignored. Severity is low because Silverlight reached end of support in October 2021: the finding is about a leftover, not a live exploit.",
      fixSteps: [
        "Delete the file if nothing legacy uses it. Silverlight no longer receives updates.",
        "If a client still needs it, name the exact domains instead of the wildcard and grant only the subpaths it needs.",
        "Use CORS headers for cross-origin access from browsers; they replace this file.",
      ],
      codeExamples: [
        {
          label: "A narrower policy",
          language: "xml",
          code: '<access-policy>\n  <cross-domain-access>\n    <policy>\n      <allow-from>\n        <domain uri="https://partner.example" />\n      </allow-from>\n      <grant-to>\n        <resource path="/public/" include-subpaths="true" />\n      </grant-to>\n    </policy>\n  </cross-domain-access>\n</access-policy>',
        },
      ],
      references: [
        "https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/02-Configuration_and_Deployment_Management_Testing/08-Test_RIA_Cross_Domain_Policy",
        "https://cwe.mitre.org/data/definitions/942.html",
      ],
      cwe: "CWE-942",
      owasp: "A05:2021",
      seoDescription:
        "Finds a clientaccesspolicy.xml that allows any domain to read the whole site, a Silverlight leftover, and how to narrow or delete it.",
      evidenceClass: "observed",
      evidenceNote:
        "Read from the policy file the site serves: a wildcard domain with a grant on the root path.",
      tier: "hardening",
      paths: ["/clientaccesspolicy.xml"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!served(r) || looksLikeHtml(r)) return null;
        const wildcard =
          /<domain\b[^>]{0,200}\buri\s*=\s*["'](?:\*|https?:\/\/\*)["']/i;
        const open = r.body
          .split(/<policy\b/i)
          .slice(1)
          .some((policy) => {
            if (!wildcard.test(policy)) return false;
            const resources = policy.match(/<resource\b[^>]{0,300}>/gi) ?? [];
            return resources.some(
              (tag) =>
                /\bpath\s*=\s*["']\/["']/i.test(tag) &&
                /\binclude-subpaths\s*=\s*["']true["']/i.test(tag),
            );
          });
        if (!open) return null;
        return {
          evidence: `${pathOf(r)} answered ${r.status} with an allow-from rule for every domain (uri="*") that grants the path / with include-subpaths="true".`,
        };
      },
    },
  ],
  referenced: [],
};
