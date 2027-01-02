/**
 * Vibe-code detectors.
 *
 * Detects patterns characteristic of AI-generated (LLM-assisted) code that
 * has predictable security gaps. None of these are definitive proof of
 * vulnerability — they flag patterns with a high false-positive rate and
 * should be treated as "worth reviewing" rather than "confirmed vulnerable".
 *
 * Confidence levels are intentionally lower (body-pattern ~70%) because
 * these are heuristic-based pattern matches.
 */

import { escapeRegExp } from "@/lib/utils/escape";
import {
  isPlaceholderPassword,
  withDocBlocksStripped,
  withProseStripped,
  extractScriptContents,
  NODE_STACK_FRAME,
  type EvidenceFn as DetectFn,
} from "../_helpers";
import {
  assignmentsOf,
  callsTo,
  expressionsFrom,
  GLOBAL_EVAL,
  isComputed,
  isPage,
  looksBundled,
  PROTO_WRITE,
  readsInPlace,
  readsRequest,
  withoutStrings,
  isServerCode,
  setBefore,
  visitorValues,
} from "./_sinks";
import { isSessionLikeName } from "../cookie-names";
import { isCheckedAddress, opensAnyAddress } from "./code";
import { looksLikeErrorAnswer } from "./_not-found";
import {
  openingTagOf,
  stripTagElements,
  tagElements,
  tagsWith,
} from "./_tag-scan";

/** if (req.query.key === "open-2026") and $_GET["key"] == "open-2026". */
const FIXED_KEY_ON_SERVER =
  /(?:\b(?:req|request)\.(?:query|args|GET|body|form|POST|headers|cookies)(?:\.get\(\s{0,5}|[.[]{1,2})["']?|\$_(?:GET|POST|REQUEST|COOKIE)\[\s{0,5}["'])(?:x-)?(?:(?:admin|api|access|auth|secret)[_-]?)?(?:key|secret|token|password|passwd|pwd|pass|pin|otp|code)\b["']?\s{0,5}[\])]?\s{0,5}={2,3}\s{0,5}(["'])(?=[^"'\s]{0,40}\d)[^"'\s]{6,60}\1/gi;
const lineBefore = (body: string, at: number) =>
  body.slice(body.lastIndexOf("\n", at - 1) + 1, at);

function hasScript(body: string): boolean {
  return /<script[\s\S]*?>/i.test(body);
}

/**
 * Code to read: a page's scripts, or a source file handed out as it is. Not a
 * Markdown guide, whose fenced blocks show code to its reader.
 */
function carriesCode(body: string): boolean {
  return hasScript(body) || (!isPage(body) && !/^```/m.test(body));
}

/** The name of the call whose arguments `at` is in, or "" outside of one. */
function callAround(src: string, at: number): string {
  let depth = 0;
  for (let i = at - 1; i >= Math.max(0, at - 300); i--) {
    if (src[i] === ")") depth++;
    else if (src[i] === "(" && depth-- === 0)
      return /[\w$.]*$/.exec(src.slice(Math.max(0, i - 80), i))![0];
  }
  return "";
}

/** The ways the common clients are told not to check a certificate. */
const TLS_CHECK_OFF: [setting: RegExp, off: RegExp][] = [
  [/(?:\brejectUnauthorized|\bstrict-?ssl)["']?\s*[:=]/gi, /^(?:false|!1|0)$/i],
  [/\bNODE_TLS_REJECT_UNAUTHORIZED["']?\]?\s*=/g, /^["'`]?0["'`]?$/],
  [/\bssl_?verify\w*["']?\s*(?:=>?|:)/gi, /^(?:false|0|["']?none["']?)$/i],
  [/\bCURLOPT_SSL_VERIFY(?:PEER|HOST)\s*(?:,|=>)/gi, /^(?:false|0)$/i],
  [/\bInsecureSkipVerify\s*:/g, /^true$/],
  [/(?:\bcert_reqs|\bverify_mode)\s*=/g, /CERT_NONE|VERIFY_NONE/],
  [/["']verify["']\s*=>/g, /^false$/i],
  [/\bdisable_warnings\s*\(/g, /InsecureRequestWarning/],
];

/** Calls with a verify argument that is not about a certificate. */
const OTHER_VERIFY = /(?:^|\.)(?:decode|save|loads?|open|read|write|create)$/;

/** The whole of what a visitor sent, as one value. */
const WHOLE_BODY = String.raw`(?:await\s+)?(?:\*\*)?(?:(?:ctx|c)\.)?(?:req|request)\.(?:body|query|json(?:\(\))?|POST|form|get_json\(\))(?![\w$]|\s*(?:\??\.|\[|\())`;
/** That value on its own, spread, or given as the fields to store. */
const STORES_WHOLE_BODY = new RegExp(
  String.raw`^${WHOLE_BODY}\s*$|\.\.\.\s*${WHOLE_BODY}|(?:^|[{,\s])["']?(?:data|values|\$set)["']?\s*:\s*${WHOLE_BODY}`,
);
const HAS_WHOLE_BODY = new RegExp(WHOLE_BODY);
const IS_WHOLE_BODY = new RegExp(`^${WHOLE_BODY}\\s*$`);

/** An argument with a variable that holds the whole body written out. */
function withWholeBody(body: string, arg: string, at: number): string {
  return arg.replace(
    /(^|[{,]\s{0,20}|\b(?:data|values|\$set)\s{0,5}:\s{0,20}|\.\.\.\s{0,5})([A-Za-z_$][\w$]*)(?=\s{0,20}(?:[,}]|$))/g,
    (whole, lead: string, name: string) => {
      const value = setBefore(body, name, at).at(-1);
      if (!value || !IS_WHOLE_BODY.test(value)) return whole;
      const before = body.slice(Math.max(0, at - 1000), at);
      if (new RegExp(`\\w\\(\\s{0,5}${escapeRegExp(name)}\\b`).test(before))
        return whole;
      return /[{,]/.test(lead) ? `${lead}${name}: ${value}` : lead + value;
    },
  );
}

/** Methods that write a record. */
const WRITES = String.raw`(?:create|insert(?:One|Many)?|update(?:One|Many)?|upsert|findByIdAndUpdate|findOneAnd(?:Update|Replace)|replaceOne|build|assign|set|save)`;
const WRITES_RECORD = new RegExp(String.raw`\.${WRITES}\s*\($`);
const MAY_WRITE_RECORD = new RegExp(
  String.raw`(?:(?<=\bawait\s{1,5})(?:[\w$]{1,60}\.){1,4}[\w$]{1,60}|(?<![\w$.])(?:[\w$]{1,60}\.){1,4}${WRITES})\s*\(`,
  "g",
);
/** Calls that take a record somewhere without storing it here. */
const PASSES_RECORD_ON =
  /(?:^|\.)(?:post|send|emit|publish|dispatch|log|info|warn|error|debug|track|render|parse|validate|fetch|request|notify)\s*\($|(?:^|\.)(?:api|client|https?|axios)\./i;

const TAKES_UPLOADS =
  /\b(?:multer|busboy|formidable)\s*\(|\bnew\s+(?:Busboy|(?:formidable\.)?IncomingForm|multiparty\.Form)\b|\b(?:req|request)\.files?\b|\$_FILES\b|\b(?:req|request)\.formData\s*\(/i;
const CHECKS_UPLOAD_TYPE =
  /mime_?type|file_?type|fileFilter|\bfile\w{0,20}\.type\b|\ballowed_?\w|\bextname\b|\bpathinfo\b|\bfinfo\b|content_type|filename\.(?:endsWith|split|rsplit)/i;

/** The nouns a missing security control goes by, and not a part of the page. */
const CONTROL =
  String.raw`(?<![\w-])(?:auth[nz]?|authentication|authori[sz]ation|security|csrf|xsrf|xss|(?:in|re)?validation|saniti[sz](?:ation|ing)|(?<!dependency )injection|(?<!(?:notification|focus|camera|clipboard|location|microphone)s? )permissions?|access[ -]control)(?![\w-])` +
  String.raw`(?!\s+(?:descriptor|message|error|text|copy|style|icon|label|title|link|page|tab|modal|dialog|screen|banner|button|badge|animation|docs?|documentation|tests?|types?|function|keyword|context|provider|hook|state|store|headers?)s?\b)`;

/**
 * A note that a security control is missing: something still to validate or to
 * secure, a control still to add, a control as the whole subject, or a hole
 * already named. Libraries write "TODO: move validationLevel" and "add
 * validation descriptor" about the code itself.
 */
const TODO_ABOUT_SECURITY = new RegExp(
  String.raw`(?://|/\*+|^[ \t]*#|^[ \t]*\*)[ \t]*(?:TODO|FIXME)(?:\([^)\n]{0,40}\))?(?::|\s)\s*(?:` +
    [
      String.raw`(?:(?:we|i|you|need|have|to|should|must|please|also|properly|actually)\s+){0,5}(?:validate|saniti[sz]e|escape|authenticate|authori[sz]e|secure|check\s+(?:auth\w*|permissions?|access|roles?))\b(?!\s+(?:that|whether|how|if|the\s+correct)\b)`,
      CONTROL,
      String.raw`[^\n]{0,200}?\b(?:add|adding|implement|enable|enforce|require|needs?|missing|no|without|lacks?|do|perform|put|include|improve|fix|restore)(?:[^\w\n]{1,5}\w{1,40}){0,4}?[^\w\n]{1,5}${CONTROL}`,
      String.raw`[^\n]{0,200}?\b(?:insecure|not\s+(?:yet\s+)?secured?|unauthenticated|security\s+(?:hole|issue|risk|bug|problem|review)|(?:sql|code|command|script)\s+injection|csrf|xsrf|xss)\b`,
    ].join("|") +
    ")",
  "im",
);

/** A role or a permission against a fixed text, either way round. */
const ROLE_BEFORE =
  /(?<![\w$.?])((?:[\w$]{1,40}(?:\(\))?\??\.){0,4}[\w$]{0,40}(?:role|permission|admin))\s{0,5}$/i;
const TEXT_BEFORE = /(["'])([^"'\n]{0,60})\1\s{0,5}$/;

/** Roles of page elements, of who wrote a message, and a browser's answers. */
const OTHER_ROLE =
  /^(?:assistant|system|tool|model|bot|alert|alertdialog|application|banner|button|cell|checkbox|columnheader|combobox|dialog|document|grid|gridcell|group|heading|img|link|list|listbox|listitem|log|main|menu|menubar|menuitem|menuitemcheckbox|menuitemradio|navigation|none|option|presentation|progressbar|radio|radiogroup|region|row|rowgroup|rowheader|scrollbar|search|searchbox|separator|slider|spinbutton|status|switch|tab|table|tablist|tabpanel|textbox|toolbar|tooltip|tree|treegrid|treeitem|granted|denied|default|prompt)$/i;

function isOtherRole(name: string, value: string): boolean {
  return (
    OTHER_ROLE.test(value) ||
    // Who wrote a message is no permission, though it can say "user".
    /(?:^|\.)(?:m|msg|message|turn)\??\.role$/i.test(name)
  );
}

/** Sends the visitor to another address, from a server or from a page. */
const REDIRECTS =
  /(?<![\w$.])(?:(?:res|response|reply|ctx|c|next|NextResponse|Response)\.redirect\s*\(|(?:this\.)?\$?router\.(?:push|replace)\s*\(|redirect\s*\(|(?:(?:window|document|self|top)\.)?location\.href\s*=(?!=)|(?:window|document|self|top)\.location\s*=(?!=))/g;

/** The same in Java, Go, C#, Ruby and Python; Go names the address third. */
const SERVER_REDIRECTS =
  /\.sendRedirect\s*\(|(?<![\w$.])(?:http\.Redirect|(?:Http)?(?:Response)?Redirect|RedirectResponse|redirect|(?:NextResponse|Response|res|response|reply|ctx|c)\.redirect)\s*\(|(?<![\w$.])redirect_to[\s(]{1,3}(?=params\b)/g;

const TIMING_EVIDENCE =
  "Direct string equality on security token. Use crypto.timingSafeEqual() to prevent timing attacks.";
const SECRET_NAME = String.raw`(?:token|secret|password|signature|hmac|api_?key)`;
const FROM_REQUEST = String.raw`(?<![\w$.])(?:c\.|ctx\.)?(?:req|request|provided|input)\.(?:[\w$]{1,40}\.){0,4}[\w$]{1,40}(?:\??\.?\[["'][\w-]{1,40}["']\]|\(["'][\w-]{1,40}["']\))?`;
/** The server's own copy: a setting, or a variable named after a secret. */
const OWN_COPY = String.raw`(?:process\.env\.\w{1,60}|(?:[\w$]{1,40}\.){0,4}[\w$]{0,40}(?:${SECRET_NAME}|_KEY|(?<=(?:stored|expected|valid)\w{0,20})key))(?![\w$.(])`;
/** A cheap look for the words below, before their patterns are tried. */
const SECRET_WORD = /token|key|secret|password|signature|hmac/i;
const SIDE_WORD = /req|provided|input|stored|expected/i;
/** What the request says against what the server knows, either way round. */
const COMPARES_WITH_REQUEST = [
  // A secret the visitor sent, against any variable at all.
  new RegExp(
    String.raw`(?<![\w$.])(?:c\.|ctx\.)?(?:req|request|provided|input)\.(?:[\w$]{1,40}\.){0,4}[\w$]{0,40}(?:${SECRET_NAME}|key)\s*[!=]==\s*(?!undefined|null|true|false|void|typeof)[A-Za-z_$]`,
    "i",
  ),
  new RegExp(String.raw`${FROM_REQUEST}\s*[!=]==?\s*${OWN_COPY}`, "i"),
  new RegExp(
    String.raw`(?<![\w$.])${OWN_COPY}\s*[!=]==?\s*(?:c\.|ctx\.)?(?:req|request|provided|input)\.`,
    "i",
  ),
];
/** A secret against a copy named for being the right one. */
const COMPARES_WITH_STORED =
  /(?<![\w$.])((?:[\w$]{1,40}\??\.){0,4})[\w$]{0,40}(?:token|key|secret|password)\s*[!=]==\s*(?:[\w$]{1,40}\.){0,4}((?:stored|expected)[\w$]{0,40})(?![\w$(])/gi;

/** A call to a language model, or the list of messages one is given. */
const ASKS_A_MODEL =
  /\b(?:openai|anthropic|(?:generate|stream)(?:Text|Object)|(?:completions|messages|responses)\.(?:create|stream)|generateContent)\s*\(|\bmessages["']?\s*[:=]\s*\[/gi;
const PROMPT_INPUT = String.raw`(?:(?:await\s+)?(?:req|request)\.|user(?!\w*(?:Id|Name|Lang\w*|Locale|Role|Plan)\b|\.(?:id|name|firstName|locale|language|role|plan)\b)|input(?!\.length|\w*(?:Lang\w*|Type|Mode)\b))`;
const PROMPT_JOINS = new RegExp(
  String.raw`\$\{\s*(${PROMPT_INPUT}[^{}]{0,200})\}|["']\s*\+\s*((?:req|request)\.(?:body|query|params)\b[^,+}]{0,200})`,
  "gi",
);

/**
 * Whether a visitor's words are joined into the text of a prompt. A message
 * that is nothing else is the safe form, and so is text inside a tag or
 * quotes of its own.
 */
function joinsInputToPrompt(code: string): boolean {
  for (const m of code.matchAll(PROMPT_JOINS)) {
    if (/sanit|escape|clean|redact|stringify/i.test(m[1] ?? m[2])) continue;
    const before = code.slice(Math.max(0, m.index - 40), m.index);
    const after = code.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (/(?:>|"""|```|\\`)\s*(?:\\n)?\s*$/.test(before)) continue;
    if (/`\s*$/.test(before) && /^\s*`/.test(after)) continue;
    return true;
  }
  return false;
}

/** A variable handed to a model as its text: `prompt: text`, or `{ prompt }`. */
const PROMPT_VARIABLE =
  /(?:\b(?:prompt|contents?|input|instructions|system|text)["']?\s{0,5}:\s{0,20}|[{,]\s{0,20}(?=(?:prompt|contents?|input|instructions|system)\s{0,20}[,}])|^)([A-Za-z_$][\w$]{2,60})\s{0,20}(?=[,}\]]|$)/g;

/** What the variables in a call to a model were set to. */
function promptVariables(body: string, call: string, at: number): string[] {
  const names = new Set(
    Array.from(call.matchAll(PROMPT_VARIABLE), (m) => m[1]),
  );
  return [...names].slice(0, 6).flatMap((name) => setBefore(body, name, at));
}

const OPENS_A_FILE =
  /(?<![\w$.])(?:(?:fs|fsPromises|fsp)\.(?:promises\.)?(?:readFile|writeFile|appendFile|readdir|createReadStream|createWriteStream|unlink|rm)(?:Sync)?|res\.(?:sendFile|download)|readfile|file_get_contents|fopen|open|send_file|os\.(?:Open|ReadFile)|(?:System\.IO\.)?File\.(?:ReadAll(?:Text|Bytes|Lines)|OpenRead|Delete|read|open)|PhysicalFile|FileResponse|Storage::(?:get|download|delete)|response\(\)->(?:download|file))\s{0,5}\(|(?<![\w$.])send_file\s(?=\s{0,5}[\w"'])/g;
/** Java and Go: the name is the last of what is given, not the first. */
const OPENS_NAMED_LAST =
  /\bnew\s{1,5}File(?:InputStream|OutputStream|Reader|Writer)?\s{0,5}\(|(?<![\w$.])(?:Paths\.get|Path\.of|http\.ServeFile)\s{0,5}\(/g;
/** PHP runs the file it is given; the brackets are optional. */
const PHP_INCLUDES =
  /(?<![\w$>:])(?:include|require)(?:_once)?\b\s{0,5}([^;\n]{1,200});/g;
const NAMED_BY_VISITOR =
  /(?<![\w$])(?:req|request)\??\.(?:params?|query|body)\b/;
/** Cuts a name down to something that cannot leave the folder. */
const CUT_TO_SIZE =
  /\b(?:basename|Number|parseInt|encodeURIComponent|secure_filename|filepath\.Base|getName|GetFileName|to(?:Int|Long)(?:OrNull)?)\s{0,5}\(/;
/** What the framework took out of the path of the address holds no slash. */
const ONE_SEGMENT = /^</;
const reachesAFile = (value: string) =>
  !CUT_TO_SIZE.test(value) && !ONE_SEGMENT.test(value);
/** A look at the path or its name before the file is opened. */
const CHECKS_THE_PATH =
  /\.starts_?with\(|\bbasename\(|\.(?:relative|normalize|test|match)\(|\.includes\(|\.has\(|sanit|allowed|valid|in_array|realpath|is_relative_to|commonpath|preg_match|ctype_|HasPrefix|isset\(\s{0,5}\$(?!_)/i;

/** createWriteStream("out/" + entry.path) and new File(dir, entry.getName()). */
const UNPACKS_TO_ENTRY_NAME =
  /\b(?:createWriteStream|writeFile(?:Sync)?)\(\s{0,5}[^;\n]{0,120}\b(?:entry|e|file|header)\.(?:path|fileName|entryName)\b|\bnew File\(\s{0,5}\w{1,40}\s{0,5},\s{0,5}\w{1,40}\.getName\(\)\s{0,5}\)/;

/**
 * Whether a server opens a file the visitor names, with the name or the whole
 * path taken out of the request on an earlier line.
 */
function opensNamedFile(body: string): boolean {
  if (!isServerCode(body) && (isPage(body) || !READS_LIKE_A_SERVER.test(body)))
    return false;
  for (const { args, index } of callsTo(body, OPENS_A_FILE)) {
    // Express refuses to leave the folder given as root.
    if (/\broot\s{0,5}:/.test(args[1] ?? "")) continue;
    if (CHECKS_THE_PATH.test(body.slice(Math.max(0, index - 500), index)))
      continue;
    for (const path of writtenAs(body, args[0], index)) {
      if (CUT_TO_SIZE.test(path)) continue;
      if (
        NAMED_BY_VISITOR.test(withoutStrings(path)) ||
        readsInPlace(body, path) ||
        visitorValues(body, path, index).some(reachesAFile)
      )
        return true;
    }
  }
  for (const { args, index, end } of callsTo(body, OPENS_NAMED_LAST)) {
    const name = args.at(-1) ?? "";
    // The path is made first and looked at after.
    const around = body.slice(Math.max(0, index - 500), end + 400);
    if (args[0]?.startsWith("[") || CUT_TO_SIZE.test(name)) continue;
    if (CHECKS_THE_PATH.test(around) || /\.normalize\(/.test(around)) continue;
    if (
      readsInPlace(body, name) ||
      visitorValues(body, name, index).some((v) => !CUT_TO_SIZE.test(v))
    )
      return true;
  }
  if (/^\s*<\?php/.test(body))
    for (const { 1: path, index } of body.matchAll(PHP_INCLUDES))
      if (
        !CUT_TO_SIZE.test(path) &&
        !CHECKS_THE_PATH.test(body.slice(Math.max(0, index - 500), index)) &&
        (readsInPlace(body, path) ||
          visitorValues(body, path, index).some((v) => !CUT_TO_SIZE.test(v)))
      )
        return true;
  return false;
}

/** An argument, or what the variable given in its place was set to. */
function writtenAs(body: string, arg: string, at: number): string[] {
  const values = /^[A-Za-z_$][\w$]*$/.test(arg) ? setBefore(body, arg, at) : [];
  return [...new Set([arg, ...values])];
}

const RUNS_SQL =
  /(?:\.(?:query|execute|raw|prepare|all|get|run|exec|each|unsafe|\$queryRawUnsafe|\$executeRawUnsafe|executeQuery|executeUpdate|prepareStatement|(?:Query|QueryRow|Exec)(?:Context)?)|\bnew\s{1,5}\w{0,20}Command|\bDB::(?:select|statement|insert|update|delete|unprepared|raw)|(?:->|::)(?:where|orWhere|orderBy|select|having|groupBy)Raw|->(?:query|exec|prepare)|\b(?:mysqli|pg)_query)\s{0,5}\(/g;
const SQL_TEXT =
  /^\s{0,20}(?:(?:fmt\.)?[sS]printf\(\s{0,5})?[fFrR$@]{0,2}["'`]{1,3}\s{0,40}(?:(?:SELECT|DELETE)\b[\s\S]{1,400}?\bFROM|(?:INSERT|REPLACE)\s{1,20}INTO|UPDATE\b[\s\S]{1,200}?\bSET)\b/i;
/** Code in a language whose request object no browser script has. */
const READS_LIKE_A_SERVER =
  /(?<![\w$])(?:request\.getParameter\(|Request\.(?:QueryString|Query|Form)\b|r\.(?:URL\.Query\(\)|(?:Post)?FormValue\())/;
/** Rails: the text of a condition with the visitor's own in it. */
const RAILS_CONDITION =
  /\.(?:where|having|order|joins|find_by_sql|execute)\b[\s(]{1,5}"[^"\n]{0,300}#\{\s{0,5}params\b(?![^}\n]{0,80}\.to_[if]\b)/;

/**
 * Whether a server runs a query with something in its text that an earlier
 * line took out of the request. A tagged template such as sql`...` sends its
 * values apart from the text, and so does a list of parameters.
 */
function queriesWithVisitorText(body: string): boolean {
  if (isPage(body)) return false;
  if (RAILS_CONDITION.test(body)) return true;
  if (!isServerCode(body) && !READS_LIKE_A_SERVER.test(body)) return false;
  for (const { callee, args, index } of callsTo(body, RUNS_SQL)) {
    // Laravel's raw methods take a part of a query, then its values.
    const part = /(?:->|::)\w{0,20}raw\s{0,5}\($/i.test(callee);
    // The connection or a context can come before the query.
    const queries = args
      .slice(0, part ? 1 : 2)
      .flatMap((arg) => writtenAs(body, arg, index));
    for (const text of queries) {
      if (!part && !SQL_TEXT.test(text)) continue;
      if (CUT_TO_SIZE.test(text) || /escape|quote|format/i.test(text)) continue;
      if (CHECKS_THE_PATH.test(body.slice(Math.max(0, index - 500), index)))
        continue;
      if (visitorValues(body, text, index).some((v) => !CUT_TO_SIZE.test(v)))
        return true;
      if (readsInPlace(body, text)) return true;
    }
  }
  return false;
}

const AUTH_CALL =
  /[\w$.]{0,60}(?:verify|authenticate|checkAuth|isLoggedIn)\s*\(/gi;
/** A check of a person or a code, with no access depending on it. */
const NOT_ACCESS = /captcha|e-?mail|phone|otp|address|signature/i;
const DENIES =
  /\b40[13]\b|unauthori[sz]ed|forbidden|denied|redirect|log_?in|\breject|\bthrow\b|return\s+(?:false|null)\b/i;
/** Read per page, so a script of nothing but try blocks stays cheap. */
const MAX_TRY_BLOCKS = 100;
const LETS_THROUGH = /\bnext\s*\(\s*\)|\breturn\s+true\b/;

/** The block opening at the `{` that ends at `from`, and where it closes. */
function blockFrom(src: string, from: number): { text: string; end: number } {
  const { list, end } = expressionsFrom(src, from, { block: true });
  return { text: list.join(","), end };
}

/**
 * Decodes `value` only if it is genuinely canonical base64, returning the
 * bytes as latin1 so every byte survives for the printability test.
 *
 * `Buffer.from(x, "base64")` silently skips characters it does not
 * recognise and tolerates a wrong length, so it "succeeds" on any string.
 * The round-trip comparison is what makes this a validation rather than a
 * decode: a hex digest or a random token re-encodes to something other than
 * the input, so it is rejected before it can be inspected.
 */
function decodeStrictBase64(value: string): string | null {
  if (value.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const buf = Buffer.from(value, "base64");
  if (buf.length === 0) return null;
  if (buf.toString("base64") !== value) return null;
  return buf.toString("latin1");
}

// Matches actual exception-handling code (a catch block, a window.onerror
// handler, an "error" event listener) so the generic-error-message check
// below only fires when a quoted phrase sits near real error handling, not
// wherever the phrase happens to appear as a data value -- an SSR
// framework's embedded i18n/state JSON (Next.js __NEXT_DATA__, Nuxt state,
// a hand-rolled translations blob) routinely contains the exact same
// friendly strings as UI copy, not as evidence of a swallowed exception.
const ERROR_HANDLING_CONTEXT =
  /catch\s*\(|\.catch\s*\(|onerror|addEventListener\s*\(\s*["']error["']/i;

// Words that routinely follow "password:" in an ordinary validation-rule
// comment ("// password: minimum 8 characters, 1 uppercase, 1 number") --
// exactly the kind of over-commenting the AI-generated code this whole
// category targets tends to produce -- rather than a literal value left
// behind after commenting out a real credential. A quoted string is always
// treated as plausible: nobody quotes a validation-rule word like "minimum".
const COMMENTED_VALUE_STOPWORDS = new Set([
  "minimum",
  "min",
  "max",
  "at",
  "least",
  "must",
  "should",
  "required",
  "characters",
  "chars",
  "character",
  "char",
  "length",
  "strength",
  "format",
  "regex",
  "pattern",
]);

function isPlausibleCommentedCredentialValue(value: string): boolean {
  const v = value.trim();
  // Tomcat ships password="<must-be-changed>" in a comment.
  if (/^["'][\s\S]*["']$/.test(v))
    return !isPlaceholderPassword(v.slice(1, -1));
  // ADMIN_PASSWORD_HASH names the setting that holds it.
  if (/^[A-Z]+(?:_[A-Z]+)+$/.test(v)) return false;
  return !COMMENTED_VALUE_STOPWORDS.has(v.toLowerCase());
}

// A quoted http:// URL. The capture is the URL alone, so the query string
// (which can carry a token) is dropped before it reaches the evidence.
const HTTP_URL_LITERAL = /["'`](http:\/\/[^"'`\s]+)["'`]/gi;

// Hosts an http:// string names without anything ever requesting it: loopback
// and reserved names, onion services (which cannot have a certificate), and
// the XML, RDF and sitemap vocabularies that are spec'd as http:// URIs.
const NON_NETWORK_HTTP_HOST =
  /^(?:(?:www\.)?(?:w3\.org|schema\.org|ogp\.me|purl\.org|creativecommons\.org|gmpg\.org|sitemaps\.org|xmlns\.com|opengis\.net)|schemas\..+|ns\.adobe\.com|localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|example\.com|.+\.(?:onion|local|test|invalid|localhost))$/i;

// What marks a URL as a request target in the statement that holds it.
const REQUEST_TARGET_CONTEXT =
  /fetch\s*\(|axios|XMLHttpRequest|\.open\s*\(|\$\.(?:ajax|get|post)|new\s+(?:EventSource|WebSocket)\s*\(|\.src\s*=|import\s*\(|\b\w*(?:url|uri|endpoint|api|base|host|origin)\w*\s*[:=]/i;

const rawDetectors: Record<string, DetectFn> = {
  "vibe-generic-error-message": (_url, _headers, body) => {
    if (!hasScript(body)) return null;
    const patterns = [
      /["']An error occurred["']/gi,
      /["']Something went wrong["']/gi,
      /["']Oops[,!]? something went wrong["']/gi,
      /["']An unexpected error occurred["']/gi,
      /["']We encountered an error["']/gi,
    ];
    // Every occurrence is checked, not just the first: the same friendly
    // string routinely appears once as i18n/state data near the top of the
    // page AND again inside the real catch block further down, and testing
    // only the first hit let the data copy mask the genuine one.
    for (const p of patterns) {
      for (const m of body.matchAll(p)) {
        const nearby = body.slice(
          Math.max(0, m.index - 150),
          m.index + m[0].length + 150,
        );
        if (ERROR_HANDLING_CONTEXT.test(nearby)) {
          return "Generic catch-all error message detected near exception-handling code, suggesting AI-generated error handling that swallows real errors.";
        }
      }
    }
    return null;
  },

  "vibe-todo-security-comment": (_url, _headers, body) => {
    if (TODO_ABOUT_SECURITY.test(body)) {
      return "TODO comment referencing unimplemented security control detected in response body.";
    }
    return null;
  },

  "vibe-eval-usage": (_url, _headers, body) => {
    // Scope eval() detection to genuine <script> content, not the whole
    // body: prose that merely mentions eval() ("never use eval()", a
    // security tip, a changelog line) on a page that also happens to
    // carry any <script> otherwise self-triggers this detector.
    const scripts = extractScriptContents(body);
    if (scripts.length === 0) return null;
    for (const script of scripts) {
      if (GLOBAL_EVAL.test(script)) {
        return "eval() call detected in page scripts: can enable code injection if user input reaches it.";
      }
    }
    return null;
  },

  "vibe-disabled-ssl-verify": (_url, _headers, body) => {
    const off =
      TLS_CHECK_OFF.some(([setting, value]) =>
        [...callsTo(body, setting, { lines: true })].some(({ args }) =>
          value.test(args[0]),
        ),
      ) ||
      [...callsTo(body, /\bverify\s*=/g)].some(
        ({ args, index }) =>
          args[0] === "False" && !OTHER_VERIFY.test(callAround(body, index)),
      ) ||
      [...callsTo(body, /\b(?:simplefilter|filterwarnings)\s*\(/g)].some(
        ({ args }) =>
          /ignore/.test(args[0]) && /InsecureRequestWarning/.test(args.join()),
      ) ||
      /\b_create_unverified_context\b|InsecureRequestWarning: Unverified/.test(
        body,
      );
    return off
      ? "SSL certificate verification bypass pattern detected: disables TLS validation and enables MITM attacks."
      : null;
  },

  "vibe-weak-random": (_url, _headers, body) => {
    if (!hasScript(body)) return null;
    // Bounded proximity window (matches the SQL-concat check's own
    // [\s\S]{0,150} convention above) and word-boundaried trigger terms --
    // the previous unbounded, unanchored `.*` matched across an entire
    // minified line (the production norm) and matched inside ordinary
    // identifiers containing these substrings (grid, hidden, productId,
    // keyword, encode), not just the standalone security-sensitive terms
    // it was meant to catch. "key", "id" and "code" are everyday names, so
    // they count in the same statement only: in a minified file the next one
    // is unrelated code.
    const pattern =
      /Math\.random\(\)(?:[\s\S]{0,150}\b(?:token|csrf|session|secret|nonce)\b|[^;}]{0,150}\b(?:key|id|code)\b)/i;
    if (
      pattern.test(body) ||
      /\bcode_?verifier\b[^;]{0,150}Math\.random\(\)|Math\.random\(\)[\s\S]{0,150}\bcode_?verifier\b/i.test(
        body,
      ) ||
      (/\bresponse_?type\b/i.test(body) &&
        /\bstate["']?\s{0,5}[:=]\s{0,5}[^;,\n]{0,60}Math\.random\(\)/.test(
          body,
        ))
    ) {
      return "Math.random() used near security-sensitive term. Math.random() is not cryptographically secure.";
    }
    return null;
  },

  "vibe-placeholder-auth": (_url, _headers, body) => {
    if (isServerCode(body))
      for (const m of body.matchAll(FIXED_KEY_ON_SERVER))
        if (!/^\s*(?:#|\/\/|\*)/.test(lineBefore(body, m.index)))
          return "Server code lets a visitor in who sends one fixed value that is written in the code.";
    if (!hasScript(body)) return null;
    const patterns = [
      /(?:password|passwd|pwd)\s*(?:===|==)\s*["'](?:admin|password|pass|secret|12345|test|demo|root|1234|letmein|qwerty)["']/gi,
      /["'](?:admin|password|pass|secret|test|demo|root|letmein)["']\s*(?:===|==)\s*(?:password|passwd|pwd)/gi,
      // One that somebody chose: it mixes letters and digits.
      /(?:\b(?:password|passwd|pwd|passcode|pass|pw)(?:\.value)?|\bprompt\(\s{0,5}["'][^"'\n]{0,80}pass[^"'\n]{0,80}["'][^()\n]{0,40}\)|(?:getElementById|querySelector)\(\s{0,5}["'][^\n)]{0,60}(?:pass|pw)[^\n)]{0,60}["']\s{0,5}\)\.value|\$\(\s{0,5}["'][^\n)]{0,60}(?:pass|pw)[^\n)]{0,60}["']\s{0,5}\)\.val\(\))\s{0,5}={2,3}\s{0,5}(["'])(?=[^"'\s]{0,40}\d)(?=[^"'\s]{0,40}[a-z])[^"'\s]{6,40}\1/gi,
    ];
    for (const p of patterns) {
      let m: RegExpExecArray | null;
      while ((m = p.exec(body)) !== null) {
        // A lone comparison is a plausible hardcoded backdoor. A chain of
        // 3+ literal comparisons nearby is almost always a common-password
        // denylist (a legitimate rejection check), not a granting bypass.
        const nearby = body.slice(
          Math.max(0, m.index - 120),
          m.index + m[0].length + 120,
        );
        const chainCount = (
          nearby.match(/(?:===|==)\s*["'][^"']{1,20}["']/g) || []
        ).length;
        // `if (password === "password") errors.push(...)` turns it away.
        const rejects =
          /^[^;{}]{0,80}\)\s*\{?\s*(?:return\s+false\b|errors?(?:\.push\s*\(|\s*=[^=])|(?:setError|showError|setCustomValidity)\s*\()/.test(
            body.slice(m.index + m[0].length, m.index + m[0].length + 160),
          );
        if (chainCount < 3 && !rejects) {
          return "Hardcoded credential comparison detected: placeholder authentication logic shipped to production.";
        }
      }
    }
    return null;
  },

  "vibe-jwt-none-alg": (_url, _headers, body) => {
    if (!hasScript(body)) return null;
    // Only an explicit "none" is reported. A jwt.verify() call without an
    // algorithms option used to be reported here too, at critical, on the
    // stated basis that "libraries like jsonwebtoken default to accepting any
    // algorithm". They do not: jsonwebtoken 9 rejects unsigned tokens unless
    // the caller lists "none" and infers the allowed algorithms from the key
    // type, so that branch reported ordinary, safe code as a forgeable login.
    // Pinning algorithms is still good practice and the fix steps say so.
    const patterns = [
      /alg(?:orithm)?\s*:\s*["']none["']/i,
      /algorithms\s*:\s*\[[^\]]*(?:["'`]none["'`]|\.none\b)[^\]]*\]/i,
    ];
    for (const p of patterns) {
      if (p.test(body)) {
        return "JWT 'none' algorithm risk pattern detected. Library may accept unsigned tokens.";
      }
    }
    return null;
  },

  "vibe-sql-string-concat": (_url, _headers, body) => {
    if (queriesWithVisitorText(body))
      return "SQL string concatenation with request data detected: direct SQL injection vector.";
    if (!hasScript(body)) return null;
    const patterns = [
      // `\s+` followed by `.*` let both runs claim the same spaces with
      // WHERE never arriving: `"<script>'SELECT" + " ".repeat(n)` measured
      // 366 ms at 16 KB and 19,492 ms at 128 KB. One required space then a
      // bounded rest-of-line says the same thing: the whole point is a query
      // literal being concatenated, and those are one line and far under 200
      // characters.
      /["`']SELECT[ \t][^\n]{0,200}WHERE\s{1,20}\w{1,60}\s{0,20}=\s{0,20}["'`]\s{0,20}\+/i,
      /(?:SELECT|INSERT|UPDATE|DELETE)[\s\S]{0,150}\+\s*(?:req\.|request\.)(?:params|body|query)\.\w+/i,
      /`SELECT[\s\S]{0,100}\$\{(?:req|request)\.(?:params|body|query)/i,
    ];
    for (const p of patterns) {
      const found = p.exec(body);
      // "Select the rows where count = " is a sentence: a query has a FROM.
      if (found && (p !== patterns[0] || /\bFROM\b/i.test(found[0]))) {
        return "SQL string concatenation with request data detected: direct SQL injection vector.";
      }
    }
    return null;
  },

  "vibe-expose-stacktrace": (_url, _headers, body) => {
    if (NODE_STACK_FRAME.test(body)) {
      return "JavaScript stack trace detected in response: leaks file paths and internal code structure.";
    }
    return null;
  },

  "vibe-md5-sha1-usage": (_url, _headers, body) => {
    if (!hasScript(body)) return null;
    const patterns = [
      /(?:md5|sha1|sha-1)\s*\([^)]*(?:pass|pwd|password|secret)/i,
      /createHash\s*\(\s*["'](?:md5|sha1)["']\s*\).*update\s*\([^)]*(?:pass|pwd)/i,
      /CryptoJS\.MD5\s*\([^)]*(?:pw\b|credential)/i,
      /hashlib\.(?:md5|sha1)\s*\([^)]*(?:pass|pwd|password)/i,
    ];
    for (const p of patterns) {
      if (p.test(body)) {
        return "MD5 or SHA-1 used in password/secret context. These algorithms are cryptographically broken.";
      }
    }
    return null;
  },

  "vibe-insecure-deserialize": (_url, _headers, body) => {
    if (!carriesCode(body)) return null;
    const patterns = [
      /JSON\.parse\s*\(\s*(?:req\.|request\.)(?:body|params|query)/i,
      // A parser of its own in a library file is called with an "input" too.
      ...(hasScript(body) ? [/JSON\.parse\s*\(\s*\w*[Ii]nput/i] : []),
      // The module being loaded, not its name anywhere: a link to a page
      // about node-serialize is not an import of it.
      /require\s*\(\s*["']node-serialize["']\s*\)|from\s+["']node-serialize["']/i,
    ];
    for (const p of patterns) {
      if (p.test(body)) {
        return "Unsafe deserialization of user input detected. Validate schema before using parsed data.";
      }
    }
    // Not a class's own __unserialize, nor PHP reading back what it stored.
    const php = /^\s*<\?php/.test(body);
    for (const { args, index } of callsTo(
      body,
      /(?<![\w$]|function )unserialize\s*\(/gi,
    ))
      if (
        // "unserialize() calls" is a remark about it.
        args[0] &&
        !/allowed_classes["']\s{0,5}=>\s{0,5}(?:false|\[\s{0,5}\])/.test(
          args[1] ?? "",
        ) &&
        (!php ||
          readsInPlace(body, args[0]) ||
          visitorValues(body, args[0], index).length > 0)
      )
        return "Unsafe deserialization of user input detected. Validate schema before using parsed data.";
    return null;
  },

  "vibe-http-not-https": (url, _headers, body) => {
    // On an http:// page there is no mixed content, and
    // tls-http-no-https-upgrade is the finding for the page itself.
    if (!/^https:/i.test(url)) return null;
    // Authored inline script only: the same http:// string in markup is an
    // XML namespace, a template help link or a theme credit, and the
    // markup-level http:// checks (mixed-content and friends) own those.
    for (const script of extractScriptContents(body)) {
      for (const m of script.matchAll(HTTP_URL_LITERAL)) {
        let target: URL;
        try {
          target = new URL(m[1]);
        } catch {
          continue;
        }
        if (
          NON_NETWORK_HTTP_HOST.test(target.hostname) ||
          target.pathname.startsWith("/2005/gml")
        ) {
          continue;
        }
        // A literal only counts when it is what the code requests or loads,
        // read from the text before it on the same statement.
        const before = script.slice(Math.max(0, m.index - 160), m.index);
        const statement = before.slice(
          Math.max(before.lastIndexOf(";"), before.lastIndexOf("\n")) + 1,
        );
        if (!REQUEST_TARGET_CONTEXT.test(statement)) continue;
        // The http: half of a scheme switch is never used on an https: page.
        if (/location\.protocol/.test(statement)) continue;
        return `An inline script uses http://${target.host}${target.pathname} as a request target on an HTTPS page. Browsers block that as mixed content.`;
      }
    }
    return null;
  },

  "vibe-predictable-userid": (url, _headers, body) => {
    // Check if the URL itself has small sequential integers
    const urlPattern = /\/(?:user|account|profile|order)s?\/([1-9]\d{0,3})\b/i;
    const m = urlPattern.exec(url);
    if (m && !looksLikeErrorAnswer(body)) {
      return `Sequential integer ID (${m[1]}) in URL path. Predictable IDs enable IDOR enumeration.`;
    }
    // Check if response JSON contains "id": small-integer patterns near
    // user/account context, not just any public resource id (a blog post,
    // product, or JSON-LD block that happens to use the key "id").
    if (!hasScript(body)) return null;
    const bodyPattern = /"(?:id|user_id|userId)"\s*:\s*([1-9]\d{0,3})(?!\d)/g;
    let bm: RegExpExecArray | null;
    while ((bm = bodyPattern.exec(body)) !== null) {
      const nearby = body.slice(
        Math.max(0, bm.index - 150),
        bm.index + bm[0].length + 150,
      );
      if (
        /"(?:email|password|role|session|account|profile|token|username)"/i.test(
          nearby,
        )
      ) {
        return `Sequential integer ID (${bm[1]}) in API response. Consider UUIDs to prevent enumeration.`;
      }
    }
    return null;
  },

  "vibe-base64-sensitive": (_url, _headers, body) => {
    if (!carriesCode(body)) return null; // The value used to be accepted on its character class alone
    // (`[A-Za-z0-9+/]{20,}`), which is satisfied by every hex digest,
    // random session/CSRF token, build id and opaque public key on the
    // page. None of those are "base64-encoded credentials", and the check
    // fired "high" on them.
    //
    // This check's own description is what to implement: a value that
    // *decodes* to a secret. So decode it. Random bytes and hex digests
    // decode to unprintable garbage; an actually base64-wrapped credential
    // decodes to readable text (`dXNlcjpwYXNzd29yZA==` -> `user:password`).
    const pattern =
      /(?:password|secret|token|credential|api.?key)\s*[=:]\s*["']([A-Za-z0-9+/]{20,}={0,2})["']/gi;
    for (const m of body.matchAll(pattern)) {
      const decoded = decodeStrictBase64(m[1]);
      if (!decoded) continue;
      if (decoded.length < 6) continue;
      // Printable ASCII only. One unprintable byte means the input was a
      // digest or a random token that merely happened to use the base64
      // alphabet, not text somebody encoded.
      if (/[^\x20-\x7e]/.test(decoded)) continue;
      return "Credential variable holds a Base64 value that decodes to readable text: Base64 is encoding, not encryption.";
    }
    return null;
  },

  "vibe-unrestricted-file-upload": (_url, _headers, body) => {
    if (!carriesCode(body)) return null;
    // A page that uploads says nothing about what its server accepts.
    if (TAKES_UPLOADS.test(body) && !CHECKS_UPLOAD_TYPE.test(body)) {
      return "File upload handler detected without visible content-type validation.";
    }
    return null;
  },

  "vibe-template-injection": (_url, _headers, body) => {
    if (!carriesCode(body)) return null;
    // res.render("page", { q: req.query.q }) fills a fixed template with
    // escaped data. What is wrong is input as the template itself, or as the
    // whole options object, which can carry settings of the engine.
    const options =
      /^(?:\{\s*\.\.\.\s*)?(?:req|request)\.(?:query|body|params)\s*\}?$/;
    for (const { callee, args } of callsTo(
      body,
      /(?:\b\w{1,40}\.)?(?:\b(?:render|compile|renderString|from_string|render_template_string)|\b[Tt]emplate)\s*\(/g,
    )) {
      const named = /^(?:nunjucks\.renderString|ejs\.render)/i.test(callee);
      if (
        readsRequest(body, args[0]) ||
        (named && /input|user/i.test(withoutStrings(args[0]))) ||
        (args[1] && options.test(args[1]))
      ) {
        return "Template engine called with potential user-controlled string: server-side template injection risk.";
      }
    }
    return null;
  },

  "vibe-password-in-comment": (_url, _headers, body) => {
    const patterns = [
      /\/\/\s*password\s*[:=]\s*("[^"]+"|'[^']+'|[A-Za-z0-9_!@#$%^&*-]{4,})/gi,
      /\/\*[\s\S]{0,100}password\s*[:=]\s*("[^"]+"|'[^']+'|[A-Za-z0-9_!@#$%^&*-]{4,})[\s\S]{0,100}\*\//gi,
      /<!--[\s\S]{0,100}password\s*[:=]\s*("[^"]+"|'[^']+'|[A-Za-z0-9_!@#$%^&*-]{4,})[\s\S]{0,100}-->/gi,
    ];
    // Every occurrence is checked, not just the first: a benign
    // "// password: minimum 8 characters" rule comment near the top of a
    // file otherwise masked a genuine "// password: hunter2" left further
    // down, because only the first match was ever scored.
    for (const p of patterns) {
      for (const m of body.matchAll(p)) {
        if (isPlausibleCommentedCredentialValue(m[1])) {
          return "Commented-out credential detected in response: remove and rotate any exposed secrets.";
        }
      }
    }
    return null;
  },

  "vibe-open-redirect": (_url, _headers, body) => {
    if (!carriesCode(body)) return null;
    if (/^\s*<\?php/.test(body))
      for (const { args, index } of callsTo(body, /(?<![\w$>:])header\s*\(/g))
        if (
          // The address itself, not a part of one on this site.
          /^["']Location:\s*(?:["']\s*\.\s*)?\$/i.test(args[0]) &&
          !CHECKS_THE_PATH.test(body.slice(Math.max(0, index - 500), index)) &&
          (readsInPlace(body, args[0]) ||
            visitorValues(body, args[0], index).length > 0)
        )
          return "Redirect using URL/query parameter without visible validation: potential open redirect.";
    if (isServerCode(body))
      for (const { callee, args, index } of callsTo(body, SERVER_REDIRECTS, {
        lines: true,
      })) {
        const written =
          args[/http\./.test(callee) ? 2 : /^\d+$/.test(args[0]) ? 1 : 0] ?? "";
        // new URL(next, base) goes where next says when that names a host.
        const address = written.replace(/^new\s{1,5}URL\(\s{0,20}/, "");
        const near = body.slice(Math.max(0, index - 500), index);
        if (
          // "/orders?id=" and what follows stays on this site.
          !/^[$@]{0,2}["'`]/.test(address) &&
          !/IsLocalUrl|url\.Parse/.test(near) &&
          !/allow_other_host:\s{0,5}false/.test(args.join()) &&
          !CHECKS_THE_PATH.test(near) &&
          !(/^[\w$]+$/.test(address) && isCheckedAddress(body, address)) &&
          // url_for("page", id=id) and route() make an address of this site.
          !/^(?!(?:request|call|ctx|c|r|params|formData)\b)[\w$.]{1,60}\(/i.test(
            address,
          ) &&
          (readsInPlace(body, address) ||
            visitorValues(body, address, index).some((v) => v[0] !== "<"))
        )
          return "Redirect using URL/query parameter without visible validation: potential open redirect.";
      }
    for (const { args } of callsTo(body, REDIRECTS, { lines: true })) {
      // A status or the router's options stand beside the address.
      if (args.some((arg) => opensAnyAddress(body, arg))) {
        return "Redirect using URL/query parameter without visible validation: potential open redirect.";
      }
    }
    return null;
  },

  "vibe-loose-equality-auth": (_url, _headers, body) => {
    if (!hasScript(body)) return null;
    for (const { index } of body.matchAll(/(?<![!=<>])==(?!=)/g)) {
      const before = body.slice(Math.max(0, index - 200), index);
      const after = body.slice(index + 2, index + 70);
      const role = ROLE_BEFORE.exec(before)?.[1];
      const against = /^\s{0,5}["']([^"'\n]{0,60})/.exec(after)?.[1];
      const value = TEXT_BEFORE.exec(before)?.[2];
      const name = /^\s{0,5}(role|permission|token|key)\b/i.exec(after)?.[1];
      if (
        (role && against !== undefined && !isOtherRole(role, against)) ||
        (name &&
          value !== undefined &&
          (/role|permission/i.test(name)
            ? !isOtherRole(name, value)
            : // `"Enter" == key` and `";" == token` are a keyboard and a parser.
              /^(?=.{0,60}\d)(?!Arrow|Digit|Numpad).{8}/.test(value)))
      )
        return "Loose equality (==) in apparent authorization check. Use === to avoid type coercion bypass.";
    }
    return null;
  },

  "vibe-no-input-validation": (_url, _headers, body) => {
    if (!carriesCode(body)) return null; // An API handler that spreads req.body straight into an object, so every
    // field the client sends is written, including the ones it should not be
    // able to set (isAdmin, role, credits).
    const MASS_ASSIGN =
      /Object\.assign\s*\(\s*\w+\s*,\s*(?:req\.|request\.)body\s*\)|\.\.\.\s*(?:req\.|request\.)body\b/gi;

    // The old absence-of-validation test was /(?:zod|joi|yup|ajv|validate|
    // schema|safeParse|parse)/ against the entire page, unbounded and
    // case-sensitive only by accident. "joi" is inside .join(, "parse" is
    // inside JSON.parse and parseInt, and "schema" is inside the schema.org
    // URL that every page with JSON-LD markup carries. Something in that list
    // matched every page ever scanned, so this check has never once fired.
    //
    // Each pattern now names the library at a call site rather than a
    // substring, and they are looked for near the spread instead of anywhere
    // on the page: validation in an unrelated bundle 200KB away is not
    // validation of this handler's body.
    const VALIDATED = [
      /\bz\s*\.\s*(?:object|string|number|array|union|discriminatedUnion)\s*\(/,
      /\b(?:safeParse|parseAsync|safeParseAsync)\s*\(/,
      /\bJoi\s*\.\s*\w/,
      /\byup\s*\.\s*(?:object|string|number|array)\s*\(/,
      /\bnew\s+Ajv\b|\bajv\s*\.\s*(?:compile|validate)\s*\(/,
      /\b\w*[Ss]chema\s*\.\s*(?:validate|parse|cast|check)\s*\(/,
      /\bvalidate(?:Body|Request|Input|Payload|Params)?\s*\(/,
      /\bexpress-validator\b|\bcheckSchema\s*\(|\bbody\s*\(\s*["'][^"']+["']\s*\)\s*\./,
      /\bclass-validator\b|\bplainToInstance\s*\(/,
    ];
    const WINDOW = 600;

    for (const m of body.matchAll(MASS_ASSIGN)) {
      const at = m.index ?? 0;
      const near = body.slice(
        Math.max(0, at - WINDOW),
        at + m[0].length + WINDOW,
      );
      if (VALIDATED.some((v) => v.test(near))) continue;
      return "Request body spread into an object with no schema validation nearby. Every field the client sends is written, including ones it should not be able to set.";
    }
    return null;
  },

  "vibe-cors-wildcard": (_url, _headers, body) => {
    if (!hasScript(body)) return null;
    const patterns = [
      /(?:(?<![\w$])cors|(?:enable|use)Cors)\s*\(\s*\)/i,
      /Access-Control-Allow-Origin['":\s]+\*/i,
      /origin\s*:\s*["']\*["']/i,
    ];
    for (const p of patterns) {
      if (p.test(body)) {
        return "Permissive CORS configuration (wildcard origin) detected in page scripts.";
      }
    }
    return null;
  },

  "vibe-debug-endpoint": (_url, _headers, body) => {
    const patterns = [
      /"debug"\s*:\s*true/i,
      /app\.(get|post)\s*\(\s*["']\/debug["']/i,
      /"environment"\s*:\s*"(?:development|test|dev)"/i,
    ];
    for (const p of patterns) {
      if (p.test(body)) {
        return "Debug endpoint or development flag detected in production response.";
      }
    }
    return null;
  },

  "vibe-mass-assignment": (_url, _headers, body) => {
    // Laravel: nothing is guarded, so create($request->all()) sets every column.
    if (
      /^\s*<\?php/.test(body) &&
      /\$guarded\s{0,5}=\s{0,5}(?:\[\s{0,5}\]|array\(\s{0,5}\)|false)/.test(
        body,
      )
    )
      return "The model guards no column, so a request can set any of them.";
    // PHP makes a variable of every field; Rails lets every one of them through.
    if (
      (/^\s*<\?php/.test(body) &&
        /(?<![\w$>:])extract\(\s{0,5}\$_(?:GET|POST|REQUEST)\s{0,5}\)/.test(
          body,
        )) ||
      (isServerCode(body) &&
        /(?<![\w$.])params\b[\w.(): ]{0,80}\.permit!/.test(body))
    )
      return "The code takes every field of the request as it comes, so a visitor can set ones the form never showed.";
    if (!carriesCode(body) || !HAS_WHOLE_BODY.test(body)) return null;
    for (const { callee, args: given, index } of callsTo(
      body,
      MAY_WRITE_RECORD,
    )) {
      const args = given.map((a) => withWholeBody(body, a, index));
      if (!args.some((a) => STORES_WHOLE_BODY.test(a))) continue;
      const spread = args.slice(1).some((a) => /^\{[^]*\.\.\./.test(a));
      if (
        WRITES_RECORD.test(callee)
          ? // Object.assign({}, req.body) is a copy.
            !(/assign/.test(callee) && args[0].startsWith("{")) &&
            !/(?:^|\.)(?:api|client|https?|axios)\./i.test(callee)
          : spread && !PASSES_RECORD_ON.test(callee)
      ) {
        return "Database update spreading entire request body. Mass assignment allows modification of protected fields.";
      }
    }
    return null;
  },

  "vibe-timing-attack-risk": (_url, _headers, body) => {
    if (!carriesCode(body)) return null;
    let judged = 0;
    for (const { index } of body.matchAll(/[!=]==?/g)) {
      const near = body.slice(Math.max(0, index - 250), index + 250);
      if (!SECRET_WORD.test(near) || !SIDE_WORD.test(near)) continue;
      // shortcut: the first 1000 such comparisons, raise it if a page needs it.
      if (++judged > 1000) return null;
      if (COMPARES_WITH_REQUEST.some((p) => p.test(near)))
        return TIMING_EVIDENCE;
      for (const [, object = "", name] of near.matchAll(COMPARES_WITH_STORED)) {
        // event.key is a key on the keyboard, and so is a fixed text.
        if (/^(?:e|ev|evt|event)\??\.$/.test(object)) continue;
        const values = assignmentsOf(body, name);
        if (values.length === 0 || values.some(isComputed))
          return TIMING_EVIDENCE;
      }
    }
    return null;
  },

  "vibe-xss-via-innerhtml": (_url, _headers, body) => {
    if (!hasScript(body)) return null;
    const patterns = [
      /\.innerHTML\s*=(?!\s*(?:DOMPurify|sanitize))[^;'"]{0,50}(?:data|user|input|param|query|req\.|response)/i,
      /dangerouslySetInnerHTML\s*=\s*\{\s*\{\s*__html\s*:(?!\s*(?:DOMPurify\.sanitize|sanitize\w{0,40})\s*\()/i,
    ];
    for (const p of patterns) {
      if (p.test(body)) {
        return "innerHTML or dangerouslySetInnerHTML assigned without DOMPurify sanitization: XSS risk.";
      }
    }
    return null;
  },

  "vibe-insecure-cookie-domain": (_url, _headers, body) => {
    // The Set-Cookie header case is already handled by cookies.ts's
    // cookie-domain-broad check against the authoritative header; this
    // catches the same overly-broad domain scoping set client-side via
    // document.cookie instead.
    if (!hasScript(body)) return null;
    for (const { args } of callsTo(body, /\bdocument\.cookie\s*=(?!=)/g, {
      lines: true,
    })) {
      const cookie = args.join(",");
      // As cookie-domain-broad judges the header: a theme or a consent choice
      // is shared with the sister sites on purpose, and an expired one is gone.
      const name = /^["'`]\s*([\w.-]{1,80})=/.exec(cookie)?.[1];
      if (!name || !isSessionLikeName(name)) continue;
      if (
        /max-age\s*=\s*(?:0(?!\d)|-)|expires\s*=[^;"'`]{0,20}19[67]\d/i.test(
          cookie,
        )
      )
        continue;
      if (/;\s*domain\s*=\s*\.[a-z0-9-]+\.[a-z]/i.test(cookie))
        return "Cookie set via document.cookie with a broad leading-dot domain attribute: shares the cookie across all subdomains.";
    }
    return null;
  },

  "vibe-no-rate-limit": (_url, _headers, body) => {
    // Rate limiting is not something a response shows, so this only reads
    // what the page's own script says about its login code. Authored inline
    // script only: prose that mentions a "login handler" is not one, and a
    // vendor bundle is not the site's code (it also carries "throttle" and
    // "limiter" for reasons that have nothing to do with sign-in).
    const code = extractScriptContents(body)
      .filter((script) => !looksBundled(script))
      .join("\n");
    const hasLoginHandler =
      /(?:login|signin|authenticate|password.reset)\s*(?:handler|route|endpoint|function)/i.test(
        code,
      );
    if (!hasLoginHandler) return null;
    const hasRateLimit =
      /(?:ratelimit|rate.limit|limiter|throttle|slowDown)/i.test(code);
    if (!hasRateLimit) {
      return "Login handler in the page's own script, and no rate limiting mentioned there. The server may still limit attempts: a response cannot show that.";
    }
    return null;
  },

  "vibe-path-traversal": (_url, _headers, body) => {
    // Skip path.join() calls already followed by a containment check
    // (resolve/normalize + startsWith), the textbook-correct defense this
    // same check's fixSteps recommend.
    const joinPattern =
      /path\.join\s*\([^)]*(?:req\.|request\.)(?:params|query|body)[^)]*\)[\s\S]{0,200}/gi;
    const joins = body.match(joinPattern) || [];
    for (const call of joins) {
      if (
        !/\.startsWith\(|path\.resolve\(|path\.normalize\(|\bbasename\(/.test(
          call,
        )
      ) {
        return "File system operation using request parameters. Validate path stays within allowed directory.";
      }
    }
    const fsPattern =
      /fs\.(?:promises\.)?(?:readFile|writeFile|readdir|createReadStream)(?:Sync)?\s*\((?![^)]{0,300}\bbasename\()[^)]{0,300}(?:req\.|request\.)(?:params|query)/i;
    if (
      isServerCode(body) &&
      UNPACKS_TO_ENTRY_NAME.test(body) &&
      !CHECKS_THE_PATH.test(body)
    )
      return "An archive is unpacked to the names written in it, and a name like ../../app.js leaves the folder.";
    if (fsPattern.test(body) || opensNamedFile(body)) {
      return "File system operation using request parameters. Validate path stays within allowed directory.";
    }
    return null;
  },

  "vibe-weak-password-policy": (_url, _headers, body) => {
    // A password policy is enforced on the server and the markup only hints
    // at it, so the finding is limited to a field that creates a password,
    // judged form by form. A login form (one password field, nothing to
    // enforce) never fires. Fields outside any <form> are one group.
    const scriptValidates =
      /minLength|min_length|password\.length|zxcvbn|strength/i.test(
        extractScriptContents(body).join("\n"),
      );
    const groups = tagElements(body, "form").map((f) => ({
      tag: openingTagOf(f),
      passwords: tagsWith(f, "input", /type\s*=\s*["']?password/i),
      markup: f,
    }));
    const loose = stripTagElements(body, ["form"]);
    groups.push({
      tag: "",
      passwords: tagsWith(loose, "input", /type\s*=\s*["']?password/i),
      markup: loose,
    });
    for (const { tag, passwords, markup } of groups) {
      if (passwords.length === 0) continue;
      const creates =
        passwords.length >= 2 ||
        passwords.some((t) =>
          /autocomplete\s*=\s*["']new-password["']/i.test(t),
        ) ||
        /regist|sign-?up|reset|change|create|new-?pass/i.test(tag);
      if (!creates) continue;
      const validated =
        scriptValidates ||
        passwords.some((t) => /\b(?:minlength|pattern)\s*=/i.test(t)) ||
        /data-[\w-]*(?:strength|zxcvbn)/i.test(markup);
      if (!validated) {
        return "The sign-up form's password field sets no minlength or pattern. The server may still enforce a policy; this scan cannot see it.";
      }
    }
    return null;
  },

  "vibe-prototype-pollution": (_url, _headers, body) => {
    if (!hasScript(body)) return null;
    const patterns = [
      /Object\.assign\s*\(\s*\{\}\s*,\s*(?:req\.|request\.)(?:body|query)/i,
      PROTO_WRITE,
      /\[["']__proto__["']\]\s*=(?!=)/,
      /\[["']constructor["']\]\s*\[["']prototype["']\]/,
    ];
    for (const p of patterns) {
      if (p.test(body)) {
        return "Prototype pollution risk pattern detected. Filter __proto__, constructor, prototype keys from user input.";
      }
    }
    return null;
  },

  "vibe-prompt-injection-risk": (_url, _headers, body) => {
    if (!carriesCode(body)) return null;
    for (const { args, index } of callsTo(body, ASKS_A_MODEL)) {
      const call = args.join(",");
      if (
        joinsInputToPrompt(call) ||
        promptVariables(body, call, index).some(joinsInputToPrompt)
      ) {
        return "User input concatenated directly into an LLM prompt without visible isolation/sanitization: prompt injection risk.";
      }
    }
    return null;
  },

  "vibe-llm-api-called-from-client": (_url, _headers, body) => {
    const model = /["'`]https:\/\/api\.(?:openai|anthropic)\.com(?=["'`/:?#])/i;
    const calls =
      hasScript(body) &&
      [...callsTo(body, /(?:\bfetch|\baxios(?:\.post)?)\s*\(/gi)].some(
        ({ args: [target] }) =>
          model.test(target) ||
          (/^[\w$]{1,60}$/.test(target) &&
            assignmentsOf(body, target).some((value) => model.test(value))),
      );
    // The libraries refuse to run in a page until this is set.
    if (calls || /\bdangerouslyAllowBrowser\s*:\s*(?:true|!0)/.test(body)) {
      return "Direct fetch() call to the OpenAI/Anthropic API found in page scripts. LLM API keys should never be called from client-side code; proxy through a backend endpoint.";
    }
    return null;
  },

  "vibe-weak-file-extension-check": (_url, _headers, body) => {
    if (!carriesCode(body)) return null;
    // ".map" and ".min" sort the files a tool shows; nobody uploads those.
    const pattern =
      /(?:file_?name|originalname|\bfile\.name)(?:\.toLowerCase\(\))?\.(?:includes|indexOf)\s*\(\s*["'`]\.(?!map|min|test|spec|d\.)[a-z0-9]{2,5}["'`]/i;
    if (
      pattern.test(body) &&
      (TAKES_UPLOADS.test(body) ||
        /\btype=["']?file\b|\.files\b|\bFormData\b|upload|attach/i.test(body))
    ) {
      return "File upload validated with filename.includes('.ext') instead of checking the actual extension/MIME type: 'evil.jpg.exe' passes this check.";
    }
    return null;
  },

  "vibe-client-controlled-price": (_url, _headers, body) => {
    if (!hasScript(body)) return null;
    for (const { args } of callsTo(
      body,
      /(?:\bfetch|\baxios\.post|\$\.post)\s*\(/gi,
    )) {
      if (
        !/["'`][^"'`?]*(?:checkout|payment|(?<!b|rec)order|charge)/i.test(
          args[0],
        )
      )
        continue;
      const sent = args.slice(1).join(",");
      const values = [
        ...sent.matchAll(
          /(?<![\w$])(?:amount|total|price)["']?\s*:\s*([^,}]{1,80})/gi,
        ),
      ];
      if (
        /[{,]\s*(?:amount|total|price|cartTotal|grandTotal)\s*(?=[,}])/.test(
          sent,
        ) ||
        // price: price.id names a price the server knows.
        values.some(
          ([, value]) =>
            /amount|total|price/i.test(withoutStrings(value)) &&
            !/(?:\bid|_id|Id)\s*$/.test(value),
        )
      ) {
        return "Client-computed total/amount/price sent directly to a checkout/payment endpoint. Recompute and validate pricing server-side; a trusted client value can be tampered with.";
      }
    }
    return null;
  },

  "vibe-auth-check-fails-open": (_url, _headers, body) => {
    if (!carriesCode(body)) return null;
    let blocks = 0;
    for (const m of body.matchAll(/\btry\s*\{/g)) {
      if (++blocks > MAX_TRY_BLOCKS) break;
      const tried = blockFrom(body, m.index + m[0].length);
      let check: { end: number } | undefined;
      for (const call of callsTo(tried.text, AUTH_CALL)) {
        if (NOT_ACCESS.test(call.callee)) continue;
        check = call;
        break;
      }
      if (!check) continue;
      const opens = /^\}\s*catch\s*(?:\([^)]{0,80}\)\s*)?\{/.exec(
        body.slice(tried.end, tried.end + 200),
      );
      if (!opens) continue;
      const caught = blockFrom(body, tried.end + opens[0].length);
      const goesOn = LETS_THROUGH.test(caught.text);
      const only = caught.text
        .replace(
          /\b(?:console|logger|log)\.\w+\s*\((?:[^()]|\([^()]*\))*\)/g,
          "",
        )
        .replace(/\b(?:return\s+)?next\s*\(\s*\)|\breturn\s+true\b/g, "");
      if (/[^\s;]/.test(only)) continue;
      // What happens next decides it: a refusal after the block, or nothing
      // left to run, means a failed check let nobody through.
      const after = blockFrom(body, caught.end + 1).text;
      const rest = tried.text.slice(check.end + 1);
      const closed =
        DENIES.test(after) ||
        (/\breturn\b|\bnext\s*\(/.test(tried.text) &&
          !LETS_THROUGH.test(after)) ||
        (!/[^\s;]/.test(after) && /[^\s;)]/.test(rest));
      if (goesOn || !closed) {
        return "Authentication check wrapped in try/catch whose catch block only logs the error. A thrown/rejected auth check silently 'succeeds' instead of denying access (fail-open).";
      }
    }
    return null;
  },

  "vibe-dynamic-import-user-input": (_url, _headers, body) => {
    if (!carriesCode(body)) return null;
    for (const { args, index } of callsTo(body, /(?<![\w$.])import\s*\(/g)) {
      if (!readsRequest(body, args[0])) continue;
      // Looked up in a list of what may be loaded first.
      const name = /(?:req|request)\.(?:params|query|body)\.\w+|^[\w$]+$/.exec(
        args[0],
      )?.[0];
      const before = body.slice(Math.max(0, index - 500), index);
      const listed = [
        ...callsTo(before, /\.(?:has|includes|indexOf|test)\s*\(/g),
      ].some(({ args: [looked] }) => looked === name);
      if (!listed) {
        return "Dynamic import() called with a request-derived path: can allow arbitrary module loading if not restricted to an allowlist.";
      }
    }
    return null;
  },
};

/**
 * Detectors whose evidence is text or data on the page rather than code in it:
 * a stack trace printed into the response, and a debug flag serialized into a
 * JSON data block such as __NEXT_DATA__, which the prose view removes along
 * with every other data script.
 */
const READS_PAGE_TEXT = new Set([
  "vibe-expose-stacktrace",
  "vibe-debug-endpoint",
]);

// Every other pattern here targets code that would only appear in a shipped
// script, and none of them was scoped to it, so a page that merely talks
// about one self-triggered. Stripping <pre>/<code> examples was not enough:
// this product's own check catalog still raised Math.random, JSON.parse and
// CORS wildcards at high from headings, link text and data attributes. These
// read stripProse's view instead: tags, behavioural attributes and authored
// script, without the prose.
const withoutProse = withProseStripped(rawDetectors);
const withoutExamples = withDocBlocksStripped(rawDetectors);

export const detectors: Record<string, DetectFn> = Object.fromEntries(
  Object.keys(rawDetectors).map((id) => [
    id,
    READS_PAGE_TEXT.has(id) ? withoutExamples[id] : withoutProse[id],
  ]),
);
