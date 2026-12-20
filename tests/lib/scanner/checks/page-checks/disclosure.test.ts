import { describe } from "vitest";
import { disclosureChecks } from "@/lib/scanner/checks/page-checks/disclosure";
import { runPageCheckTests, type PageCheckFixtures } from "./_test-harness";

const fixtures: PageCheckFixtures = {
  "page-stack-trace-disclosed": [
    {
      description: "Node.js/V8 stack trace",
      body: `<pre>Error: boom\n    at Object.exports.run (/app/index.js:12:34)</pre>`,
      expect: "fire",
    },
    {
      description: "Python traceback",
      body: `<pre>Traceback (most recent call last):\n  File "app.py", line 3</pre>`,
      expect: "fire",
      evidenceIncludes: "python",
    },
    {
      description: "PHP fatal error with file path and line number",
      body: `<pre>Fatal error: Uncaught Error: Call to undefined function foo() in /var/www/html/index.php on line 42</pre>`,
      expect: "fire",
      evidenceIncludes: "php",
    },
    {
      description: "ordinary page with no error content",
      body: `<html><body><h1>Welcome</h1></body></html>`,
      expect: "skip",
    },
    {
      // A tutorial or docs page SHOWING a traceback marks it as code. This
      // product's own docs render every example as <pre><code>.
      description: "a traceback quoted as a code example in documentation",
      body: `<article><p>Here is what an unhandled error looks like:</p><pre><code class="language-text">Traceback (most recent call last):
  File "app.py", line 3</code></pre></article>`,
      expect: "skip",
    },
    {
      description:
        "Express's error page: frames after <br> and an &nbsp; indent",
      body: `<pre>TypeError: x<br> &nbsp; &nbsp;at buildReport (/srv/app/routes/report.js:41:27)</pre>`,
      expect: "fire",
    },
    {
      description: "a JSON error body carrying err.stack",
      body: `{"error":"x","stack":"TypeError: x\\n    at run (/app/index.js:12:34)"}`,
      expect: "fire",
    },
    {
      description:
        "regression: a Node frame quoted in a sentence of an article",
      body: `<p>A Node service prints frames such as "at handler (/app/src/orders.js:44:19)" in its stack.</p>`,
      expect: "skip",
    },
    {
      description: "a Node trace in inline <code> in prose",
      body: `<p>The log line <code>at Object.run (/app/index.js:12:34)</code> means the handler threw.</p>`,
      expect: "skip",
    },
  ],
  "page-debug-mode-enabled": [
    {
      description: "Django DEBUG=True error page",
      body: `<p>You're seeing this error because you have <code>DEBUG = True</code> in your settings file.</p>`,
      expect: "fire",
      evidenceIncludes: "django",
    },
    {
      description:
        "a docs page quoting Werkzeug's debugger text as a code example is not the debugger",
      body: `<p>If you see this, disable debug mode:</p><pre><code>The debugger caught an exception in your WSGI application.</code></pre>`,
      expect: "skip",
    },
    {
      description: "Werkzeug interactive debugger: its resource link",
      body: `<html><head><title>KeyError // Werkzeug Debugger</title><link rel="stylesheet" href="?__debugger__=yes&amp;cmd=resource&amp;f=style.css"></head><body></body></html>`,
      expect: "fire",
      evidenceIncludes: "flask",
    },
    {
      description: "Werkzeug console: its EVALEX and SECRET script",
      body: `<html><head><script>var CONSOLE_MODE = true, EVALEX = true, EVALEX_TRUSTED = false, SECRET = "abc";</script></head><body></body></html>`,
      expect: "fire",
      evidenceIncludes: "flask",
    },
    {
      description:
        "regression: an article that names the Werkzeug Debugger, EVALEX and SECRET",
      body: `<html><head><title>Werkzeug Debugger reachable</title></head><body><p>If a 500 shows a page titled "Werkzeug Debugger", debug mode is on. The page sets EVALEX = true and a SECRET in its script.</p></body></html>`,
      expect: "skip",
    },
    {
      description: "Rails routing error page",
      body: `<pre>ActionController::RoutingError (No route matches [GET] "/x"):</pre>`,
      expect: "fire",
    },
    {
      description: "ordinary production page",
      body: `<html><body><h1>Welcome</h1></body></html>`,
      expect: "skip",
    },
  ],
  "page-internal-path-disclosed": [
    {
      description: "regression: a directory in a configuration guide",
      body: "<html><body><p>In Nginx: root /var/www/myapp/public; (not /var/www/myapp/)</p></body></html>",
      expect: "skip",
    },
    {
      description: "regression: an elided example path",
      body: "<html><body><p>PHP errors reveal absolute file paths (e.g., /var/www/html/app/...).</p></body></html>",
      expect: "skip",
    },

    {
      description: "Windows path under Users",
      body: `<pre>C:\\Users\\devuser\\project\\app.js:12</pre>`,
      expect: "fire",
    },
    {
      description: "Linux path under /var/www",
      body: `<pre>include(/var/www/html/config.php): failed to open stream</pre>`,
      expect: "fire",
    },
    {
      description: "Linux home directory path with a source extension",
      body: `<pre>/home/deploy/app/server.js:88</pre>`,
      expect: "fire",
    },
    {
      description: "a deep /opt path in a Node trace",
      body: `<pre>at handler (/opt/app/releases/2024.06.01/dist/server.js:44:9)</pre>`,
      expect: "fire",
    },
    {
      description: "a /usr/local path to an installed module",
      body: `<pre>Error: Cannot find module '/usr/local/lib/node_modules/npm/index.js'</pre>`,
      expect: "fire",
    },
    {
      description: "a file directly under /var/www",
      body: `<pre>Warning: require(/var/www/index.php): failed to open stream</pre>`,
      expect: "fire",
    },
    {
      description: "a file:// URL to a home directory",
      body: `<pre>file:///home/dev/project/app.py</pre>`,
      expect: "fire",
    },
    {
      // The leading literal has to start the path. A site's own URL that
      // happens to have a /home/ segment is not a filesystem path.
      description: "a public URL whose path contains a home segment",
      body: `<p><a href="https://cdn.example.com/home/assets/app.js">app</a></p>`,
      expect: "skip",
    },
    {
      description: "regression: a fix step naming a log file in a sentence",
      body: "<html><body><li>Set error_log to a path outside the document root, such as /var/log/php/error.log.</li></body></html>",
      expect: "skip",
    },
    {
      description: "PHP's html_errors output names the file and its line",
      body: "<br />\n<b>Warning</b>:  Undefined variable $user in <b>/var/www/html/profile.php</b> on line <b>14</b><br />",
      expect: "fire",
    },
    {
      description: "a path left in an HTML comment",
      body: "<html><body><!-- built from /home/deploy/app/views/home.php --><p>Hi</p></body></html>",
      expect: "fire",
    },
    {
      description: "ordinary page with no filesystem paths",
      body: `<html><body><h1>Welcome</h1></body></html>`,
      expect: "skip",
    },
  ],
};

describe("page-checks/disclosure", () => {
  runPageCheckTests(disclosureChecks, fixtures);
});
