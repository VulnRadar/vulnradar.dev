import type { CodeExample } from "../check-types";
import type { CheckPack, PathProbeCheck, ProbeResponse } from "./types";

/**
 * Check pack: exposed version control, credential and project files.
 *
 * Every check here asks for one file by its well-known path and reads the
 * answer for the file's own structure: a magic number, a section header, a
 * key the format is defined around. The status code is never the evidence, and
 * an answer that looks like the site's own "not found" is dropped by the
 * runner before a check sees it (lib/scanner/probe-runner.ts).
 *
 * Secrets are never repeated in a finding: a credential is shown as its key
 * name plus the first and last four characters when it is long enough for
 * that to reveal little, and as its length otherwise. Private key bytes are
 * never shown at all.
 *
 * Paths the older exposed-file table already covers stay there (/.git/config,
 * /.git/HEAD, /.env*, /.DS_Store, /.htpasswd, /.npmrc, /docker-compose.yml,
 * /terraform.tfstate, /package-lock.json, /web.config). This pack adds only
 * files that table does not ask for.
 */

/** The longest stretch of an answer a check reads: the runner's own cap. */
const READ_CHARS = 32_768;
const MAX_LINES = 1_500;
const MAX_LINE_CHARS = 400;

const OWASP_BACKUPS =
  "https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/02-Configuration_and_Deployment_Management_Testing/04-Review_Old_Backup_and_Unreferenced_Files_for_Sensitive_Information";

const DENY_DOTFILES: CodeExample[] = [
  {
    label: "nginx: refuse every dot directory",
    language: "nginx",
    code: "location ~ /[.] {\n  deny all;\n  return 404;\n}",
  },
  {
    label: "Apache: refuse every dot directory",
    language: "apache",
    code: 'RedirectMatch 404 "/[.](git|svn|hg|bzr|idea|vscode|aws|ssh|docker|kube)(/|$)"',
  },
];

/** Where the file is read from: a deploy that copies the whole working directory. */
const DEPLOY_STEP =
  "Deploy from a build output or an export (git archive, rsync with --exclude) rather than copying the working directory into the web root.";

// ── reading an answer ──────────────────────────────────────────────────────

function bodyOf(r: ProbeResponse): string {
  const text = r.body.slice(0, READ_CHARS);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** A page, not a file: what a custom error page or a docs page about the file looks like. */
function isHtmlDocument(body: string): boolean {
  return /^\s*<(?:!doctype[ \t]+html|html[\s>]|head[\s>]|body[\s>]|\?xml[^>]*\?>\s*<html)/i.test(
    body.slice(0, 512),
  );
}

/** The body of a 200 or 206 that is not an HTML page, or null. */
function fileBody(r: ProbeResponse): string | null {
  if (r.status !== 200 && r.status !== 206) return null;
  const body = bodyOf(r);
  if (body.trim() === "" || isHtmlDocument(body)) return null;
  return body;
}

function linesOf(body: string): string[] {
  return body
    .split(/\r\n|\n|\r/)
    .slice(0, MAX_LINES)
    .map((l) => (l.length > MAX_LINE_CHARS ? l.slice(0, MAX_LINE_CHARS) : l));
}

function pathOf(r: ProbeResponse): string {
  try {
    return new URL(r.url).pathname;
  } catch {
    return r.url;
  }
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A secret as evidence: four characters each end when that hides most of it. */
function mask(value: string): string {
  return value.length >= 16
    ? `${value.slice(0, 4)}...${value.slice(-4)} (${plural(value.length, "character")})`
    : `${plural(value.length, "character")}, not shown`;
}

/** A value a template, an example or an empty setting holds in a secret's place. */
const PLACEHOLDER =
  /^(?:\*+|x{3,}|\.{3,}|<[^>]*>|\$\{[^}]*\}|\$[A-Za-z_]\w*|%\([^)]*\)s|\{\{[^}]*\}\}|\{[^}]*\}|#\{[^}]*\}#?|__[A-Za-z0-9_]+__|(?:your|my)[-_ ]?[a-z_ -]{0,30}|change[-_ ]?me|change[-_ ]?it|replace[-_ ]?me|password|secret|example|null|none|todo|dummy|test|[a-z_]*_here)$/i;

function isPlaceholder(value: string): boolean {
  return value.trim() === "" || PLACEHOLDER.test(value.trim());
}

function unquote(value: string): string {
  const v = value.trim();
  return v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.endsWith(v[0]!)
    ? v.slice(1, -1)
    : v;
}

/** The hostname of a URL-ish value, with any user:password@ left out. */
function hostOf(value: string): string | null {
  const m =
    /^(?:[a-z][a-z0-9+.-]{0,20}:\/\/)?(?:[^/@\s]{0,200}@)?([^/:@\s]{1,253})/i.exec(
      value.trim(),
    );
  return m?.[1] ?? null;
}

function parseJson(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** A big-endian 32-bit integer. */
function u32(bytes: Uint8Array, at: number): number {
  return (
    ((bytes[at]! << 24) |
      (bytes[at + 1]! << 16) |
      (bytes[at + 2]! << 8) |
      bytes[at + 3]!) >>>
    0
  );
}

// ── version control metadata ───────────────────────────────────────────────

const svnEntries: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  const lines = linesOf(body);
  const format = /^[0-9]{1,2}$/.exec(lines[0] ?? "")?.[0];
  if (format === undefined) return null;
  // Subversion 1.6 and older: format number, blank line, then "dir" and the
  // repository URL, one entry per file after that.
  if (lines[1] === "" && lines[2] === "dir") {
    const url = lines.slice(3, 8).find((l) => /^[a-z]+:\/\/\S+$/i.test(l));
    const where = url ? `, repository ${url.replace(/\/\/[^/@]*@/, "//")}` : "";
    const files = lines.filter((l) => l === "file").length;
    return {
      evidence: `${pathOf(r)} is a Subversion entries file (format ${format}) listing ${plural(files, "file")}${where}. Each listed file also has a pristine copy under .svn/text-base.`,
    };
  }
  // 1.7 and newer keep a single number here and the real data in wc.db.
  if (body.trim() === "12" && lines.filter((l) => l !== "").length === 1) {
    return {
      evidence: `${pathOf(r)} is a Subversion working copy marker (format 12), so the .svn directory is served and its wc.db is the next file to ask for.`,
      severity: "medium",
    };
  }
  return null;
};

const svnWcDb: PathProbeCheck["verify"] = (r) => {
  if (r.status !== 200 && r.status !== 206) return null;
  const magic = "SQLite format 3\u0000";
  for (let i = 0; i < magic.length; i++) {
    if (r.bytes[i] !== magic.charCodeAt(i)) return null;
  }
  return {
    evidence: `${pathOf(r)} starts with the SQLite 3 header. Subversion 1.7 and newer keep every file name and repository URL of the working copy in this database.`,
  };
};

const REQUIRES_KNOWN = new Set([
  "revlogv1",
  "store",
  "fncache",
  "dotencode",
  "generaldelta",
  "sparserevlog",
  "share-safe",
  "persistent-nodemap",
  "dirstate-v2",
  "revlog-compression-zstd",
  "plain-encode",
]);

const hgRequires: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body || body.length > 2048) return null;
  const lines = linesOf(body).filter((l) => l.trim() !== "");
  if (lines.length < 2 || lines.length > 40) return null;
  if (!lines.every((l) => /^[a-z][a-z0-9_.-]{1,60}$/.test(l))) return null;
  const known = lines.filter((l) => REQUIRES_KNOWN.has(l));
  if (known.length < 2) return null;
  return {
    evidence: `${pathOf(r)} lists Mercurial repository requirements (${known.slice(0, 5).join(", ")}). The store it describes holds the repository's full history.`,
  };
};

const bzrBranchFormat: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body || body.length > 512) return null;
  const first = linesOf(body)[0] ?? "";
  if (
    !/^(?:Bazaar-NG meta directory, format [0-9]{1,3}|Bazaar Branch Format [0-9]{1,3}|Bazaar-NG branch, format [0-9.]{1,10})/.test(
      first,
    )
  )
    return null;
  return {
    evidence: `${pathOf(r)} reads "${first.slice(0, 80)}", the marker of a Bazaar branch directory.`,
  };
};

const cvsRoot: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body || body.length > 300) return null;
  const lines = linesOf(body).filter((l) => l.trim() !== "");
  if (lines.length !== 1) return null;
  const root = lines[0]!.trim();
  const networked =
    /^:(?:pserver|ext|gserver|kserver|server|sspi|fork|local):[^\s]{3,200}$/.test(
      root,
    );
  // A bare absolute path is only a CVS root when it says so.
  const local = /^\/[A-Za-z0-9_./-]{1,150}$/.test(root) && /cvs/i.test(root);
  if (!networked && !local) return null;
  const shown = root.replace(/^(:[a-z]+:[^:@\s]*):[^@\s]*@/, "$1:[removed]@");
  return {
    evidence: `${pathOf(r)} names the CVS repository ${shown}. The CVS directory it sits in lists every file of the checkout.`,
  };
};

const gitIndex: PathProbeCheck["verify"] = (r) => {
  if (r.status !== 200 && r.status !== 206) return null;
  const b = r.bytes;
  if (b.length < 12) return null;
  if (b[0] !== 0x44 || b[1] !== 0x49 || b[2] !== 0x52 || b[3] !== 0x43)
    return null;
  const version = u32(b, 4);
  const entries = u32(b, 8);
  if (version < 2 || version > 4 || entries > 10_000_000) return null;
  return {
    evidence: `${pathOf(r)} is a Git index (format version ${version}) listing ${plural(entries, "tracked file")}. The index names every path of the repository, and each name leads to its object under .git/objects.`,
  };
};

// ── pipelines, credentials and cloud configuration ─────────────────────────

const CI_TOP_KEYS =
  /^(stages|image|variables|include|before_script|after_script|cache|services|language|script|install|jobs|workflows|pipelines|pool|trigger|steps|deploy|env|matrix|version|default|rules|artifacts|definitions):/;

const ciPipeline: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  const lines = linesOf(body);
  const has = (re: RegExp) => lines.some((l) => re.test(l));
  const name = pathOf(r).split("/").pop() ?? "";
  let kind: string | null = null;
  if (name === ".gitlab-ci.yml")
    kind =
      has(/^[ \t]*script:/) &&
      (has(/^(?:stages|image|variables|include):/) ||
        has(/^[ \t]+stage:[ \t]*[A-Za-z]/))
        ? "GitLab CI"
        : null;
  else if (name === ".travis.yml")
    kind =
      has(/^language:[ \t]*[A-Za-z]/) &&
      has(/^(?:script|install|before_install|jobs|matrix|deploy|env):/)
        ? "Travis CI"
        : null;
  else if (name === "config.yml")
    kind =
      has(/^version:[ \t]*2/) &&
      has(/^jobs:/) &&
      has(/^[ \t]+(?:steps|docker|machine):/)
        ? "CircleCI"
        : null;
  else if (name === "bitbucket-pipelines.yml")
    kind =
      has(/^pipelines:/) && has(/^[ \t]+(?:- step:|script:)/)
        ? "Bitbucket Pipelines"
        : null;
  else if (name === "azure-pipelines.yml")
    kind =
      has(/^(?:trigger|pool|stages|jobs|steps):/) &&
      has(/^[ \t]*- (?:script|task|bash|powershell|checkout):/)
        ? "Azure Pipelines"
        : null;
  if (!kind) return null;
  const keys = [
    ...new Set(
      lines.flatMap((l) => {
        const m = CI_TOP_KEYS.exec(l);
        return m ? [m[1]!] : [];
      }),
    ),
  ].slice(0, 8);
  return {
    evidence: `${pathOf(r)} is a ${kind} pipeline definition with the sections ${keys.join(", ") || "of a pipeline"}. Its build images, deploy steps and variable names are readable.`,
  };
};

const pypirc: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  const lines = linesOf(body).map((l) => l.trim());
  if (
    !lines.some(
      (l) => l === "[distutils]" || /^index-servers[ \t]*[:=]/.test(l),
    )
  )
    return null;
  let user = "";
  let password = "";
  for (const l of lines) {
    const u = /^username[ \t]*[:=][ \t]*(\S.{0,100})$/i.exec(l);
    if (u && !user) user = u[1]!.trim();
    const p = /^password[ \t]*[:=][ \t]*(\S.{0,300})$/i.exec(l);
    if (p && !password && !isPlaceholder(unquote(p[1]!)))
      password = unquote(p[1]!);
  }
  if (!password) return null;
  const token = password.startsWith("pypi-");
  return {
    evidence: `${pathOf(r)} is a .pypirc with a ${token ? "PyPI API token" : "password"} for ${user ? `user ${user}` : "an index"}: ${mask(password)}.`,
    ...(token ? { severity: "critical" as const } : {}),
  };
};

const dockerConfig: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  const config = parseJson(body);
  const auths = record(config?.auths);
  if (!auths) return null;
  const registries: string[] = [];
  let sample = "";
  for (const [registry, entry] of Object.entries(auths)) {
    const e = record(entry);
    const secret =
      typeof e?.auth === "string" && e.auth.length >= 8
        ? e.auth
        : typeof e?.identitytoken === "string"
          ? e.identitytoken
          : "";
    if (secret && !isPlaceholder(secret)) {
      registries.push(registry.slice(0, 80));
      sample ||= secret;
    }
  }
  if (registries.length === 0) return null;
  return {
    evidence: `${pathOf(r)} is a Docker client config holding stored credentials for ${plural(registries.length, "registry", "registries")} (${registries.slice(0, 3).join(", ")}). The first is ${mask(sample)}.`,
  };
};

const awsCredentials: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  const lines = linesOf(body).map((l) => l.trim());
  if (!lines.some((l) => /^\[[A-Za-z0-9_. :-]{1,60}\]$/.test(l))) return null;
  let keyId = "";
  let secret = false;
  for (const l of lines) {
    const k = /^aws_access_key_id[ \t]*=[ \t]*([A-Z0-9]{16,24})$/.exec(l);
    if (k && !keyId && /^(?:AKIA|ASIA|AIDA|AROA)/.test(k[1]!)) keyId = k[1]!;
    const s = /^aws_secret_access_key[ \t]*=[ \t]*([A-Za-z0-9/+=]{40})$/.exec(
      l,
    );
    // AWS's documentation uses one example pair; it belongs to no account.
    if (s && !s[1]!.endsWith("EXAMPLEKEY")) secret = true;
  }
  if (!keyId || keyId.endsWith("EXAMPLE") || !secret) return null;
  return {
    evidence: `${pathOf(r)} is an AWS shared credentials file with access key id ${mask(keyId)} and its secret access key in the clear.`,
  };
};

const sshPrivateKey: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  const lines = linesOf(body).filter((l) => l.trim() !== "");
  const begin =
    /^-----BEGIN ((?:RSA |DSA |EC |OPENSSH |ENCRYPTED )?)PRIVATE KEY-----$/.exec(
      lines[0]?.trim() ?? "",
    );
  if (!begin) return null;
  const end = lines.findIndex((l) =>
    /^-----END (?:RSA |DSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----$/.test(
      l.trim(),
    ),
  );
  if (end < 2) return null;
  const payload = lines
    .slice(1, end)
    .filter((l) => !/^[A-Za-z-]+:/.test(l.trim()))
    .join("")
    .trim();
  if (!/^[A-Za-z0-9+/=]{60,}$/.test(payload)) return null;
  const type = begin[1]!.trim() || "PKCS#8";
  const encrypted =
    begin[1] === "ENCRYPTED " ||
    lines.slice(1, 4).some((l) => /^Proc-Type:[ \t]*4,ENCRYPTED/.test(l)) ||
    (begin[1] === "OPENSSH " && opensshIsEncrypted(payload));
  return {
    evidence: `${pathOf(r)} is a ${encrypted ? "passphrase-protected" : "plain"} ${type} private key of ${plural(end - 1, "line")}. The key material is not shown.`,
    severity: encrypted ? "high" : "critical",
  };
};

/** An OpenSSH key names its cipher first: "none" means no passphrase. */
function opensshIsEncrypted(payload: string): boolean {
  try {
    const head = atob(payload.slice(0, 96));
    if (!head.startsWith("openssh-key-v1\u0000")) return false;
    const at = 15;
    const len =
      (head.charCodeAt(at) << 24) |
      (head.charCodeAt(at + 1) << 16) |
      (head.charCodeAt(at + 2) << 8) |
      head.charCodeAt(at + 3);
    return head.slice(at + 4, at + 4 + len) !== "none";
  } catch {
    return false;
  }
}

const kubeConfig: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  const lines = linesOf(body);
  const has = (re: RegExp) => lines.some((l) => re.test(l));
  if (
    !has(/^clusters:/) ||
    !has(/^users:/) ||
    !(has(/^kind:[ \t]*Config\b/) || has(/^apiVersion:[ \t]*v1\b/))
  )
    return null;
  const servers = [
    ...new Set(
      lines.flatMap((l) => {
        const m = /^[ \t]+server:[ \t]*(\S{1,200})$/.exec(l);
        const host = m ? hostOf(unquote(m[1]!)) : null;
        return host ? [host] : [];
      }),
    ),
  ].slice(0, 3);
  // client-key and tokenFile name a path on the author's disk, not a secret;
  // `kubectl config view` prints DATA+OMITTED and REDACTED in their place.
  const secret = has(
    /^[ \t]+(?:client-key-data|token|password):[ \t]*(?!(?:DATA\+OMITTED|REDACTED|\*+|""|'')[ \t]*$)\S/,
  );
  const exec = has(/^[ \t]+(?:exec|auth-provider):/);
  const kinds = [
    ...new Set(
      lines.flatMap((l) => {
        const m =
          /^[ \t]+(client-key-data|client-key|token|password|client-certificate-data|exec|auth-provider):/.exec(
            l,
          );
        return m ? [m[1]!] : [];
      }),
    ),
  ];
  return {
    evidence: `${pathOf(r)} is a kubeconfig for ${servers.join(", ") || "a cluster"} with credential entries ${kinds.join(", ") || "none"}.`,
    severity: secret ? "critical" : exec ? "medium" : "high",
  };
};

// ── application configuration with a secret in it ─────────────────────────

const WP_DEFINE =
  /define\([ \t]*['"]([A-Z_]{3,30})['"][ \t]*,[ \t]*(['"])([^'"\r\n]{0,200})\2/;

function wpValues(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of linesOf(body)) {
    const m = WP_DEFINE.exec(line);
    if (m && !out.has(m[1]!)) out.set(m[1]!, m[3]!);
  }
  return out;
}

const wpConfig: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body || !body.includes("<?php")) return null;
  const values = wpValues(body);
  const password = values.get("DB_PASSWORD");
  if (password === undefined || !values.has("DB_NAME")) return null;
  // wp-config-sample.php: the file WordPress ships, with its own placeholders.
  if (isPlaceholder(password) && isPlaceholder(values.get("DB_NAME") ?? ""))
    return null;
  const host = values.get("DB_HOST") ?? "localhost";
  const remote = !/^(?:localhost|127\.0\.0\.1|::1)(?::[0-9]{1,5})?$/.test(host);
  return {
    evidence: `${pathOf(r)} is WordPress configuration served as text: DB_NAME ${values.get("DB_NAME")}, DB_USER ${values.get("DB_USER") ?? "(not set)"}, DB_HOST ${host}, DB_PASSWORD ${password === "" ? "empty" : mask(password)}.`,
    ...(remote && password !== "" ? { severity: "critical" as const } : {}),
  };
};

const PHP_SECRET: readonly RegExp[] = [
  /^[ \t]*(?:public[ \t]+|var[ \t]+)?\$(db_?pass(?:word)?|password|dbpass|dbpassword)[ \t]*=[ \t]*(['"])([^'"\r\n]{1,200})\2/i,
  /['"](db_?pass(?:word)?|password|pass)['"][ \t]*=>[ \t]*(['"])([^'"\r\n]{1,200})\2/i,
  /define\([ \t]*['"]([A-Z_]{0,30}PASS(?:WORD)?)['"][ \t]*,[ \t]*(['"])([^'"\r\n]{1,200})\2/i,
];

const phpConfigBackup: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body || !body.includes("<?php")) return null;
  for (const line of linesOf(body)) {
    if (/^[ \t]*(?:\/\/|#|\*|\/\*)/.test(line)) continue;
    for (const re of PHP_SECRET) {
      const m = re.exec(line);
      if (m && !isPlaceholder(m[3]!)) {
        return {
          evidence: `${pathOf(r)} is PHP source served as text, with ${m[1]} set to ${mask(m[3]!)}.`,
        };
      }
    }
  }
  return null;
};

const djangoSettings: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  const lines = linesOf(body);
  let key = "";
  let others = 0;
  let debug = false;
  for (const l of lines) {
    const m = /^SECRET_KEY[ \t]*=[ \t]*(['"])([^'"\r\n]{8,200})\1/.exec(l);
    if (m && !key) {
      if (!isPlaceholder(m[2]!)) key = m[2]!;
    } else if (/^[A-Z][A-Z0-9_]{2,40}[ \t]*=/.test(l)) others++;
    if (/^DEBUG[ \t]*=[ \t]*True\b/.test(l)) debug = true;
  }
  const python = lines.some((l) => /^(?:import|from)[ \t]+[a-z_]/.test(l));
  if (!key || (!python && others === 0)) return null;
  return {
    evidence: `${pathOf(r)} is a Python settings module served as text, with SECRET_KEY ${mask(key)}${key.startsWith("django-insecure-") ? " (the prefix Django's startproject writes)" : ""}${debug ? " and DEBUG = True" : ""}.`,
  };
};

const springConfig: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  const lines = linesOf(body);
  let password = "";
  let jdbc = "";
  let inDatasource = -1;
  for (const l of lines) {
    const p = /^spring\.datasource\.password[ \t]*[=:][ \t]*(\S.{0,200})$/.exec(
      l,
    );
    if (p && !password && !isPlaceholder(p[1]!)) password = p[1]!.trim();
    const u =
      /^spring\.datasource\.url[ \t]*[=:][ \t]*(jdbc:[a-z0-9]{1,20}):/i.exec(l);
    if (u) jdbc ||= u[1]!;
    const indent = /^([ \t]*)\S/.exec(l)?.[1]?.length ?? -1;
    if (/^[ \t]*datasource:[ \t]*(?:#.*)?$/.test(l)) {
      inDatasource = indent;
      continue;
    }
    if (inDatasource >= 0 && indent >= 0 && indent <= inDatasource)
      inDatasource = -1;
    if (inDatasource >= 0) {
      const y = /^[ \t]+password:[ \t]*(\S.{0,200})$/.exec(l);
      const v = y ? unquote(y[1]!.replace(/[ \t]+#.*$/, "")) : "";
      if (v && !password && !isPlaceholder(v)) password = v;
      const yu = /^[ \t]+url:[ \t]*['"]?(jdbc:[a-z0-9]{1,20}):/i.exec(l);
      if (yu) jdbc ||= yu[1]!;
    }
  }
  if (!password) return null;
  return {
    evidence: `${pathOf(r)} is a Spring Boot configuration with a literal datasource password (${mask(password)})${jdbc ? ` for a ${jdbc} database` : ""}.`,
  };
};

const CONNECTION_PASSWORD =
  /(?:^|;)[ \t]*(?:Password|Pwd)[ \t]*=[ \t]*([^;"\\]{1,200})/i;

const appsettings: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  let name = "";
  let password = "";
  const config = parseJson(body);
  if (config) {
    const strings = record(
      Object.entries(config).find(
        ([k]) => k.toLowerCase() === "connectionstrings",
      )?.[1],
    );
    if (!strings) return null;
    for (const [key, value] of Object.entries(strings)) {
      const m =
        typeof value === "string" ? CONNECTION_PASSWORD.exec(value) : null;
      if (m && !isPlaceholder(m[1]!.trim())) {
        name = key.slice(0, 60);
        password = m[1]!.trim();
        break;
      }
    }
  } else {
    // Comments or a body cut at the read limit keep JSON.parse out.
    if (!/"ConnectionStrings"[ \t]*:/i.test(body)) return null;
    const m =
      /"([A-Za-z0-9_.-]{1,60})"[ \t]*:[ \t]*"[^"\r\n]{0,400}?(?:Password|Pwd)[ \t]*=[ \t]*([^;"\\]{1,200})/i.exec(
        body,
      );
    if (m && !isPlaceholder(m[2]!.trim())) {
      name = m[1]!;
      password = m[2]!.trim();
    }
  }
  if (!password) return null;
  return {
    evidence: `${pathOf(r)} is an ASP.NET Core settings file whose ConnectionStrings entry ${name} carries a password (${mask(password)}).`,
  };
};

const sftpConfig: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  let host = "";
  let user = "";
  let password = "";
  for (const raw of linesOf(body)) {
    const l = raw.trim();
    // These files ship with commented examples; only live lines count.
    if (l.startsWith("//") || l.startsWith("/*") || l.startsWith("*")) continue;
    const h = /^"host"[ \t]*:[ \t]*"([^"\\]{1,253})"/.exec(l);
    if (h && !host) host = h[1]!;
    const u = /^"(?:username|user)"[ \t]*:[ \t]*"([^"\\]{1,100})"/.exec(l);
    if (u && !user) user = u[1]!;
    const p = /^"(?:password|pass)"[ \t]*:[ \t]*"([^"\\]{1,200})"/.exec(l);
    if (p && !password && !isPlaceholder(p[1]!)) password = p[1]!;
  }
  if (!host || !password) return null;
  const local = /^(?:localhost|127\.0\.0\.1)$/.test(host);
  return {
    evidence: `${pathOf(r)} is an editor upload configuration for ${host}${user ? ` as ${user}` : ""} with a literal password (${mask(password)}).`,
    ...(local ? { severity: "high" as const } : {}),
  };
};

// ── editor, state and dependency files ─────────────────────────────────────

const ideaProject: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  if (!body.includes('<project version="4">')) return null;
  const components = [
    ...new Set(
      [...body.matchAll(/<component name="([A-Za-z0-9_.]{1,60})"/g)].map(
        (m) => m[1]!,
      ),
    ),
  ];
  if (components.length === 0) return null;
  const jdbc = /<jdbc-url>(jdbc:[a-z0-9]{1,20}):/i.exec(body)?.[1];
  return {
    evidence: `${pathOf(r)} is a JetBrains IDE project file with ${plural(components.length, "component")} (${components.slice(0, 4).join(", ")})${jdbc ? ` and a ${jdbc} data source` : ""}. It carries local paths, recent files and run configurations.`,
  };
};

const terraformVariants: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  const state = parseJson(body);
  const path = pathOf(r);
  const version =
    typeof state?.terraform_version === "string"
      ? state.terraform_version
      : /"terraform_version"[ \t]*:[ \t]*"([0-9][0-9A-Za-z.+-]{0,20})"/.exec(
          body,
        )?.[1];
  if (path.endsWith("/.terraform/terraform.tfstate")) {
    const backend = record(state?.backend);
    const type = backend?.type;
    if (typeof type !== "string" || !record(backend?.config)) return null;
    const keys = Object.keys(record(backend?.config) ?? {});
    const credentials = keys.filter((k) =>
      /^(?:access_key|secret_key|token|password|sas_token|client_secret)$/.test(
        k,
      ),
    );
    return {
      evidence: `${path} is Terraform's backend cache for a ${type} backend with ${plural(keys.length, "setting")} (${keys.slice(0, 5).join(", ")})${credentials.length ? `, including ${credentials.join(", ")}` : ""}.`,
      severity: credentials.length ? "critical" : "medium",
    };
  }
  if (!version && !(state && "lineage" in state && "serial" in state))
    return null;
  const resources = Array.isArray(state?.resources)
    ? state.resources.length
    : null;
  return {
    evidence: `${path} is a Terraform state backup${version ? ` written by Terraform ${version}` : ""}${resources === null ? "" : ` with ${plural(resources, "resource")}`}. State holds attribute values, including secrets, in the clear.`,
  };
};

const composerLock: PathProbeCheck["verify"] = (r) => {
  const body = fileBody(r);
  if (!body) return null;
  if (!/"content-hash"[ \t]*:[ \t]*"[0-9a-f]{32}"/.test(body)) return null;
  if (!/"packages"[ \t]*:[ \t]*\[/.test(body)) return null;
  const named = [
    ...body.matchAll(
      /"name"[ \t]*:[ \t]*"[A-Za-z0-9_.-]{1,60}\/[A-Za-z0-9_.-]{1,60}"/g,
    ),
  ].length;
  return {
    evidence: `${pathOf(r)} is a Composer lockfile naming at least ${plural(named, "package")} with exact versions (read from its first 32 KB).`,
  };
};

// ── the pack ───────────────────────────────────────────────────────────────

export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [
    {
      id: "exposed-svn-entries",
      title: "Subversion Working Copy Metadata Exposed (.svn/entries)",
      shortTitle: "Subversion .svn/entries Exposed",
      category: "information-disclosure",
      severity: "high",
      description:
        "The .svn/entries file of a Subversion working copy is served. It names the repository and, in the older format, lists every file of the directory.",
      riskImpact:
        "Subversion 1.6 and older keep a pristine copy of every file under .svn/text-base, so the entries list is a download list for the application's source code, including files the site never links to. Newer clients keep the same data in .svn/wc.db.",
      explanation:
        "The scanner asked for /.svn/entries and the answer has the structure of a Subversion entries file: a format number and, in the old layout, the dir marker and a repository URL. A site that serves HTML for every path does not produce that, and an answer that matches the site's own not-found page is discarded before this check sees it. Old-format files rate high because the text-base copies they point at hold the source; the bare format-12 marker of newer clients rates medium, because the data is in wc.db, which the .svn/wc.db check asks for. The two checks share a group, so a site serving both shows one finding.",
      fixSteps: [
        "Remove the .svn directories from the web root: find . -name .svn -type d -prune -exec rm -rf {} +",
        DEPLOY_STEP,
        "Refuse dot directories at the web server so a future deploy cannot expose them again.",
        "Treat the source as public: rotate any credential that was ever committed to this repository.",
      ],
      codeExamples: DENY_DOTFILES,
      references: [
        "https://svnbook.red-bean.com/",
        "https://cwe.mitre.org/data/definitions/527.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-527",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served .svn/entries file, which lists a Subversion working copy's files and points at downloadable source.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched /.svn/entries and its contents are a Subversion entries file, which is the exposure itself.",
      tier: "exploitable",
      dedupeGroup: "svn-metadata-exposed",
      paths: ["/.svn/entries"],
      method: "GET",
      scanTier: "deep",
      verify: svnEntries,
    },
    {
      id: "exposed-svn-wc-db",
      title: "Subversion Working Copy Database Exposed (.svn/wc.db)",
      shortTitle: "Subversion .svn/wc.db Exposed",
      category: "information-disclosure",
      severity: "high",
      description:
        "The .svn/wc.db SQLite database of a Subversion 1.7 or newer working copy is served.",
      riskImpact:
        "The database lists every file of the working copy with its checksum and the repository URL. Each checksum names a pristine copy under .svn/pristine, so the list is also the download list for the application's source code.",
      explanation:
        "The scanner asked for the first bytes of /.svn/wc.db and they are the SQLite 3 header. That header is a fixed 16-byte string no HTML page begins with, so a catch-all page or a custom 404 cannot trigger it. It rates high because the file is the index to the source, not the source itself. It shares a group with the .svn/entries check so a site that serves both shows one finding.",
      fixSteps: [
        "Remove the .svn directories from the web root: find . -name .svn -type d -prune -exec rm -rf {} +",
        DEPLOY_STEP,
        "Refuse dot directories at the web server so a future deploy cannot expose them again.",
        "Treat the source as public: rotate any credential that was ever committed to this repository.",
      ],
      codeExamples: DENY_DOTFILES,
      references: [
        "https://svnbook.red-bean.com/",
        "https://cwe.mitre.org/data/definitions/527.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-527",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served .svn/wc.db file, the SQLite database that lists every file in a Subversion 1.7 or newer working copy.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the start of /.svn/wc.db and it begins with the SQLite 3 header, which is the exposure itself.",
      tier: "exploitable",
      dedupeGroup: "svn-metadata-exposed",
      paths: ["/.svn/wc.db"],
      method: "GET",
      range: { start: 0, end: 255 },
      scanTier: "deep",
      verify: svnWcDb,
    },
    {
      id: "exposed-hg-requires",
      title: "Mercurial Repository Exposed (.hg/requires)",
      shortTitle: "Mercurial .hg Directory Exposed",
      category: "information-disclosure",
      severity: "high",
      description:
        "The .hg/requires file of a Mercurial repository is served, which means the .hg directory is reachable from the web.",
      riskImpact:
        "The .hg/store directory holds the repository's complete history in revlog files that Mercurial reads directly. Anyone who can request them can rebuild every version of every file, including the ones deleted long ago and any secret that was once committed.",
      explanation:
        "The scanner asked for /.hg/requires and every line of the answer is a Mercurial repository requirement such as revlogv1, store or dotencode, with at least two of the known ones present. Prose or a docs page does not read that way, and an HTML document is refused outright. It rates high because the same directory serves the history, not only this marker.",
      fixSteps: [
        "Remove the .hg directory from the web root, or move the site to a build output that never contains it.",
        DEPLOY_STEP,
        "Refuse dot directories at the web server.",
        "Rotate any credential that was ever committed: history is not private once the directory has been served.",
      ],
      codeExamples: DENY_DOTFILES,
      references: [
        "https://www.mercurial-scm.org/",
        "https://cwe.mitre.org/data/definitions/527.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-527",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served .hg/requires file, which shows a Mercurial repository and its full history are reachable from the web.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched /.hg/requires and its lines are Mercurial's own repository requirements, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/.hg/requires"],
      method: "GET",
      scanTier: "deep",
      verify: hgRequires,
    },
    {
      id: "exposed-bzr-branch-format",
      title: "Bazaar Branch Exposed (.bzr/branch-format)",
      shortTitle: "Bazaar .bzr Directory Exposed",
      category: "information-disclosure",
      severity: "high",
      description:
        "The .bzr/branch-format file of a Bazaar branch is served, which means the .bzr directory is reachable from the web.",
      riskImpact:
        "A Bazaar branch directory holds the branch's history and its pack files, which Bazaar and Breezy can read over plain HTTP. Anyone can rebuild every revision of the source from them.",
      explanation:
        "The scanner asked for /.bzr/branch-format and the first line is one of Bazaar's own format strings, such as Bazaar-NG meta directory, format 1. A catch-all page or a not-found page does not begin that way, and HTML is refused outright. It rates high because the directory it marks serves the history.",
      fixSteps: [
        "Remove the .bzr directory from the web root.",
        DEPLOY_STEP,
        "Refuse dot directories at the web server.",
        "Rotate any credential that was ever committed to the branch.",
      ],
      codeExamples: DENY_DOTFILES,
      references: [
        "https://docs.bazaar.canonical.com/",
        "https://cwe.mitre.org/data/definitions/527.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-527",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served .bzr/branch-format file, which shows a Bazaar branch and its history are reachable from the web.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched /.bzr/branch-format and its first line is Bazaar's own format string, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/.bzr/branch-format"],
      method: "GET",
      scanTier: "deep",
      verify: bzrBranchFormat,
    },
    {
      id: "exposed-cvs-root",
      title: "CVS Checkout Metadata Exposed (CVS/Root)",
      shortTitle: "CVS/Root Exposed",
      category: "information-disclosure",
      severity: "medium",
      description:
        "The CVS/Root file of a CVS checkout is served. It names the repository the code was checked out from.",
      riskImpact:
        "The file gives away the repository's server, protocol and path, and often the account name used. The CVS/Entries file beside it lists every file of the checkout, so it is the next request an attacker makes.",
      explanation:
        "The scanner asked for /CVS/Root and the answer is a single line in CVS's root syntax, such as :pserver:user@host:/path, or an absolute path that contains cvs. A multi-line answer, HTML or a page that happens to start with a slash does not pass. It rates medium: it maps the code's origin but holds no source or credential itself.",
      fixSteps: [
        "Remove the CVS directories from the web root: find . -name CVS -type d -prune -exec rm -rf {} +",
        "Deploy from an export (cvs export) instead of a checkout.",
        "Refuse the CVS directory at the web server.",
      ],
      codeExamples: [
        {
          label: "nginx: refuse CVS directories",
          language: "nginx",
          code: "location ~ /CVS(/|$) {\n  deny all;\n  return 404;\n}",
        },
      ],
      references: [
        "https://www.gnu.org/software/trans-coord/manual/cvs/cvs.html",
        "https://cwe.mitre.org/data/definitions/527.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-527",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served CVS/Root file, which names the repository a checkout came from and leads to the file list in CVS/Entries.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched /CVS/Root and it holds a CVS repository root, which is the exposure itself.",
      tier: "hardening",
      paths: ["/CVS/Root"],
      method: "GET",
      scanTier: "deep",
      verify: cvsRoot,
    },
    {
      id: "exposed-git-index",
      dedupeGroup: "git-metadata-exposed",
      title: "Git Index File Exposed (.git/index)",
      shortTitle: "Git .git/index Exposed",
      category: "information-disclosure",
      severity: "high",
      description:
        "The .git/index file is served. It lists every path of the repository's current tree, each with the object that holds its content.",
      riskImpact:
        "Each entry in the index carries the hash of a blob under .git/objects, so the list is a recipe for downloading the application's source file by file. Paths alone already show routes, backup files and admin pages the site never links to.",
      explanation:
        "The scanner asked for the first bytes of /.git/index and they are the DIRC signature followed by a format version of 2, 3 or 4 and an entry count, which is how Git writes the file. That is a fact about the bytes, so a catch-all page or a custom 404 cannot trigger it. The existing .git/config and .git/HEAD checks report that the directory is served; this one reports something they cannot, the number of tracked files and the fact that their object names are readable.",
      fixSteps: [
        "Remove the .git directory from the web root, or serve the site from a build output that never contains it.",
        DEPLOY_STEP,
        "Refuse dot directories at the web server.",
        "Assume the history was copied: rotate every credential that was ever committed, not only the ones in the current tree.",
      ],
      codeExamples: DENY_DOTFILES,
      references: [
        "https://git-scm.com/docs/index-format",
        "https://cwe.mitre.org/data/definitions/527.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-527",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served .git/index file, the list of every tracked path and blob hash that lets an attacker download a site's source.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the start of /.git/index and it carries Git's DIRC signature, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/.git/index"],
      method: "GET",
      range: { start: 0, end: 255 },
      scanTier: "quick",
      verify: gitIndex,
    },
    {
      id: "exposed-ci-pipeline-config",
      title: "CI Pipeline Definition Exposed",
      shortTitle: "CI Pipeline File Exposed",
      category: "information-disclosure",
      severity: "low",
      description:
        "A continuous integration pipeline file is served from the web root: .gitlab-ci.yml, .travis.yml, .circleci/config.yml, bitbucket-pipelines.yml or azure-pipelines.yml.",
      riskImpact:
        "A pipeline file names the build images, the deploy targets, the registries and the variables the pipeline reads. That is a map of the supply chain an attacker would aim at, and the file sometimes holds a literal token that was never moved into the CI settings.",
      explanation:
        "The scanner asked for the file and the answer has the sections that platform's pipeline format is defined around: script and stages for GitLab CI, language and script for Travis CI, version 2 and jobs with steps for CircleCI, pipelines and step for Bitbucket, tasks or scripts for Azure. An HTML page that quotes YAML does not pass, because the check refuses HTML and reads the keys at the start of a line. It rates low because the file describes the build and holds no credential by itself; a token inside it would be a separate, higher finding.",
      fixSteps: [
        "Remove the pipeline file from the web root. It belongs to the repository, not to the deployed site.",
        DEPLOY_STEP,
        "Keep tokens and passwords in the CI platform's protected variables, never in the pipeline file.",
        "Refuse dot files at the web server.",
      ],
      codeExamples: DENY_DOTFILES,
      references: [
        "https://docs.gitlab.com/ci/yaml/",
        "https://cwe.mitre.org/data/definitions/538.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served CI pipeline file such as .gitlab-ci.yml, which maps a project's build images, deploy steps and variables.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the file and its sections are a CI platform's own pipeline format, which is the exposure itself.",
      tier: "hardening",
      paths: [
        "/.gitlab-ci.yml",
        "/.travis.yml",
        "/.circleci/config.yml",
        "/bitbucket-pipelines.yml",
        "/azure-pipelines.yml",
      ],
      method: "GET",
      scanTier: "deep",
      verify: ciPipeline,
    },
    {
      id: "exposed-pypirc",
      title: "PyPI Upload Credentials Exposed (.pypirc)",
      shortTitle: ".pypirc Exposed",
      category: "secrets-extended",
      severity: "high",
      description:
        "A .pypirc file with a literal password or API token is served. It is the file twine and pip read to publish packages.",
      riskImpact:
        "A PyPI API token publishes new releases of every project it is scoped to. With it an attacker uploads a poisoned release that every dependent installs on its next update. A plain account password also reaches the account's settings and its other tokens.",
      explanation:
        "The scanner asked for /.pypirc and the answer has the [distutils] section or an index-servers line and a password line whose value is not a placeholder, an environment reference or empty. A docs page quoting the format is HTML and is refused, and a template that says your-password or ${PYPI_TOKEN} is not a value. It rates high; an API token (a value starting with pypi-) rates critical because it is directly usable. Only the first and last four characters of the value appear in the finding.",
      fixSteps: [
        "Remove .pypirc from the web root now.",
        "Revoke the token or change the password in the PyPI account settings, then issue a new token scoped to one project.",
        "Publish from CI with trusted publishing or a protected variable, not from a file in the working directory.",
        "Check the package's release history for uploads you did not make.",
      ],
      codeExamples: [
        {
          label: "Publish with an environment variable instead of a file",
          language: "bash",
          code: 'TWINE_USERNAME=__token__ TWINE_PASSWORD="$PYPI_TOKEN" twine upload dist/*',
        },
        ...DENY_DOTFILES,
      ],
      references: [
        "https://packaging.python.org/en/latest/specifications/pypirc/",
        "https://pypi.org/help/#apitoken",
        "https://cwe.mitre.org/data/definitions/538.html",
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served .pypirc file holding a PyPI password or API token that can publish packages in the owner's name.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched /.pypirc and it holds a live-shaped credential, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/.pypirc"],
      method: "GET",
      scanTier: "deep",
      verify: pypirc,
    },
    {
      id: "exposed-docker-config-json",
      title: "Docker Registry Credentials Exposed (.docker/config.json)",
      shortTitle: "Docker config.json Exposed",
      category: "secrets-extended",
      severity: "high",
      description:
        "A Docker client config with stored registry credentials is served from /.docker/config.json.",
      riskImpact:
        "The auth value is the registry user name and password, base64 encoded and not encrypted. With it an attacker pulls the account's private images, which often hold source and baked-in secrets, and pushes a replacement image under a tag your deploys trust.",
      explanation:
        "The scanner asked for /.docker/config.json and the answer is JSON with an auths object whose entries carry a non-empty auth or identitytoken value. A config that only names a credsStore or credHelpers has nothing inline and does not fire, and an HTML page quoting the format is refused. Only the registry names and the first and last four characters of one value appear in the finding.",
      fixSteps: [
        "Remove the .docker directory from the web root now.",
        "Revoke the registry credentials: change the password or delete the access token, and create a new one.",
        "Use a credential helper (credsStore) on build machines so config.json never holds the secret.",
        "Review the registry's audit log for pulls and pushes you did not make.",
      ],
      codeExamples: [
        {
          label: "config.json that stores nothing inline",
          language: "json",
          code: '{\n  "credsStore": "pass"\n}',
        },
        ...DENY_DOTFILES,
      ],
      references: [
        "https://docs.docker.com/reference/cli/docker/login/",
        "https://cwe.mitre.org/data/definitions/538.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served .docker/config.json that stores registry credentials inline, which allows image pulls and pushes.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched /.docker/config.json and it holds stored registry credentials, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/.docker/config.json"],
      method: "GET",
      scanTier: "deep",
      verify: dockerConfig,
    },
    {
      id: "exposed-aws-credentials-file",
      title: "AWS Credentials File Exposed (.aws/credentials)",
      shortTitle: "AWS .aws/credentials Exposed",
      category: "secrets-extended",
      severity: "critical",
      description:
        "An AWS shared credentials file with an access key id and its secret access key is served from /.aws/credentials.",
      riskImpact:
        "The pair is a working login for the AWS API with whatever permissions the key's user has. Automated scanners look for exactly this file, and a key with broad permissions is used within minutes to start compute, read buckets and databases or create further users.",
      explanation:
        "The scanner asked for /.aws/credentials and the answer has a profile header, an access key id in AWS's own AKIA, ASIA, AIDA or AROA format and a 40-character secret access key. The key pair AWS prints in its documentation is recognised and ignored, and an HTML page is refused. The finding shows the key id's first and last four characters and never the secret. It rates critical because the file is the credential, not a pointer to one.",
      fixSteps: [
        "Remove the .aws directory from the web root now.",
        "Deactivate and delete the access key in IAM, then create a new one if it is still needed.",
        "Read CloudTrail for the key id since the file was first deployed: look for calls from addresses you do not recognise.",
        "Give workloads an IAM role instead of a key file, so there is nothing to leave behind.",
      ],
      codeExamples: [
        {
          label: "Deactivate the key",
          language: "bash",
          code: "aws iam update-access-key --user-name USER --access-key-id AKIA... --status Inactive",
        },
        ...DENY_DOTFILES,
      ],
      references: [
        "https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-files.html",
        "https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html#rotate-credentials",
        "https://cwe.mitre.org/data/definitions/538.html",
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served .aws/credentials file holding an AWS access key id and secret key, a working login to the AWS API.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched /.aws/credentials and it holds an AWS key pair in the provider's own format, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/.aws/credentials"],
      method: "GET",
      scanTier: "quick",
      verify: awsCredentials,
    },
    {
      id: "exposed-ssh-private-key",
      title: "SSH Private Key File Exposed",
      shortTitle: "SSH Private Key Exposed",
      category: "secrets-extended",
      severity: "critical",
      description:
        "A private key file is served from the web root: /.ssh/id_rsa, /.ssh/id_ed25519, /.ssh/id_ecdsa or /id_rsa.",
      riskImpact:
        "A private key without a passphrase is a login for every server that lists its public half in authorized_keys, often the production host the site runs on, and for any Git host the key is registered with. A passphrase-protected key can be attacked offline with no rate limit.",
      explanation:
        "The scanner asked for the file and the answer begins with a PEM or OpenSSH private key line, ends with the matching END line and has a base64 body of real length between them. A docs page or a README that quotes a key block does not start with the BEGIN line and, if it is HTML, is refused. The finding says the key type and whether it is passphrase-protected, read from the Proc-Type header, the ENCRYPTED PRIVATE KEY label or an OpenSSH key's cipher name, and never shows the key. It rates critical for a key with no passphrase and high for one with.",
      fixSteps: [
        "Remove the key file from the web root now.",
        "Treat the key as stolen: remove its public half from every authorized_keys file and from every Git host and deploy-key list, then generate a new pair.",
        "Check the auth logs of the hosts that trusted it for logins you do not recognise.",
        "Never keep a private key inside the document root, a repository or a container image.",
      ],
      codeExamples: [
        {
          label: "Replace the key and protect it with a passphrase",
          language: "bash",
          code: "ssh-keygen -t ed25519 -a 100 -f ~/.ssh/id_ed25519",
        },
        ...DENY_DOTFILES,
      ],
      references: [
        "https://man.openbsd.org/ssh-keygen",
        "https://cwe.mitre.org/data/definitions/538.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-538",
      owasp: "A02:2021",
      seoDescription:
        "Detects a served SSH private key such as .ssh/id_rsa, which logs an attacker in to every host that trusts the key.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the file and it is a private key block, which is the exposure itself. The key is not shown.",
      tier: "exploitable",
      paths: ["/.ssh/id_rsa", "/.ssh/id_ed25519"],
      method: "GET",
      scanTier: "quick",
      verify: sshPrivateKey,
    },
    {
      id: "exposed-kube-config",
      title: "Kubernetes Config File Exposed (kubeconfig)",
      shortTitle: "Kubeconfig Exposed",
      category: "secrets-extended",
      severity: "critical",
      description:
        "A kubeconfig file is served from /.kube/config, /kube/config or /kubeconfig. It names a cluster's API server and how to log in to it.",
      riskImpact:
        "With a client key, a token or a password in the file, anyone can call the cluster's API as the user it names: list secrets, run pods, read every namespace the role allows. Cluster admin kubeconfigs, which are the common kind to copy around, mean the whole cluster.",
      explanation:
        "The scanner asked for the file and the answer is a Kubernetes Config with clusters and users sections. The finding lists the API server host names and which kinds of credential the file carries by key name, never their values. It rates critical when a client key, token or password is present, high when only a certificate is, and medium when login goes through an external exec or auth-provider command, which needs the user's own tooling.",
      fixSteps: [
        "Remove the file from the web root now.",
        "Revoke what it grants: rotate the client certificate or token, and delete the service account or user it names.",
        "Read the API server audit log for requests made as that user.",
        "Give people short-lived credentials from an identity provider (exec or OIDC login) so a copied file expires.",
      ],
      codeExamples: [
        {
          label: "A user entry that holds no secret",
          language: "yaml",
          code: "users:\n- name: dev\n  user:\n    exec:\n      apiVersion: client.authentication.k8s.io/v1\n      command: kubelogin\n      args: [get-token, --server-id, SERVER]",
        },
        ...DENY_DOTFILES,
      ],
      references: [
        "https://kubernetes.io/docs/concepts/configuration/organize-cluster-access-kubeconfig/",
        "https://cwe.mitre.org/data/definitions/538.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served kubeconfig file with cluster addresses and credentials, which can give an attacker control of a cluster.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the file and it is a Kubernetes Config with credentials, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/.kube/config", "/kube/config", "/kubeconfig"],
      method: "GET",
      scanTier: "quick",
      verify: kubeConfig,
    },
    {
      id: "exposed-wp-config-backup",
      title: "WordPress Configuration Served as Text (wp-config backup)",
      shortTitle: "wp-config.php Backup Exposed",
      category: "secrets-extended",
      severity: "high",
      description:
        "WordPress's wp-config.php, or a backup copy of it such as wp-config.php.bak, is served as plain text with its database password.",
      riskImpact:
        "The file holds the database name, user, host and password. When the database host accepts connections from outside, that is a direct login to every post, user and hashed password on the site. When it does not, the password is still reused often enough to be worth trying elsewhere.",
      explanation:
        "The scanner asked for wp-config.php and its usual backup names (.bak, .old, ~, .save, .orig, .txt and wp-config.bak). The server does not run a file with those endings, so it sends the PHP source. The check requires the PHP open tag, DB_NAME and DB_PASSWORD defines, and a value that is not WordPress's own sample text (database_name_here and password_here). It rates high, and critical when DB_HOST is not local and the password is set, because then the credentials are usable from anywhere.",
      fixSteps: [
        "Delete the backup copy from the web root.",
        "Change the database password and update wp-config.php, then regenerate the authentication salts so existing sessions end.",
        "Keep backups outside the document root, and never let an editor leave ~ or .swp copies on the server.",
        "Block these extensions at the web server so a future backup is not served.",
      ],
      codeExamples: [
        {
          label: "nginx: refuse backup and editor files",
          language: "nginx",
          code: "location ~* [.](bak|old|orig|save|swp|txt)$|~$ {\n  deny all;\n  return 404;\n}",
        },
        {
          label: "Apache: refuse backup and editor files",
          language: "apache",
          code: '<FilesMatch "([.](bak|old|orig|save|swp)|~)$">\n  Require all denied\n</FilesMatch>',
        },
      ],
      references: [
        "https://developer.wordpress.org/advanced-administration/wordpress/wp-config/",
        "https://cwe.mitre.org/data/definitions/540.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-540",
      owasp: "A05:2021",
      seoDescription:
        "Detects wp-config.php or a backup such as wp-config.php.bak served as text, exposing the WordPress database password.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the file and it is WordPress configuration with its database password, which is the exposure itself.",
      tier: "exploitable",
      paths: [
        "/wp-config.php.bak",
        "/wp-config.php.old",
        "/wp-config.php~",
        "/wp-config.php.save",
        "/wp-config.php.orig",
        "/wp-config.php.txt",
        "/wp-config.bak",
        "/wp-config.php",
      ],
      method: "GET",
      scanTier: "deep",
      verify: wpConfig,
    },
    {
      id: "exposed-php-config-backup",
      title: "PHP Configuration Backup Served as Text",
      shortTitle: "PHP Config Backup Exposed",
      category: "secrets-extended",
      severity: "high",
      description:
        "A backup copy of a PHP configuration file, such as config.php.bak, is served as plain text with a literal password in it.",
      riskImpact:
        "The source of a PHP file is the database or service password in the clear. An editor's leftover copy (config.php~) or a hand-made backup (config.php.old) is served as a download because the server only runs files that end in .php.",
      explanation:
        "The scanner asked for common backup names of config.php, config.inc.php, configuration.php and Drupal's settings.php. The check requires the PHP open tag and a line that assigns a non-placeholder string to a password variable, array key or constant, skipping commented lines. A file that sets the password from an environment variable has no literal and does not fire. It rates high because the credential is in the file.",
      fixSteps: [
        "Delete the backup copy from the web root.",
        "Change the password that was in it and update the live configuration.",
        "Read credentials from the environment or from a file outside the document root.",
        "Block backup and editor extensions at the web server.",
      ],
      codeExamples: [
        {
          label: "Read the password from the environment",
          language: "php",
          code: "$db_password = getenv('DB_PASSWORD');",
        },
        {
          label: "nginx: refuse backup and editor files",
          language: "nginx",
          code: "location ~* [.](bak|old|orig|save|swp)$|~$ {\n  deny all;\n  return 404;\n}",
        },
      ],
      references: [
        "https://www.php.net/manual/en/function.getenv.php",
        "https://cwe.mitre.org/data/definitions/540.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-540",
      owasp: "A05:2021",
      seoDescription:
        "Detects config.php.bak and similar PHP configuration backups served as text with a literal password inside.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the file and it is PHP source with a literal password, which is the exposure itself.",
      tier: "exploitable",
      paths: [
        "/config.php.bak",
        "/config.php.old",
        "/config.php~",
        "/config.inc.php.bak",
        "/configuration.php.bak",
        "/configuration.php~",
        "/sites/default/settings.php.bak",
      ],
      method: "GET",
      scanTier: "deep",
      verify: phpConfigBackup,
    },
    {
      id: "exposed-django-settings",
      title: "Python Settings Module Served as Text (SECRET_KEY)",
      shortTitle: "settings.py Exposed",
      category: "secrets-extended",
      severity: "high",
      description:
        "A Django or Flask settings module, such as settings.py or local_settings.py, is served as plain text with its SECRET_KEY.",
      riskImpact:
        "Django signs sessions, password-reset links and signed cookies with SECRET_KEY. Anyone who has it can forge those, so a leaked key is an account takeover path, and with the pickle session serializer it is code execution.",
      explanation:
        "The scanner asked for settings.py and common copies of it. The check requires a SECRET_KEY line that assigns a quoted literal of 8 or more characters which is not a placeholder, and either a Python import line or other upper-case settings next to it, so a bare key on its own does not count. The finding names the key's first and last four characters and notes DEBUG = True when it is on. It rates high.",
      fixSteps: [
        "Remove the file from the web root: a settings module belongs beside the code, not under the document root.",
        "Generate a new SECRET_KEY and load it from the environment. Existing sessions and signed links end when it changes.",
        "Set DEBUG = False in production.",
        "Block .py, .bak and editor copies from being served.",
      ],
      codeExamples: [
        {
          label: "Read the key from the environment",
          language: "python",
          code: 'import os\nSECRET_KEY = os.environ["DJANGO_SECRET_KEY"]',
        },
      ],
      references: [
        "https://docs.djangoproject.com/en/stable/ref/settings/#secret-key",
        "https://cwe.mitre.org/data/definitions/540.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-540",
      owasp: "A05:2021",
      seoDescription:
        "Detects settings.py served as text with its SECRET_KEY, which lets an attacker forge Django sessions and signed links.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the file and it is a settings module with its secret key, which is the exposure itself.",
      tier: "exploitable",
      paths: [
        "/settings.py",
        "/local_settings.py",
        "/settings.py.bak",
        "/settings.py~",
        "/config/settings.py",
      ],
      method: "GET",
      scanTier: "deep",
      verify: djangoSettings,
    },
    {
      id: "exposed-spring-application-config",
      title: "Spring Boot Configuration Exposed (application.properties)",
      shortTitle: "Spring application.properties Exposed",
      category: "secrets-extended",
      severity: "high",
      description:
        "A Spring Boot application.properties or application.yml with a literal datasource password is served.",
      riskImpact:
        "The datasource password is the database login. The same file usually also names the database host and user, and often holds mail, JWT and API secrets in the same format.",
      explanation:
        "The scanner asked for application.properties, application.yml and application.yaml at the root, in /config, in the profile copies for prod, and under BOOT-INF/classes and WEB-INF/classes, where an exploded archive puts them. It fires when spring.datasource.password, or a password key under a datasource block in YAML, is set to a literal. A value written as ${DB_PASSWORD} is Spring's own environment reference, so it is a placeholder and does not fire. Only the JDBC subprotocol appears, never the URL, because a URL can carry credentials.",
      fixSteps: [
        "Remove the file from the web root; Spring reads it from the classpath, so nothing needs it to be served.",
        "Change the database password.",
        "Reference secrets by environment variable: spring.datasource.password=${DB_PASSWORD}.",
        "Check how the archive is unpacked: a WAR or JAR exploded into a served directory exposes BOOT-INF and WEB-INF.",
      ],
      codeExamples: [
        {
          label: "application.properties without a literal",
          language: "properties",
          code: "spring.datasource.url=jdbc:postgresql://db:5432/app\nspring.datasource.username=app\nspring.datasource.password=${DB_PASSWORD}",
        },
      ],
      references: [
        "https://docs.spring.io/spring-boot/reference/features/external-config.html",
        "https://cwe.mitre.org/data/definitions/538.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served Spring Boot application.properties or application.yml that holds a literal datasource password.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the file and it is Spring configuration with a literal database password, which is the exposure itself.",
      tier: "exploitable",
      paths: [
        "/application.properties",
        "/application.yml",
        "/application.yaml",
        "/config/application.properties",
        "/application-prod.properties",
        "/application-prod.yml",
        "/BOOT-INF/classes/application.properties",
        "/WEB-INF/classes/application.properties",
      ],
      method: "GET",
      scanTier: "deep",
      verify: springConfig,
    },
    {
      id: "exposed-appsettings-json",
      title: "ASP.NET Core Settings Exposed (appsettings.json)",
      shortTitle: "appsettings.json Exposed",
      category: "secrets-extended",
      severity: "high",
      description:
        "An ASP.NET Core appsettings.json, with a database password in a ConnectionStrings entry, is served.",
      riskImpact:
        "The connection string is a full database login: server, database, user and password. The same file often carries API keys and signing secrets beside it.",
      explanation:
        "The scanner asked for appsettings.json and its Production, Staging and Development variants. It reads the ConnectionStrings object and fires when a value has a Password or Pwd part that is not a placeholder, an empty value or a token such as {password} or #{DbPassword}#. A file where the password lives in user secrets or an environment variable has no literal and does not fire. If the JSON has comments or is cut at the read limit, the check falls back to the same match inside the quoted string.",
      fixSteps: [
        "Remove the file from the web root; the app reads it from its own directory, so only wwwroot should be served.",
        "Change the database password.",
        "Keep secrets out of appsettings.json: use user secrets in development and environment variables or a vault in production.",
        "Check the publish step: appsettings files belong in the app folder, not in wwwroot.",
      ],
      codeExamples: [
        {
          label: "Read the password from configuration at runtime",
          language: "csharp",
          code: 'var cs = builder.Configuration.GetConnectionString("Default")\n  + ";Password=" + builder.Configuration["Db:Password"];',
        },
      ],
      references: [
        "https://learn.microsoft.com/en-us/aspnet/core/security/app-secrets",
        "https://cwe.mitre.org/data/definitions/538.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served appsettings.json whose ConnectionStrings entry holds a database password in the clear.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the file and a connection string in it carries a password, which is the exposure itself.",
      tier: "exploitable",
      paths: [
        "/appsettings.json",
        "/appsettings.Production.json",
        "/appsettings.Staging.json",
        "/appsettings.Development.json",
      ],
      method: "GET",
      scanTier: "deep",
      verify: appsettings,
    },
    {
      id: "exposed-sftp-config",
      title: "Editor SFTP Configuration Exposed (sftp.json)",
      shortTitle: "sftp.json Exposed",
      category: "secrets-extended",
      severity: "critical",
      description:
        "An editor's upload configuration, with a host and a literal password, is served: .vscode/sftp.json, sftp-config.json or .ftpconfig.",
      riskImpact:
        "The file holds the host, the user and the password the editor uploads the site with. That is a login to the server that hosts it, usually with write access to the document root, which means an attacker can replace the site's files.",
      explanation:
        "The scanner asked for the VS Code SFTP extension's sftp.json, Sublime's sftp-config.json and Atom's .ftpconfig. Those files ship with commented examples, so the check skips comment lines and fires only on a live host together with a password that is not a placeholder. A private key path or an agent setting has no literal and does not fire. It rates critical because the pair is a login; a host of localhost rates high, as it is a development machine.",
      fixSteps: [
        "Remove the file from the web root now.",
        "Change the password on the server it names, or better, switch the account to key-based login.",
        "Read the server's login log for sessions you do not recognise and check the site's files for changes.",
        "Use an SSH key or agent in the editor config so the file holds no secret, and add the file to .gitignore and your deploy exclude list.",
      ],
      codeExamples: [
        {
          label: "sftp.json that uses a key and no password",
          language: "json",
          code: '{\n  "host": "example.com",\n  "protocol": "sftp",\n  "username": "deploy",\n  "privateKeyPath": "~/.ssh/id_ed25519"\n}',
        },
        ...DENY_DOTFILES,
      ],
      references: [
        "https://github.com/liximomo/vscode-sftp",
        "https://cwe.mitre.org/data/definitions/538.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served sftp.json or sftp-config.json holding a host and password, a direct login to the web server.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the file and it holds a host and a literal password, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/.vscode/sftp.json", "/sftp-config.json", "/.ftpconfig"],
      method: "GET",
      scanTier: "deep",
      verify: sftpConfig,
    },
    {
      id: "exposed-idea-project-files",
      title: "JetBrains IDE Project Files Exposed (.idea)",
      shortTitle: "JetBrains .idea Files Exposed",
      category: "information-disclosure",
      severity: "low",
      description:
        "A JetBrains IDE project file, .idea/workspace.xml or .idea/dataSources.xml, is served from the web root.",
      riskImpact:
        "The workspace file lists recently opened files, run configurations and local paths, which name the project's structure and sometimes files that are not linked anywhere. The data sources file names database URLs and user names.",
      explanation:
        "The scanner asked for the two files and the answer is an IDE project document: the project version 4 root with named components. A page about IntelliJ does not pass, because it is HTML or lacks that root. It rates low: the files describe the project and the developer's machine and hold no credential themselves, though a data source URL is a lead.",
      fixSteps: [
        "Remove the .idea directory from the web root and add it to .gitignore.",
        DEPLOY_STEP,
        "Refuse dot directories at the web server.",
      ],
      codeExamples: DENY_DOTFILES,
      references: [
        "https://www.jetbrains.com/help/idea/configure-project-settings.html",
        "https://cwe.mitre.org/data/definitions/200.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "Detects served JetBrains .idea project files, which list recent files, local paths and database data sources.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the file and it is a JetBrains project document, which is the exposure itself.",
      tier: "hardening",
      paths: ["/.idea/workspace.xml", "/.idea/dataSources.xml"],
      method: "GET",
      scanTier: "deep",
      verify: ideaProject,
    },
    {
      id: "exposed-terraform-state-variants",
      title: "Terraform State Backup or Backend Cache Exposed",
      shortTitle: "Terraform State Backup Exposed",
      category: "secrets-extended",
      severity: "critical",
      description:
        "A copy of Terraform state is served: terraform.tfstate.backup, or the backend cache at .terraform/terraform.tfstate.",
      riskImpact:
        "State files hold every attribute of every resource as plain text, including database passwords, generated keys and tokens. The backend cache names the remote state's bucket and, when the backend was set up with literal keys, the keys to read it.",
      explanation:
        "The scanner asked for the two paths the existing /terraform.tfstate check does not. A .backup file is the previous state and has the same content, so it fires on the terraform_version or the lineage and serial fields and rates critical. The .terraform cache fires on a backend block with a type and a config. It rates medium, and critical when the config carries access_key, secret_key, token, password, sas_token or client_secret keys. Values are never shown, only key names.",
      fixSteps: [
        "Remove the files from the web root and add *.tfstate*, .terraform/ to .gitignore and your deploy exclude list.",
        "Move state to a remote backend with encryption and access control, and never run terraform in the document root.",
        "Rotate every secret the state held; the resource attributes are the list.",
        "If the backend config held keys, revoke them and move to a role or environment credentials.",
      ],
      codeExamples: [
        {
          label: "Remote state with credentials from the environment",
          language: "hcl",
          code: 'terraform {\n  backend "s3" {\n    bucket = "my-state"\n    key    = "app/terraform.tfstate"\n    region = "eu-west-1"\n  }\n}',
        },
        ...DENY_DOTFILES,
      ],
      references: [
        "https://developer.hashicorp.com/terraform/language/state/sensitive-data",
        "https://cwe.mitre.org/data/definitions/538.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-538",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served terraform.tfstate.backup or .terraform backend cache, which can hold plaintext infrastructure secrets.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched the file and it is Terraform state or backend configuration, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/terraform.tfstate.backup", "/.terraform/terraform.tfstate"],
      method: "GET",
      scanTier: "deep",
      verify: terraformVariants,
    },
    {
      id: "exposed-composer-lock",
      title: "Composer Lockfile Exposed (composer.lock)",
      shortTitle: "composer.lock Exposed",
      category: "supply-chain",
      severity: "low",
      description:
        "The PHP dependency lockfile composer.lock is served from the web root.",
      riskImpact:
        "It lists every PHP package with its exact version, so an attacker can match each one against published advisories without guessing. It also shows which framework and plugins are in use.",
      explanation:
        "The scanner asked for /composer.lock and the answer has a content-hash of 32 hex characters and a packages array, the two things Composer writes at the top of every lockfile. HTML is refused. It rates low, because exact versions only matter when one of them is vulnerable; the supply-chain page check reports the same file when the scanned page itself is composer.lock, and this one finds it from the site's root.",
      fixSteps: [
        "Move composer.lock out of the document root, or serve the site from a public/ directory that holds only the entry point and assets.",
        "Deploy with composer install --no-dev on the server and keep the lockfile in the repository, not in the served folder.",
        "Refuse composer.json and composer.lock at the web server.",
      ],
      codeExamples: [
        {
          label: "nginx: refuse dependency manifests",
          language: "nginx",
          code: "location ~* ^/composer[.](json|lock)$ {\n  deny all;\n  return 404;\n}",
        },
      ],
      references: [
        "https://getcomposer.org/doc/01-basic-usage.md#commit-your-composer-lock-file-to-version-control",
        "https://cwe.mitre.org/data/definitions/200.html",
        OWASP_BACKUPS,
      ],
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "Detects a served composer.lock file, which lists a PHP project's exact dependency versions for matching against advisories.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner fetched /composer.lock and it is a Composer lockfile, which is the exposure itself.",
      tier: "hardening",
      paths: ["/composer.lock"],
      method: "GET",
      scanTier: "deep",
      verify: composerLock,
    },
  ],
  referenced: [],
};
