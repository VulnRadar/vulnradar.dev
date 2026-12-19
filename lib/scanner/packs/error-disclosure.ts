import { excerpt } from "../check-types";
import { stripTagElements } from "../checks/_tag-scan";
import type { CheckPack, PackPageCheck, PathProbeCheck } from "./types";

/**
 * Check pack: error pages that disclose internals.
 *
 * Every check here fires on text the framework itself printed (its own error
 * page, its own trace format, its own version line), never on the absence of a
 * sign. Nothing that already exists is repeated: Django, Laravel Whoops and
 * Ignition pages, Rails, Werkzeug, Express, the Go, Rust, Phoenix and Perl
 * pages, Ruby backtraces, the generic Node, Python, Java and PHP trace
 * formats, GraphQL and problem+json traces and the Next.js development build
 * are covered by checks-data/*.json and page-checks/disclosure.ts, and SQL
 * errors by sql-error-in-page. What follows is what those cannot report.
 */

/**
 * The body without the examples a page quotes, so a tutorial that shows one of
 * these pages does not read as one. <code>, <kbd> and <samp> come out; a bare
 * <pre> stays, because a real error page prints its trace there. ASP.NET's
 * yellow screen nests the other way round (<code><pre>) from every docs
 * generator (<pre><code>), so that one nesting is opened up first and its
 * trace is kept. Memoised on the body: every check below reads it.
 */
let lastBody: string | null = null;
let lastClean = "";
function clean(body: string): string {
  if (body !== lastBody) {
    lastClean = stripTagElements(
      body.replace(/<code>\s{0,20}<pre\b/gi, "<pre"),
      ["script", "style", "code", "kbd", "samp"],
    );
    lastBody = body;
  }
  return lastClean;
}

/** A path start that cannot begin again inside a path an earlier start already read. */
const PATH_START = String.raw`(?<![\w.\/-])(?:\/|[A-Za-z]:\\)`;

const REF_ERROR_HANDLING =
  "https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html";
const REF_CWE_209 = "https://cwe.mitre.org/data/definitions/209.html";

/** The pattern each check reads, exported so the tests can hold every one to linear time. */
export const ERROR_DISCLOSURE_PATTERNS = {
  whitelabel: /<h1>\s{0,10}Whitelabel Error Page\s{0,10}<\/h1>/i,
  whitelabelMapping: /no explicit mapping for \/error/i,
  whitelabelType: /unexpected error \(type=([^,)<]{1,80}), status=(\d{3})\)/i,
  tomcat:
    /<h3>\s{0,10}Apache Tomcat\/(\d{1,2}\.\d{1,2}\.\d{1,3}(?:-M\d{1,3})?)(?:\s{0,5}\([^)<]{1,60}\))?\s{0,10}<\/h3>/,
  tomcatStatus: /HTTP Status \d{3}/,
  jetty: /Powered by Jetty:\/\/\s{0,3}(\d{1,2}\.\d{1,2}\.\d{1,3}(?:\.v\d{8})?)/,
  jettyStatus: /HTTP ERROR \d{3}|<title>\s{0,5}Error \d{3}/,
  aspnetVersion:
    /Microsoft \.NET Framework Version:\s{0,3}(\d+(?:\.\d+){0,4})\s{0,3};\s{0,3}ASP\.NET Version:\s{0,3}(\d+(?:\.\d+){0,4})/,
  xdebugTable: /<table\s[^>]{0,200}\bclass=['"]xdebug-error\b/i,
  xdebugMessage:
    /\b(Warning|Notice|Fatal error|Deprecated|Parse error|Strict Standards|Error|Exception):[^<]{1,200}?\bin\s{1,3}([^\s<]{1,300}\.php)/,
  ciBlock:
    /<h4>\s{0,20}(A PHP Error was encountered|An uncaught Exception was encountered)\s{0,20}<\/h4>\s{0,40}<p>\s{0,20}(?:Severity|Type):/,
  ciFilename: /<p>\s{0,20}Filename:\s{0,5}([^<]{1,300})<\/p>/,
  ciLine: /<p>\s{0,20}Line Number:\s{0,5}(\d{1,6})<\/p>/,
  phpFrame: new RegExp(
    String.raw`#0\s{1,6}${PATH_START}[^\s()<>]{1,300}\.php\(\d{1,6}\):\s{1,3}[\w\\]{1,200}`,
  ),
  phpFrames: new RegExp(
    String.raw`#\d{1,3}\s{1,6}${PATH_START}[^\s()<>]{1,300}\.php\(\d{1,6}\):`,
    "g",
  ),
  phpStringArg: /\w\(\s{0,3}'[^'\n]{1,200}'/,
  dotnetFrame:
    /(?<![\w.<>`$+,[\]&;])[\w.<>`$+,[\]&;]{1,300}\([^)\n]{0,300}\)\s{1,3}in\s{1,3}(?:[A-Za-z]:\\{1,2}|\/)[^\n"<>]{1,300}?\.(?:cs|vb|fs):(?:line\s{1,3})?\d{1,6}/g,
  containerNode:
    /(?:\(|\bat\s{1,3})(?:file:\/\/)?(\/(?:app|usr\/src\/app|var\/task|var\/runtime|workspace|srv|code|home\/node\/app|home\/site\/wwwroot|vercel\/path0|opt\/render\/project\/src))\/[^\s()<>"']{1,300}\.(?:[cm]?[jt]s|[jt]sx):\d{1,6}:\d{1,6}/,
  containerPython:
    /File "(\/(?:app|usr\/src\/app|var\/task|var\/runtime|workspace|srv|code|home\/site\/wwwroot|opt\/render\/project\/src))\/[^"\n]{1,300}\.py", line \d{1,6}/,
  cfHeading: /Error Occurred While Processing Request/,
  cfLocation:
    /The error occurred in\s{0,5}(?:<[^>]{0,80}>\s{0,5}){0,3}([^<\n]{1,300}?\.cf[mc]):\s{0,3}line\s{1,3}(\d{1,6})/,
  aspHeading:
    /Microsoft (VBScript|JScript) (runtime|compilation)(?:\s|<[^>]{0,80}>){1,12}error(?:\s|<[^>]{0,80}>){1,12}(?:'|&#39;|&#x27;)(800[0-9a-fA-F]{5})/,
  aspLocation:
    /(?<![\w./%-])(\/[\w./%-]{1,200}\.asp)(?:<[^>]{0,80}>|\s){0,6},\s{0,3}line\s{1,3}(\d{1,6})/,
  iisHeading: /<h[2-5]>\s{0,5}Detailed Error Information:?\s{0,5}<\/h[2-5]>/i,
  iisPath:
    /<th>\s{0,5}Physical Path\s{0,5}<\/th>\s{0,5}<td>(?:\s|&nbsp;){0,40}([^<]{1,300})<\/td>/i,
  iisError:
    /<h[23]>\s{0,5}HTTP Error (\d{3}(?:\.\d{1,3})?)\s{0,3}-\s{0,3}([^<]{1,80})<\/h[23]>/i,
  starletteTitle: /<title>\s{0,5}Starlette Debugger\s{0,5}<\/title>/,
  starletteTrace: /class="traceback-container"/,
  starletteError: /<h2>([^<]{1,200})<\/h2>/,
  strutsHeading:
    /<(?:title|h1|h2)>\s{0,5}Struts Problem Report\s{0,5}<\/(?:title|h1|h2)>/,
  strutsBody: /Struts has detected an unhandled exception/,
  elmah: /Error Log for/,
  elmahVersion: /ELMAH(?:<\/a>)?,\s{0,3}version\s{1,3}(\d+(?:\.\d+){0,4})/,
  traceHeading: /Application Trace/,
  traceBody: /Requests to this Application/,
} as const;

const P = ERROR_DISCLOSURE_PATTERNS;

/** Every page check here reads the body and runs on whatever response the site gave, error pages included. */
const BASE: Pick<
  PackPageCheck,
  "category" | "method" | "needs" | "owasp" | "evidenceClass"
> = {
  category: "information-disclosure",
  method: "body-pattern",
  needs: ["body"],
  owasp: "A05:2021",
  evidenceClass: "inferred",
};

const example = (label: string, language: string, code: string) => ({
  label,
  language,
  code,
});

const whitelabel: PackPageCheck = {
  ...BASE,
  id: "spring-whitelabel-error-page",
  title: "Spring Boot's default error page is served",
  severity: "info",
  confidence: 78,
  cwe: "CWE-200",
  evidenceNote:
    "The page is Spring Boot's own Whitelabel template, which names the framework.",
  seoDescription:
    "The site answered with Spring Boot's Whitelabel error page, which tells anyone who requests a bad URL what the backend runs on.",
  description:
    "The response is the Whitelabel Error Page that Spring Boot prints when the application has no error view of its own.",
  riskImpact:
    "The page names the framework and shows the status the server hit. It gives no way in by itself, but it replaces guessing the stack with a fact, and it shows nobody wrote an error page for this app.",
  explanation:
    "Spring Boot's BasicErrorController renders this template when no view named error exists, and the sentence about /error not being mapped is part of it. The check needs both the heading and that sentence in the page, with quoted examples removed, so a tutorial that shows the page does not match. It is info because it only identifies the framework. A Whitelabel page that also carries a stack trace is also reported by the stack trace checks.",
  fixSteps: [
    "Add an error view (templates/error.html or static/error/404.html) so the framework's own page is never shown.",
    "Set server.error.whitelabel.enabled=false to turn the template off.",
    "Keep server.error.include-stacktrace=never and server.error.include-message=never in production.",
  ],
  codeExamples: [
    example(
      "application.properties",
      "properties",
      `server.error.whitelabel.enabled=false
server.error.include-stacktrace=never
server.error.include-message=never`,
    ),
  ],
  references: [
    "https://docs.spring.io/spring-boot/docs/current/reference/html/web.html#web.servlet.spring-mvc.error-handling",
    REF_ERROR_HANDLING,
  ],
  run(ctx) {
    const body = clean(ctx.body);
    const heading = P.whitelabel.exec(body);
    if (!heading || !P.whitelabelMapping.test(body)) return null;
    const type = P.whitelabelType.exec(body);
    return {
      evidence: type
        ? `Spring Boot's Whitelabel error page is served (status ${type[2]}, ${type[1]}).`
        : "Spring Boot's Whitelabel error page is served.",
      excerpts: [excerpt("Whitelabel heading", heading[0])],
    };
  },
};

const tomcat: PackPageCheck = {
  ...BASE,
  id: "tomcat-error-page-version",
  title: "Tomcat error page prints the server version",
  severity: "low",
  confidence: 78,
  cwe: "CWE-200",
  evidenceNote:
    "The version is printed in the footer of the error page the server returned.",
  seoDescription:
    "Tomcat's default error page ends with Apache Tomcat and its exact version, which lets anyone look up the CVEs that apply to it.",
  description:
    "The response is Tomcat's default HTTP Status report and its footer names the exact Apache Tomcat version.",
  riskImpact:
    "An exact version turns a search for known Tomcat vulnerabilities into a lookup, and a header that was removed from responses is still printed here.",
  explanation:
    "Tomcat's ErrorReportValve ends its error pages with the product and version unless showServerInfo is false. The check needs an HTTP Status heading and the footer line together, so a page that only mentions Tomcat does not match. It is low, like the nginx, Apache and IIS 404 version checks, because the version helps an attacker choose an exploit but is not one. A CVE is only reported by the software inventory when it correlates the exact version; this check does not claim one.",
  fixSteps: [
    'Set showServerInfo="false" on the ErrorReportValve in server.xml.',
    'Set showReport="false" as well, so the report body is not printed.',
    "Serve your own error pages for 4xx and 5xx from web.xml.",
  ],
  codeExamples: [
    example(
      "server.xml",
      "xml",
      `<Host name="localhost" appBase="webapps">
  <Valve className="org.apache.catalina.valves.ErrorReportValve"
         showReport="false" showServerInfo="false" />
</Host>`,
    ),
  ],
  references: [
    "https://tomcat.apache.org/tomcat-9.0-doc/config/valve.html#Error_Report_Valve",
    REF_ERROR_HANDLING,
  ],
  run(ctx) {
    const body = clean(ctx.body);
    const footer = P.tomcat.exec(body);
    if (!footer || !P.tomcatStatus.test(body)) return null;
    return {
      evidence: `A Tomcat error page names Apache Tomcat ${footer[1]}.`,
      excerpts: [excerpt("error page footer", footer[0])],
    };
  },
};

const jetty: PackPageCheck = {
  ...BASE,
  id: "jetty-error-page-version",
  title: "Jetty error page prints the server version",
  severity: "low",
  confidence: 78,
  cwe: "CWE-200",
  evidenceNote:
    "The version is printed in the footer of the error page the server returned.",
  seoDescription:
    "Jetty's default error page ends with Powered by Jetty and its exact version, so anyone can look up the CVEs for that build.",
  description:
    "The response is Jetty's default error page and its footer names the exact Jetty version.",
  riskImpact:
    "An exact Jetty version turns a search for known vulnerabilities into a lookup, even when the Server header has been removed.",
  explanation:
    "Jetty's ErrorHandler prints a Powered by Jetty:// line with the version at the bottom of its default page. The check needs an HTTP ERROR heading or an Error title and that line together. It is low for the same reason the Tomcat, nginx, Apache and IIS error-page version checks are: the version helps choose an exploit but is not one.",
  fixSteps: [
    "Set the ErrorHandler's showServlet and show-stacks off and add your own error pages.",
    "In Jetty's start.ini set jetty.httpConfig.sendServerVersion=false.",
    "Serve a custom error page for 4xx and 5xx from the reverse proxy in front of Jetty.",
  ],
  codeExamples: [
    example(
      "start.ini",
      "ini",
      `jetty.httpConfig.sendServerVersion=false
jetty.httpConfig.sendXPoweredBy=false`,
    ),
  ],
  references: ["https://jetty.org/docs/", REF_ERROR_HANDLING],
  run(ctx) {
    const body = clean(ctx.body);
    const footer = P.jetty.exec(body);
    if (!footer || !P.jettyStatus.test(body)) return null;
    return {
      evidence: `A Jetty error page names Jetty ${footer[1]}.`,
      excerpts: [excerpt("error page footer", footer[0])],
    };
  },
};

const aspnetVersion: PackPageCheck = {
  ...BASE,
  id: "aspnet-error-page-version-line",
  title: "ASP.NET error page prints the .NET and ASP.NET versions",
  severity: "low",
  confidence: 78,
  cwe: "CWE-209",
  evidenceNote:
    "The versions are printed on the Version Information line of the error page itself.",
  seoDescription:
    "An ASP.NET error page prints the exact .NET Framework and ASP.NET versions, which maps straight to the patches the server is missing.",
  description:
    "The response carries ASP.NET's Version Information line with the exact .NET Framework and ASP.NET build numbers.",
  riskImpact:
    "Exact build numbers show which cumulative update the server has, so an attacker can tell which .NET and ASP.NET fixes are missing.",
  explanation:
    "The yellow screen of death ends with a Version Information line that no setting trims; it only goes away when customErrors stops the page being rendered. This check reports that line, which the yellow-screen check does not: that one says the page is the unhandled exception page, this one says which builds it names. They fire together on the same page for different reasons, and fixing customErrors clears both. The line is matched inside the page text with quoted examples removed.",
  fixSteps: [
    'Set customErrors mode="RemoteOnly" or "On" in web.config so remote visitors get a generic page.',
    "Add a defaultRedirect error page.",
    'Remove the X-AspNet-Version header with enableVersionHeader="false".',
  ],
  codeExamples: [
    example(
      "web.config",
      "xml",
      `<system.web>
  <customErrors mode="RemoteOnly" defaultRedirect="~/error.html" />
  <httpRuntime enableVersionHeader="false" />
</system.web>`,
    ),
  ],
  references: [
    "https://learn.microsoft.com/en-us/dotnet/api/system.web.configuration.customerrorssection",
    REF_CWE_209,
  ],
  run(ctx) {
    const m = P.aspnetVersion.exec(clean(ctx.body));
    if (!m) return null;
    return {
      evidence: `The error page prints .NET Framework ${m[1]} and ASP.NET ${m[2]}.`,
      excerpts: [excerpt("version line", m[0])],
    };
  },
};

const xdebug: PackPageCheck = {
  ...BASE,
  id: "xdebug-error-table",
  title: "Xdebug's error table with call stack is shown to visitors",
  severity: "medium",
  confidence: 78,
  cwe: "CWE-489",
  evidenceNote:
    "The page contains the table Xdebug draws around a PHP error, which only a server with Xdebug loaded produces.",
  seoDescription:
    "A PHP error was rendered by Xdebug, which means a debugger extension is loaded on a public server and prints file paths and call stacks.",
  description:
    "The response contains the xdebug-error table that Xdebug wraps around a PHP warning, notice or fatal error, with the file path in its first row.",
  riskImpact:
    "The table gives the script path and line, and usually a call stack of file names and function calls. It also shows that Xdebug, a development extension that can be driven remotely, is loaded on a reachable server.",
  explanation:
    "Xdebug replaces PHP's one-line error with an HTML table (class xdebug-error) when html_errors is on. Production servers do not load Xdebug, so the table is a sign of a development image in production. The check needs the table's class and a PHP file path in the message, so a page that only discusses Xdebug does not match. It reports the page, not whether the debug port is open, which this scan does not test.",
  fixSteps: [
    "Do not install Xdebug in the production image; load it only in the development build.",
    "Set display_errors=Off and log_errors=On in the production php.ini.",
    "Set xdebug.mode=off wherever the extension has to stay loaded.",
  ],
  codeExamples: [
    example(
      "php.ini (production)",
      "ini",
      `display_errors = Off
log_errors = On
html_errors = Off
zend.exception_ignore_args = On`,
    ),
  ],
  references: [
    "https://xdebug.org/docs/display",
    "https://www.php.net/manual/en/errorfunc.configuration.php#ini.display-errors",
    REF_CWE_209,
  ],
  run(ctx) {
    const body = clean(ctx.body);
    const table = P.xdebugTable.exec(body);
    if (!table) return null;
    const message = P.xdebugMessage.exec(
      body.slice(table.index, table.index + 1500),
    );
    if (!message) return null;
    return {
      evidence: `Xdebug printed a ${message[1]} with the path ${message[2]}.`,
      excerpts: [excerpt("Xdebug error", message[0])],
    };
  },
};

const codeigniter: PackPageCheck = {
  ...BASE,
  id: "codeigniter-php-error-block",
  title: "CodeIgniter prints its PHP error block with file and line",
  severity: "medium",
  confidence: 78,
  cwe: "CWE-209",
  evidenceNote:
    "The page has CodeIgniter's own error block with its Severity or Type, Message, Filename and Line Number rows.",
  seoDescription:
    "CodeIgniter printed A PHP Error was encountered with the file and line, which shows its ENVIRONMENT is still set to development.",
  description:
    "The response contains CodeIgniter's A PHP Error was encountered or An uncaught Exception was encountered block, with the script file name and line number.",
  riskImpact:
    "The block names the file and line that failed and, for an uncaught exception, a backtrace. That shortens the work of finding which input reached which code.",
  explanation:
    "CodeIgniter 3 prints these blocks only when ENVIRONMENT is development or testing (or error_reporting is raised), so the page is a sign of the wrong environment on a public server. The check matches the heading followed by the Severity or Type row, which a page that quotes the heading in prose does not have, and reads the Filename and Line Number rows when they are there.",
  fixSteps: [
    "Set the ENVIRONMENT constant to production in index.php, or from the server's CI_ENV variable.",
    "Keep display_errors off in php.ini and log errors to a file.",
    "Add a custom error_404 and error_php view so a user never sees the block.",
  ],
  codeExamples: [
    example(
      "index.php",
      "php",
      `define('ENVIRONMENT', isset($_SERVER['CI_ENV']) ? $_SERVER['CI_ENV'] : 'production');`,
    ),
  ],
  references: [
    "https://codeigniter.com/userguide3/general/environments.html",
    "https://codeigniter.com/userguide3/general/errors.html",
    REF_CWE_209,
  ],
  run(ctx) {
    const body = clean(ctx.body);
    const block = P.ciBlock.exec(body);
    if (!block) return null;
    const after = body.slice(block.index, block.index + 3000);
    const file = P.ciFilename.exec(after);
    const line = P.ciLine.exec(after);
    return {
      evidence: file
        ? `CodeIgniter printed "${block[1]}" naming ${file[1].trim()}${line ? ` line ${line[1]}` : ""}.`
        : `CodeIgniter printed "${block[1]}".`,
      excerpts: [excerpt("error block", block[0])],
    };
  },
};

const phpTrace: PackPageCheck = {
  ...BASE,
  id: "php-exception-trace-with-frames",
  title: "PHP exception backtrace with file paths and call arguments",
  severity: "medium",
  confidence: 70,
  cwe: "CWE-209",
  evidenceNote:
    "The page has numbered PHP backtrace frames, each with a file path, a line number and the call made.",
  seoDescription:
    "A PHP exception backtrace with file paths, line numbers and call arguments is in the response, which can include values passed to constructors.",
  description:
    "The response contains a numbered PHP backtrace (#0, #1 and so on) whose frames name a file, a line and the function called.",
  riskImpact:
    "Frames list the application's file layout and the order code ran in. When zend.exception_ignore_args is off, the calls also print their arguments, which can hold a connection string, a user name or a token.",
  explanation:
    "PHP prints this form for an uncaught exception when display_errors is on. The older PHP error check reports a fatal error line with a file; this one reads the frames, which it needs to say how many files are named and whether any call shows a quoted argument. It needs a first frame with a path and line, then a second frame or the {main} line, so a lone mention of # 0 does not match. A secret is not claimed: the evidence says only that a quoted argument is present.",
  fixSteps: [
    "Set display_errors=Off in production and log to a file instead.",
    "Set zend.exception_ignore_args=On so that backtraces never carry argument values.",
    "Register an exception handler that returns a generic 500 page.",
  ],
  codeExamples: [
    example(
      "php.ini (production)",
      "ini",
      `display_errors = Off
log_errors = On
zend.exception_ignore_args = On`,
    ),
  ],
  references: [
    "https://www.php.net/manual/en/ini.core.php#ini.zend.exception-ignore-args",
    "https://www.php.net/manual/en/errorfunc.configuration.php#ini.display-errors",
    REF_CWE_209,
  ],
  run(ctx) {
    const body = clean(ctx.body);
    const first = P.phpFrame.exec(body);
    if (!first) return null;
    const trace = body.slice(first.index, first.index + 6000);
    if (!/#1\s|\{main\}/.test(trace)) return null;
    const frames = [...trace.matchAll(P.phpFrames)].length;
    const args = P.phpStringArg.test(trace);
    return {
      evidence: `A PHP backtrace names ${frames} file frames${args ? " and at least one call prints a quoted argument" : ""}.`,
      excerpts: [excerpt("backtrace", first[0])],
    };
  },
};

const dotnetTrace: PackPageCheck = {
  ...BASE,
  id: "dotnet-stack-trace-source-lines",
  title: ".NET stack trace names source files and line numbers",
  severity: "medium",
  confidence: 72,
  cwe: "CWE-209",
  evidenceNote:
    "A stack frame ends in a source file and a line number, which only a build with debug symbols prints.",
  seoDescription:
    "A .NET stack trace in the response names the build machine's source files and line numbers, which reveals paths and that PDB files shipped.",
  description:
    "The response contains a .NET stack frame of the form at Namespace.Class.Method() in a source file.cs:line N, in HTML, JSON or plain text.",
  riskImpact:
    "The frame gives the developer's or build server's directory layout, the source file names and the line that failed, which also shows the deployment shipped debug symbols.",
  explanation:
    "The in file:line part is only added when a PDB sits beside the assembly. The older .NET trace pattern needs a System exception name followed by a new line, so it misses a trace that is escaped inside a JSON string, which is how ASP.NET Web API error bodies carry it. This check reads the frame itself, with or without a leading at, so the yellow screen's frames and a JSON trace both match. Yellow-screen pages put the trace in code and pre elements; quoted examples in code inside pre are removed, so a tutorial does not match.",
  fixSteps: [
    "Return a generic error body from production: app.UseExceptionHandler and ProblemDetails without the exception text.",
    "Do not serialise Exception.ToString() or StackTrace into a response.",
    "Publish without PDB files, or keep them out of the deployed folder.",
  ],
  codeExamples: [
    example(
      "Program.cs",
      "csharp",
      `if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/error");
}`,
    ),
  ],
  references: [
    "https://learn.microsoft.com/en-us/aspnet/core/fundamentals/error-handling",
    REF_ERROR_HANDLING,
  ],
  run(ctx) {
    const frames: string[] = [];
    for (const m of clean(ctx.body).matchAll(P.dotnetFrame)) {
      frames.push(m[0]);
      if (frames.length === 50) break;
    }
    if (frames.length === 0) return null;
    return {
      evidence: `A .NET stack trace carries ${frames.length === 50 ? "at least 50" : frames.length} frame${frames.length === 1 ? "" : "s"} with a source file and line number.`,
      excerpts: [excerpt("stack frame", frames[0])],
    };
  },
};

const ROOT_LABELS: Record<string, string> = {
  "/var/task": "the AWS Lambda code directory",
  "/var/runtime": "the AWS Lambda runtime directory",
  "/home/site/wwwroot": "the Azure App Service web root",
  "/vercel/path0": "a Vercel build directory",
  "/opt/render/project/src": "a Render service directory",
  "/workspace": "a buildpack or cloud workspace",
  "/usr/src/app": "a container image's app folder",
};

const containerPath: PackPageCheck = {
  ...BASE,
  id: "stack-frame-container-path",
  title: "Stack trace shows where the app is deployed",
  severity: "low",
  confidence: 70,
  cwe: "CWE-209",
  evidenceNote:
    "A stack frame in the response has an absolute path under a directory that container and serverless platforms use.",
  seoDescription:
    "A stack frame in the response names a path such as /app or /var/task, which shows the hosting platform and how the build is laid out.",
  description:
    "The response contains a Node or Python stack frame whose file sits under a deployment root such as /app, /usr/src/app, /var/task or /home/site/wwwroot.",
  riskImpact:
    "The root names the hosting platform (a container, Lambda, Azure App Service, Vercel or Render) and the layout of the build, which tells an attacker which metadata services and default paths to try.",
  explanation:
    'The internal-path check covers /home, /var/www, /usr/local and /opt, so frames under /app and the serverless roots were not reported at all. This reports the deployment root a frame prints. A frame is required (at (/app/x.js:1:2) for Node, File "/app/x.py", line 4 for Python), not a bare path, so a configuration guide that mentions /app does not match. It shares its cause with the stack trace checks and fixing that clears it.',
  fixSteps: [
    "Return a generic error page in production and log the trace server-side.",
    "In Node, do not send err.stack in a response; in Python, turn off the framework's debug mode.",
    "Use source-map-support output only in your own logs.",
  ],
  codeExamples: [
    example(
      "server.js (Express)",
      "javascript",
      `app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).type("text/plain").send("Something went wrong.");
});`,
    ),
  ],
  references: [REF_ERROR_HANDLING, REF_CWE_209],
  run(ctx) {
    const body = clean(ctx.body);
    const m = P.containerNode.exec(body) ?? P.containerPython.exec(body);
    if (!m) return null;
    const label = ROOT_LABELS[m[1]!] ?? "a container's app folder";
    return {
      evidence: `A stack frame names the deployment root ${m[1]}, ${label}.`,
      excerpts: [excerpt("stack frame", m[0])],
    };
  },
};

const coldfusion: PackPageCheck = {
  ...BASE,
  id: "coldfusion-error-page",
  title: "ColdFusion error page names the template and line",
  severity: "medium",
  confidence: 78,
  cwe: "CWE-209",
  evidenceNote:
    "The page has ColdFusion's own error heading and a line giving the .cfm or .cfc file and line number.",
  seoDescription:
    "ColdFusion printed Error Occurred While Processing Request with the template path and line, which means robust exception output is on.",
  description:
    "The response contains ColdFusion's Error Occurred While Processing Request page, including a line that names the .cfm or .cfc file and the line it failed on.",
  riskImpact:
    "The page gives the server's absolute web root, the template that failed and usually the failing source lines and the query or expression, which helps target the next request.",
  explanation:
    "ColdFusion prints this page when no site-wide error handler is set. The check needs the heading and the The error occurred in line with a .cfm or .cfc path and a line number, which is what separates the real page from a document about it.",
  fixSteps: [
    "Set a site-wide error template in the ColdFusion Administrator (Server Settings, Settings).",
    "Turn off robust exception information outside development.",
    "Add cferror to Application.cfc or onError to handle exceptions yourself.",
  ],
  codeExamples: [
    example(
      "Application.cfc",
      "cfm",
      `component {
  function onError(exception, eventName) {
    writeLog(file="app-errors", text=exception.message);
    cfheader(statuscode=500);
    writeOutput("Something went wrong.");
  }
}`,
    ),
  ],
  references: [
    "https://helpx.adobe.com/coldfusion/developing-applications/developing-cfml-applications/handling-errors.html",
    REF_CWE_209,
  ],
  run(ctx) {
    const body = clean(ctx.body);
    if (!P.cfHeading.test(body)) return null;
    const m = P.cfLocation.exec(body);
    if (!m) return null;
    return {
      evidence: `ColdFusion's error page names ${m[1]!.trim()} line ${m[2]}.`,
      excerpts: [excerpt("error location", m[0])],
    };
  },
};

const classicAsp: PackPageCheck = {
  ...BASE,
  id: "classic-asp-script-error",
  title: "Classic ASP prints a script error with file and line",
  severity: "medium",
  confidence: 78,
  cwe: "CWE-209",
  evidenceNote:
    "The page has a Microsoft VBScript or JScript error with its hexadecimal code, followed by an .asp path and a line number.",
  seoDescription:
    "A Microsoft VBScript or JScript error with an .asp file and line number was sent to the browser, so IIS is set to show script errors.",
  description:
    "The response contains a Microsoft VBScript or JScript runtime or compilation error with its 800xxxxx code, then the .asp file and the line number.",
  riskImpact:
    "The error names the script's path under the site and the line that failed, and its text often quotes the variable or call involved, which helps work out what input reaches that code.",
  explanation:
    "IIS sends script errors to the browser when the ASP property scriptErrorSentToBrowser is true, the default on older installs. The check needs the error heading with its code and an .asp path and line close behind it. Database provider errors that follow the same format are left to the SQL error check.",
  fixSteps: [
    "Set scriptErrorSentToBrowser to false in the IIS ASP settings.",
    "Set a custom 500.100 error page for ASP errors.",
    "Log script errors to the IIS log instead of to the visitor.",
  ],
  codeExamples: [
    example(
      "applicationHost.config",
      "xml",
      `<system.webServer>
  <asp scriptErrorSentToBrowser="false" />
</system.webServer>`,
    ),
  ],
  references: [
    "https://learn.microsoft.com/en-us/iis/configuration/system.webserver/asp/",
    REF_CWE_209,
  ],
  run(ctx) {
    const body = clean(ctx.body);
    const head = P.aspHeading.exec(body);
    if (!head) return null;
    const loc = P.aspLocation.exec(body.slice(head.index, head.index + 800));
    if (!loc) return null;
    return {
      evidence: `A ${head[1]} ${head[2]} error (${head[3]}) names ${loc[1]} line ${loc[2]}.`,
      excerpts: [excerpt("script error", head[0])],
    };
  },
};

const iisDetailed: PackPageCheck = {
  ...BASE,
  id: "iis-detailed-error-page",
  title: "IIS detailed error page with the physical path",
  severity: "medium",
  confidence: 78,
  cwe: "CWE-209",
  evidenceNote:
    "The page has IIS's Detailed Error Information table, including the Physical Path row.",
  seoDescription:
    "IIS returned its Detailed Error Information table with the physical path, module and handler, so errorMode is not set to custom.",
  description:
    "The response is an IIS detailed error: the Detailed Error Information table with module, handler, requested URL and the physical path on disk.",
  riskImpact:
    "The table gives the site's folder on the server, the handler and module that failed, the error code and, for configuration errors, a snippet of web.config.",
  explanation:
    "IIS sends this table only to local requests by default (DetailedLocalOnly), so a remote visitor seeing it means errorMode is Detailed or a reverse proxy makes requests look local. The check needs the Detailed Error Information heading and the Physical Path row. A page that describes IIS errors does not contain the table.",
  fixSteps: [
    "Set httpErrors errorMode to Custom (or DetailedLocalOnly) in web.config.",
    "Serve your own pages for 404 and 500 with httpErrors error entries.",
    "Check that a proxy does not forward requests from 127.0.0.1.",
  ],
  codeExamples: [
    example(
      "web.config",
      "xml",
      `<system.webServer>
  <httpErrors errorMode="Custom" existingResponse="Replace">
    <error statusCode="404" path="/404.html" responseMode="ExecuteURL" />
  </httpErrors>
</system.webServer>`,
    ),
  ],
  references: [
    "https://learn.microsoft.com/en-us/iis/configuration/system.webserver/httperrors/",
    REF_CWE_209,
  ],
  run(ctx) {
    const body = clean(ctx.body);
    const heading = P.iisHeading.exec(body);
    if (!heading) return null;
    const path = P.iisPath.exec(
      body.slice(heading.index, heading.index + 4000),
    );
    if (!path) return null;
    const error = P.iisError.exec(body);
    return {
      evidence: error
        ? `IIS printed HTTP Error ${error[1]} and the physical path ${path[1]!.trim()}.`
        : `IIS printed the physical path ${path[1]!.trim()}.`,
      excerpts: [excerpt("physical path", path[0])],
    };
  },
};

const starlette: PackPageCheck = {
  ...BASE,
  id: "starlette-debug-page",
  title: "Starlette debug traceback page",
  severity: "medium",
  confidence: 78,
  cwe: "CWE-489",
  evidenceNote:
    "The page is titled Starlette Debugger and has its traceback container, which only debug mode renders.",
  seoDescription:
    "Starlette or FastAPI is running with debug on and returned its traceback page with source lines to a visitor.",
  description:
    "The response is the Starlette Debugger page that Starlette and FastAPI render for an unhandled exception when debug=True.",
  riskImpact:
    "The page prints the full traceback with source code around each frame and file paths, so a visitor can read the code near the failing line.",
  explanation:
    "ServerErrorMiddleware renders this template only when the app is created with debug=True; otherwise it returns a plain Internal Server Error. The check needs the Starlette Debugger title and the traceback container together. It does not say whether an interactive console is exposed, because Starlette has none.",
  fixSteps: [
    "Create the app with debug=False in production, and do not read the flag from a default that is True.",
    "Run uvicorn without --reload outside development.",
    "Add an exception handler that returns a fixed 500 response and logs the traceback.",
  ],
  codeExamples: [
    example(
      "main.py",
      "python",
      `app = FastAPI(debug=False)

@app.exception_handler(Exception)
async def handle(request, exc):
    logger.exception("unhandled error")
    return JSONResponse({"detail": "Internal Server Error"}, status_code=500)`,
    ),
  ],
  references: ["https://www.starlette.io/exceptions/", REF_ERROR_HANDLING],
  run(ctx) {
    const body = clean(ctx.body);
    const title = P.starletteTitle.exec(body);
    if (!title || !P.starletteTrace.test(body)) return null;
    const error = P.starletteError.exec(body);
    return {
      evidence: error
        ? `Starlette's debug page is served for the error "${error[1]!.trim()}".`
        : "Starlette's debug page is served.",
      excerpts: [excerpt("page title", title[0])],
    };
  },
};

const struts: PackPageCheck = {
  ...BASE,
  id: "struts-problem-report",
  title: "Struts problem report page from development mode",
  severity: "medium",
  confidence: 78,
  cwe: "CWE-489",
  evidenceNote:
    "The page is Struts's own Problem Report, which Struts renders only in development mode.",
  seoDescription:
    "Apache Struts returned its Problem Report page with the exception and source location, which means struts.devMode is on.",
  description:
    "The response is the Struts Problem Report that Apache Struts 2 shows for an unhandled exception or a missing action when struts.devMode is true.",
  riskImpact:
    "The report gives the exception, the file and line and the stack trace. Development mode also relaxes checks and enables debug tools, so it should never face visitors.",
  explanation:
    "Struts renders Struts Problem Report only in devMode, which is meant for development. The check needs the report heading and the sentence Struts has detected an unhandled exception, so a page about Struts does not match. It does not test any debug feature; that would need a request with a parameter, which this scan does not send.",
  fixSteps: [
    "Set struts.devMode=false in struts.xml or struts.properties for production.",
    "Add global exception mappings that point at a plain error page.",
    "Keep Struts patched; a development-mode page is a hint to look at the rest of the setup.",
  ],
  codeExamples: [
    example(
      "struts.xml",
      "xml",
      `<struts>
  <constant name="struts.devMode" value="false" />
</struts>`,
    ),
  ],
  references: [
    "https://struts.apache.org/core-developers/development-mode.html",
    REF_ERROR_HANDLING,
  ],
  run(ctx) {
    const body = clean(ctx.body);
    const heading = P.strutsHeading.exec(body);
    if (!heading || !P.strutsBody.test(body)) return null;
    return {
      evidence: "Struts's development-mode Problem Report is served.",
      excerpts: [excerpt("report heading", heading[0])],
    };
  },
};

const PROBE_BASE: Pick<
  PathProbeCheck,
  "category" | "method" | "owasp" | "evidenceClass"
> = {
  category: "information-disclosure",
  method: "GET",
  owasp: "A05:2021",
  evidenceClass: "observed",
};

const ignition: PathProbeCheck = {
  ...PROBE_BASE,
  id: "laravel-ignition-health-check",
  title: "Laravel Ignition routes are reachable in production",
  severity: "medium",
  cwe: "CWE-489",
  scanTier: "quick",
  paths: ["/_ignition/health-check"],
  evidenceNote:
    "The scanner requested the Ignition health-check route and it answered with Ignition's own can_execute_commands field.",
  seoDescription:
    "The /_ignition/health-check route answers, so Laravel Ignition is registered on a public server, the surface of CVE-2021-3129.",
  description:
    "The /_ignition/health-check route answered with JSON that holds Ignition's can_execute_commands field, so Ignition's debug routes are registered on this server.",
  riskImpact:
    "Ignition registers routes that can run solutions and write files. Versions before 2.5.2 allowed remote code execution through them (CVE-2021-3129). When the field reads true the server itself says commands can run, and the finding is raised to high.",
  explanation:
    "The route only exists while Ignition's routes are registered, which Laravel does when APP_DEBUG is on. The check reads the JSON the route returns and needs the boolean field, so a catch-all page that returns 200 is not enough, and an answer that matches the site's not-found page is dropped by the runner before it gets here. It does not call the execute route, which would be a write. The finding is medium when the field is false and high when it is true.",
  fixSteps: [
    "Set APP_DEBUG=false in the production environment and clear the config cache.",
    "Remove spatie/laravel-ignition and facade/ignition from the production install (composer install --no-dev).",
    "Update Ignition to 2.5.2 or later wherever it is still installed.",
  ],
  codeExamples: [
    example(
      ".env (production)",
      "ini",
      `APP_ENV=production
APP_DEBUG=false`,
    ),
  ],
  references: [
    "https://laravel.com/docs/12.x/configuration#debug-mode",
    "https://nvd.nist.gov/vuln/detail/CVE-2021-3129",
    "https://github.com/spatie/laravel-ignition",
  ],
  verify(response) {
    if (response.status !== 200) return null;
    let json: unknown;
    try {
      json = JSON.parse(response.body);
    } catch {
      return null;
    }
    if (!json || typeof json !== "object") return null;
    const can = (json as Record<string, unknown>).can_execute_commands;
    if (typeof can !== "boolean") return null;
    return {
      evidence: can
        ? `${response.url} answers can_execute_commands: true.`
        : `${response.url} answers can_execute_commands: false.`,
      excerpts: [excerpt("health check", response.body)],
      severity: can ? "high" : "medium",
    };
  },
};

const elmah: PathProbeCheck = {
  ...PROBE_BASE,
  id: "elmah-error-log-exposed",
  title: "ELMAH error log is open to visitors",
  severity: "medium",
  cwe: "CWE-532",
  scanTier: "deep",
  paths: ["/elmah.axd"],
  evidenceNote:
    "The scanner requested /elmah.axd and it returned ELMAH's own Error Log page.",
  seoDescription:
    "The ELMAH error log at /elmah.axd answers without a login, listing the application's exceptions and the pages they came from.",
  description:
    "/elmah.axd returned the ELMAH Error Log page with status 200, so the application's logged exceptions can be read without signing in.",
  riskImpact:
    "The list shows exception types, messages, the URLs and users involved. Each entry links to a detail page with the stack trace and the request's server variables, which include cookies and headers.",
  explanation:
    "ELMAH serves its log through the elmah.axd handler and allows remote access only when configured to. The check needs a 200 answer containing Error Log for and the ELMAH name, so a login redirect, a 403 or a catch-all page does not match. The check saw the list and not any detail page, which is why it is medium.",
  fixSteps: [
    "Set allowRemoteAccess to false in the elmah security element.",
    "Require authentication on elmah.axd with a location authorization rule.",
    "Rotate any session or token that appears in the log.",
  ],
  codeExamples: [
    example(
      "web.config",
      "xml",
      `<elmah>
  <security allowRemoteAccess="false" />
</elmah>
<location path="elmah.axd">
  <system.web>
    <authorization><deny users="?" /></authorization>
  </system.web>
</location>`,
    ),
  ],
  references: [
    "https://elmah.github.io/a/securing-error-log-pages/",
    REF_CWE_209,
  ],
  verify(response) {
    if (response.status !== 200) return null;
    if (!P.elmah.test(response.body) || !response.body.includes("ELMAH"))
      return null;
    const version = P.elmahVersion.exec(response.body);
    return {
      evidence: version
        ? `${response.url} shows the ELMAH error log (version ${version[1]}).`
        : `${response.url} shows the ELMAH error log.`,
      excerpts: [excerpt("log page", response.body.slice(0, 200))],
    };
  },
};

const traceAxd: PathProbeCheck = {
  ...PROBE_BASE,
  id: "aspnet-trace-viewer-exposed",
  title: "ASP.NET trace viewer is open to visitors",
  severity: "medium",
  cwe: "CWE-489",
  scanTier: "deep",
  paths: ["/trace.axd"],
  evidenceNote:
    "The scanner requested /trace.axd and it returned the Application Trace page with its list of recent requests.",
  seoDescription:
    "The ASP.NET trace viewer at /trace.axd answers for remote visitors and lists recent requests with their details.",
  description:
    "/trace.axd returned the Application Trace page with its Requests to this Application list, so ASP.NET tracing is on and viewable remotely.",
  riskImpact:
    "Each listed request opens a detail page with its headers, cookies, form values and server variables, which can include other users' session cookies.",
  explanation:
    "The handler is served when tracing is enabled and localOnly is false. The check needs the Application Trace heading and the Requests to this Application section on a 200 answer, which a page that only mentions trace.axd lacks. The check saw the list and no detail page, which is why it is medium.",
  fixSteps: [
    'Set trace enabled="false" in web.config for production.',
    'If tracing is needed, set localOnly="true".',
    "Treat any session that was listed as exposed and sign it out.",
  ],
  codeExamples: [
    example(
      "web.config",
      "xml",
      `<system.web>
  <trace enabled="false" localOnly="true" />
</system.web>`,
    ),
  ],
  references: [
    "https://learn.microsoft.com/en-us/dotnet/api/system.web.configuration.tracesection",
    REF_CWE_209,
  ],
  verify(response) {
    if (response.status !== 200) return null;
    if (!P.traceHeading.test(response.body) || !P.traceBody.test(response.body))
      return null;
    return {
      evidence: `${response.url} shows the ASP.NET Application Trace viewer.`,
      excerpts: [excerpt("trace page", response.body.slice(0, 200))],
    };
  },
};

export const pack: CheckPack = {
  pageChecks: [
    whitelabel,
    tomcat,
    jetty,
    aspnetVersion,
    xdebug,
    codeigniter,
    phpTrace,
    dotnetTrace,
    containerPath,
    coldfusion,
    classicAsp,
    iisDetailed,
    starlette,
    struts,
  ],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [ignition, elmah, traceAxd],
  referenced: [],
};
