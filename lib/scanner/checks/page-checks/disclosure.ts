/**
 * Verbose error and internal-path disclosure.
 *
 * The engine audit flagged `stack-trace-exposed` as a written detector with
 * no JSON definition (an orphan, unreachable under any ID) and named
 * verbose error pages as a real coverage gap: the `code`, `secrets-extended`
 * and `information-disclosure` categories combined produced zero findings
 * on the audit's fixtures. These checks are new, narrowly-scoped detections
 * against known error/debug page shapes, matched against the body with inline code examples removed
 * (see withoutExamples) or its comments, since a debug page's own
 * markup and text are the signal.
 */

import type { PageCheck } from "../../check-types";
import { excerpt } from "../../check-types";
import { stripTagElements } from "../_tag-scan";
import {
  NODE_STACK_FRAME,
  stripProse,
  WERKZEUG_DEBUGGER_MARKUP,
} from "../../_helpers";

/**
 * The body without inline code examples or script/style, for the checks below.
 *
 * All three match error and debug output by its text, so all three fired on a
 * page that SHOWS that output as an example: a tutorial quoting a Python
 * traceback, or a docs page describing what Werkzeug's debugger says, which is
 * reported at critical. This product's own docs render examples that way.
 *
 * <code>, <kbd> and <samp> are removed and bare <pre> is kept, deliberately.
 * Documentation marks an example as code (every docs generator, and this
 * product's own DocsCodeBlock, renders <pre><code>), while a real framework
 * error page, Express's development handler for one, prints its trace in a
 * bare <pre>. Stripping <pre> too would silence the real thing.
 *
 * Memoised on the body: three checks, one strip.
 */
let lastBody: string | null = null;
let lastStripped = "";
function withoutExamples(body: string): string {
  if (body !== lastBody) {
    lastStripped = stripTagElements(body, [
      "script",
      "style",
      "code",
      "kbd",
      "samp",
    ]);
    lastBody = body;
  }
  return lastStripped;
}

const STACK_TRACE_PATTERNS: { name: string; re: RegExp }[] = [
  // Every run below is bounded. A frame is one short line, and `[^)]*` let
  // each unclosed "at x (" rescan the rest of the body, which took 22 seconds
  // on a 1 MB page of them.
  { name: "Node.js/V8", re: NODE_STACK_FRAME },
  { name: "Python", re: /Traceback \(most recent call last\):/ },
  {
    name: "PHP",
    re: /(?:Fatal error|Warning|Notice):.{0,200}?\bin\s+\S{1,500}\.php(?:\s+on line\s+\d+| on line \d+)/is,
  },
  {
    name: "Java",
    re: /at\s+[\w.$]{1,300}\([\w.]{1,300}\.(?:java|kt|scala|groovy):\d+\)/,
  },
  {
    name: ".NET",
    re: /System\.[\w.]{0,300}Exception:[^\n]{0,1000}\n[ \t]*at\s+[\w.]+/,
  },
];

const DEBUG_MODE_MARKERS: {
  name: string;
  re: RegExp;
  critical?: boolean;
  /** Matched against stripProse's view: the page's markup and script. */
  markup?: boolean;
}[] = [
  {
    name: "Django",
    // The real page wraps "DEBUG = True" in <code>, which withoutExamples
    // removes, so the sentence is matched around the gap it leaves.
    re: /You're seeing this error because you have\s*(?:<code>DEBUG = True<\/code>)?\s*in your (?:Django )?settings file|DisallowedHost at \/|Django Version:\s*\d/,
  },
  {
    name: "Laravel",
    re: /Whoops,?\\?\s*looks like something went wrong|"exception":"Illuminate\\\\|Illuminate\\\\Foundation\\\\Application/,
  },
  {
    name: "Laravel",
    // The data of Ignition's page, and the frame of the older Whoops page.
    re: /"exception_class":"[^"]{1,200}"|class="Whoops container"/,
    markup: true,
  },
  {
    name: "Symfony",
    re: /<h1 class="logo">Symfony Exception<\/h1>/,
  },
  {
    name: "ASP.NET Core",
    re: /<h1>An unhandled exception occurred while processing the request\.<\/h1>/,
  },
  {
    name: "Ruby on Rails",
    re: /ActionController::RoutingError|app\/(?:controllers|models)\/[\w_]+\.rb:\d+:in/,
  },
  {
    name: "Flask/Werkzeug",
    // Its name and its "The debugger caught an exception" line are what a
    // page about the debugger quotes; its resource links and script are not.
    re: WERKZEUG_DEBUGGER_MARKUP,
    critical: true,
    markup: true,
  },
  {
    name: "ASP.NET",
    re: /Server Error in '\/' Application|A potentially dangerous Request\.(?:Form|QueryString) value was detected/,
  },
];

/**
 * The *nix patterns are written as directory segments that cannot contain a
 * slash, each bounded, behind a lookbehind on the leading literal.
 *
 * They used to be `[\w./-]*` runs, which include the slash and the dot the
 * pattern is looking for next, so a run could be split at every slash and
 * every dot before the extension failed to match. The /opt/ pattern had two
 * such runs back to back and was cubic: "/opt/" repeated took 52 ms at 1 KB,
 * 410 ms at 2 KB and 3.3 s at 4 KB, which puts a 256 KB page at days. The
 * other three were quadratic, about 20 s each at 256 KB. A segment class
 * without the slash leaves one way to read each directory, and the lookbehind
 * stops "/home/a/home/a" from starting again inside the path an earlier start
 * already read.
 */
const INTERNAL_PATH_PATTERNS: RegExp[] = [
  /[A-Za-z]:\\(?:Users|inetpub|Windows|Program Files(?: \(x86\))?)\\[\w \\.-]+/,
  /(?<![\w.-])\/(?:home|Users)\/[\w.-]{1,200}\/(?:[\w.-]{1,200}\/){0,40}[\w.-]{0,200}\.(?:js|ts|php|py|rb|java|log)\b/,
  // A file, the way an error or a log line prints one. A directory on its
  // own ("root /var/www/myapp/public;", "e.g., /var/www/html/app/...") is how
  // configuration guides are written; an error that leaks a path names the
  // file it failed in.
  /(?<![\w.-])\/var\/(?:www|log|lib)\/(?:[\w.-]{1,200}\/){0,40}[\w.-]{0,200}\.(?:php|js|ts|mjs|cjs|py|rb|java|go|cs|pl|cgi|jsp|aspx?|log|ini|conf|json|ya?ml)\b/,
  /(?<![\w.-])\/usr\/local\/(?:[\w.-]{1,200}\/){0,40}[\w.-]{0,200}\.(?:php|js|ts|mjs|cjs|py|rb|java|go|cs|pl|cgi|jsp|log|ini|conf|json|ya?ml)\b/,
  /(?<![\w.-])\/opt\/(?:[\w.-]{1,200}\/){1,40}[\w.-]{0,200}\.(?:php|js|ts|mjs|cjs|py|rb|java|go|cs|pl|cgi|jsp|log|ini|conf|json|ya?ml)\b/,
];

const INTERNAL_PATH_SEARCHES = INTERNAL_PATH_PATTERNS.map(
  (re) => new RegExp(re.source, "g"),
);

/** What an error or a trace prints right after the file it names. */
const LINE_MARKER =
  /^(?:<\/b>)?(?::\d|\(\d|"?,\s{0,3}line\s{1,3}\d|:line\s{1,3}\d|\s{1,3}on line\b)/i;

/**
 * Whether a path found at `index` in `text` is printed by the server rather
 * than written by an author. A sentence in a guide names files too ("such as
 * /var/log/php/error.log"), so in an HTML page's prose the path needs the line
 * number an error prints after it. Inside a tag, an HTML comment or a bare
 * <pre> it is output, and a body that is not HTML is all output.
 */
function isPrintedPath(
  text: string,
  lower: () => string,
  index: number,
  end: number,
): boolean {
  if (LINE_MARKER.test(text.slice(end, end + 40))) return true;
  if (text.lastIndexOf("<", index) > text.lastIndexOf(">", index)) return true;
  if (text.lastIndexOf("<!--", index) > text.lastIndexOf("-->", index))
    return true;
  return (
    lower().lastIndexOf("<pre", index) > lower().lastIndexOf("</pre", index)
  );
}

/**
 * Prose mentions judged per pattern before giving up on it. Each judgement
 * searches backwards through the page, so an unbounded run of them on a page
 * repeating one path would be quadratic.
 */
const MAX_PATH_CANDIDATES = 25;

export const disclosureChecks: PageCheck[] = [
  {
    id: "page-stack-trace-disclosed",
    title: "Application stack trace or interpreter error disclosed in response",
    category: "information-disclosure",
    severity: "medium",
    method: "body-pattern",
    confidence: 68,
    description:
      "The response body contains what looks like an unhandled application error or stack trace rather than a user-facing error page.",
    riskImpact:
      "Stack traces reveal internal file paths, function and class names, and sometimes library versions or query fragments, all of which shorten the work needed to find a way in.",
    explanation:
      "Matched against known stack-trace and interpreter-error formats (Node.js, Python, PHP, Java, .NET). A Node frame has to open a line the way a trace prints it, so one quoted in a sentence does not match. A page that discusses error handling in prose could coincidentally match one of these formats; verify the matched excerpt is a real error before treating this as confirmed.",
    fixSteps: [
      "Disable detailed/debug error output in the production environment configuration.",
      "Return a generic error page to users and log the full trace server-side only.",
    ],
    codeExamples: [],
    needs: ["body"],
    dedupeGroup: "stack-trace-in-response",
    run(ctx) {
      const haystack =
        withoutExamples(ctx.body) + "\n" + ctx.comments.join("\n");
      for (const { name, re } of STACK_TRACE_PATTERNS) {
        const m = haystack.match(re);
        if (m) {
          return {
            evidence: `A ${name}-style stack trace or interpreter error appears in the response.`,
            excerpts: [excerpt("stack trace", m[0])],
          };
        }
      }
      return null;
    },
  },

  {
    id: "page-debug-mode-enabled",
    title: "Framework debug or development error page exposed",
    category: "information-disclosure",
    severity: "high",
    method: "body-pattern",
    confidence: 72,
    description:
      "The response matches a known framework's debug-mode error page rather than a production error page.",
    riskImpact:
      "Debug error pages typically include the full stack trace, the offending source line, local variable values, and environment configuration; Werkzeug's interactive debugger in particular allows arbitrary code execution from the browser if reachable.",
    explanation:
      "Matched against known debug-page markers for Django, Laravel, Symfony, Rails, Flask/Werkzeug, and ASP.NET. Werkzeug's debugger is recognised by the resource links and script its page serves, not by its name, which any article about it contains. This confirms the page's shape, not that every request shows it: a scan only sees the one response fetched.",
    fixSteps: [
      "Set the framework's debug flag to false in production (DEBUG=False for Django, APP_DEBUG=false for Laravel, config.consider_all_requests_local = false for Rails).",
      "Confirm the Werkzeug interactive debugger is disabled or PIN-protected in any environment reachable from the internet.",
    ],
    codeExamples: [],
    needs: ["body"],
    run(ctx) {
      for (const { name, re, critical, markup } of DEBUG_MODE_MARKERS) {
        const text = markup ? stripProse(ctx.body) : withoutExamples(ctx.body);
        const m = text.match(re);
        if (m) {
          return {
            evidence: `Response matches ${name}'s debug/development error page.`,
            excerpts: [excerpt("debug page marker", m[0])],
            severity: critical ? "critical" : "high",
          };
        }
      }
      return null;
    },
  },

  {
    id: "page-internal-path-disclosed",
    title: "Internal filesystem path disclosed in response",
    category: "information-disclosure",
    severity: "low",
    method: "body-pattern",
    confidence: 55,
    description:
      "The response body contains what looks like an absolute filesystem path from the server or a developer's machine.",
    riskImpact:
      "Internal paths reveal the server's operating system, directory layout, and deployment user, and sometimes a developer's local username, all of which help target further probing.",
    explanation:
      "Matched against common absolute-path shapes for Windows, Linux home directories, and standard *nix service paths. In an HTML page the path has to be where the server prints it: with the line number an error gives after it, in a tag, an HTML comment or a bare <pre>. A file named in a sentence of a guide is not reported.",
    fixSteps: [
      "Disable verbose error output that echoes filesystem paths in production.",
      "If the path appears in a comment or example, confirm it is intentional documentation rather than a leftover debug artifact.",
    ],
    codeExamples: [],
    needs: ["body"],
    run(ctx) {
      const text = withoutExamples(ctx.body);
      let lowered: string | null = null;
      const lower = () => (lowered ??= text.toLowerCase());
      for (const re of INTERNAL_PATH_SEARCHES) {
        let seen = 0;
        for (const m of text.matchAll(re)) {
          if (++seen > MAX_PATH_CANDIDATES) break;
          const end = m.index + m[0].length;
          if (ctx.isHtml && !isPrintedPath(text, lower, m.index, end)) continue;
          return {
            evidence: "An absolute filesystem path is present in the response.",
            excerpts: [excerpt("path", m[0])],
          };
        }
      }
      return null;
    },
  },
];
