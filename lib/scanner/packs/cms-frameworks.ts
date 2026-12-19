import { excerpt } from "../check-types";
import type { CheckPack, PathProbeCheck, ProbeResponse } from "./types";

/**
 * Check pack: CMS and framework exposures.
 *
 * Every check here is a GET of a fixed path beside the scanned page, read by
 * the probe runner (lib/scanner/probe-runner.ts), which owns the request
 * budget, the soft-404 baseline and the SSRF guards. A check fires on
 * something the answer contains, never on the absence of something. What each
 * list holds: lib/scanner/packs/types.ts.
 *
 * Versions found here are reported as information only. The scan's software
 * inventory (lib/scanner/inventory) maps a version to an advisory, and only
 * from a signal that prints the whole version; a pack check does not feed it,
 * so nothing in this file produces a CVE.
 */

/** The patterns the checks read, exported so the test can hold each to linear time. */
export const CMS_PATTERNS = {
  title: /<title>\s*Index of\s+([^<]{1,300}?)\s*<\/title>/i,
  entry: /<a href="([^"?#]{1,300})"/gi,
  wpReadmeTitle:
    /<title>\s*WordPress\s*(?:&rsaquo;|&#8250;)\s*ReadMe\s*<\/title>/i,
  wpReadmeVersion: /\bVersion\s+(\d{1,2}\.\d{1,2}(?:\.\d{1,3})?)(?![\d.])/,
  pluginReadmeHead: /^\s*===\s{0,3}[^=\n]{1,100}?\s{0,3}===/,
  pluginStableTag: /^Stable tag:\s*(\d{1,3}\.\d{1,3}(?:\.\d{1,3}){0,2})\s*$/im,
  drupalChangelog:
    /^\s*Drupal (\d{1,2}\.\d{1,3}(?:\.\d{1,3})?(?:-[a-z]{1,8}\d{0,3})?), (\d{4}-\d{2}-\d{2})/,
  joomlaName: /<name>\s*files_joomla\s*<\/name>/,
  joomlaVersion:
    /<version>\s*(\d{1,2}\.\d{1,3}\.\d{1,3}(?:-[a-z0-9.]{1,20})?)\s*<\/version>/,
  magentoVersion:
    /^Magento\/(\d{1,2}\.\d{1,2}(?:\.\d{1,3})?) \((Community|Enterprise|Commerce)\)$/,
  siteVersion: /^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/,
  magentoCryptKey: /<crypt>\s*<key>\s*(?:<!\[CDATA\[)?\s*[0-9a-f]{32}\b/i,
  typo3Password: /name=["']install\[password\]["']/,
};

const XMLRPC_SENTENCE = "XML-RPC server accepts POST requests only.";

const html = (r: ProbeResponse) =>
  /html/i.test(r.headers.get("content-type") ?? "");

const json = (r: ProbeResponse) =>
  /json/i.test(r.headers.get("content-type") ?? "");

function pathOf(r: ProbeResponse): string {
  try {
    return new URL(r.url).pathname;
  } catch {
    return "";
  }
}

/** Opening tags of one element, each cut at 400 characters so a stray "<form" cannot rescan the page. */
function startTags(body: string, name: string): string[] {
  return body.match(new RegExp(`<${name}\\b[^>]{0,400}>`, "gi")) ?? [];
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]{0,300})"|'([^']{0,300})')`,
    "i",
  ).exec(tag);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * An Apache or nginx index of `dir`: its title names the same directory the
 * scan asked for, and it links at least one entry that is not the way back up.
 */
function listedEntries(r: ProbeResponse, dir: string): string[] | null {
  if (r.status !== 200) return null;
  const asked = decoded(pathOf(r)).replace(/\/+$/, "");
  const title = CMS_PATTERNS.title.exec(r.body);
  if (asked !== dir || !title) return null;
  if (decoded(title[1]!).replace(/\/+$/, "") !== dir) return null;
  const entries = [...r.body.matchAll(CMS_PATTERNS.entry)]
    .map((m) => decoded(m[1]!))
    .filter(
      (href) =>
        href !== "../" &&
        href !== "./" &&
        !(href.startsWith("/") && `${dir}/`.startsWith(href)),
    );
  return entries.length > 0 ? entries : null;
}

const names = (entries: string[]) =>
  entries
    .slice(0, 5)
    .map((e) => e.slice(0, 80))
    .join(", ");

const WP_PLUGINS = [
  "akismet",
  "classic-editor",
  "contact-form-7",
  "elementor",
  "woocommerce",
  "wordpress-seo",
] as const;

const pathProbes: PathProbeCheck[] = [
  {
    id: "cms-wordpress-xmlrpc-enabled",
    title: "WordPress XML-RPC endpoint answers at /xmlrpc.php",
    category: "configuration",
    severity: "low",
    description:
      "/xmlrpc.php answered a plain GET with the fixed sentence a running WordPress XML-RPC server prints when it expects a POST.",
    riskImpact:
      "XML-RPC takes many calls in one request, so an attacker can try hundreds of passwords per request through system.multicall and slip past a login throttle that counts requests. The pingback method can also be used to make the site send requests to other hosts.",
    explanation:
      "The scanner sent one GET and the endpoint answered with its own fixed reply, which only a live XML-RPC server prints. That proves the file is reachable; it does not show that the dangerous methods are still enabled, because a plugin or a filter can remove them, so the severity stays low. The older xml-rpc check reports a page that links to an XML-RPC endpoint without asking it. This one asked, so a blocked endpoint (403, 404, a login redirect) never fires it.",
    fixSteps: [
      "Turn XML-RPC off unless a plugin or the mobile app needs it: add_filter('xmlrpc_enabled', '__return_false') in a must-use plugin.",
      "Block /xmlrpc.php at the web server so the request never reaches PHP.",
      "If a service does need it, remove system.multicall and the pingback methods, and rate-limit the path at the edge.",
    ],
    codeExamples: [
      {
        label: "nginx: refuse the endpoint",
        language: "nginx",
        code: "location = /xmlrpc.php {\n    return 403;\n}",
      },
      {
        label: "WordPress: disable the endpoint",
        language: "php",
        code: "add_filter( 'xmlrpc_enabled', '__return_false' );",
      },
    ],
    references: [
      "https://developer.wordpress.org/reference/hooks/xmlrpc_enabled/",
      "https://cwe.mitre.org/data/definitions/307.html",
    ],
    cwe: "CWE-307",
    owasp: "A07:2021",
    seoDescription:
      "Finds a WordPress /xmlrpc.php endpoint that answers with its own fixed reply, so password guessing in bulk stays possible.",
    shortTitle: "WordPress XML-RPC enabled",
    evidenceClass: "observed",
    evidenceNote:
      "The endpoint printed its own fixed reply, which shows it is running; whether its methods are enabled was not tried.",
    tier: "hardening",
    paths: ["/xmlrpc.php"],
    method: "GET",
    scanTier: "quick",
    verify(r) {
      if (r.status !== 200 && r.status !== 405) return null;
      if (r.body.trim() !== XMLRPC_SENTENCE) return null;
      return {
        evidence: `GET ${r.url} answered ${r.status} with "${XMLRPC_SENTENCE}", the reply of a running XML-RPC server.`,
        excerpts: [excerpt("Response body", r.body)],
      };
    },
  },
  {
    id: "cms-wordpress-install-open",
    title: "WordPress installer is open to the first visitor",
    category: "configuration",
    severity: "critical",
    description:
      "The WordPress setup or install form is being served, which means the site has no configuration or no administrator yet.",
    riskImpact:
      "Whoever finishes the form first chooses the database and creates the administrator account. An administrator can upload plugins and edit theme files, which is code execution on the server, so this is a full takeover of the site and its host.",
    explanation:
      "A configured WordPress site answers these paths with 'Already Installed' or with the message that wp-config.php exists, and neither contains a form. This answer contained the form that posts to install.php or setup-config.php, which is the installer itself. The scanner only read it and sent nothing to it. Critical because the next request is all an attacker needs.",
    fixSteps: [
      "Finish the installation yourself now, or take the site offline until you do.",
      "After installing, check that wp-config.php exists and the users list holds only people you know.",
      "Keep /wp-admin/install.php and /wp-admin/setup-config.php from being reachable on a host that is not yet set up, for example by deploying the files with wp-config.php already in place.",
    ],
    codeExamples: [
      {
        label: "WP-CLI: install from the command line",
        language: "bash",
        code: 'wp core install --url="https://example.com" --title="Site" \\\n  --admin_user="admin" --admin_email="you@example.com" --prompt=admin_password',
      },
    ],
    references: [
      "https://developer.wordpress.org/advanced-administration/before-install/howto-install/",
      "https://developer.wordpress.org/advanced-administration/security/hardening/",
      "https://cwe.mitre.org/data/definitions/306.html",
    ],
    cwe: "CWE-306",
    owasp: "A05:2021",
    seoDescription:
      "Finds a WordPress site whose install or setup form is still being served, so the first visitor can create the administrator.",
    shortTitle: "WordPress installer open",
    evidenceClass: "proof",
    evidenceNote:
      "The installer's own form was retrieved; nothing was submitted to it.",
    tier: "exploitable",
    paths: ["/wp-admin/install.php", "/wp-admin/setup-config.php"],
    method: "GET",
    scanTier: "quick",
    verify(r) {
      if (r.status !== 200 || !html(r)) return null;
      const form = startTags(r.body, "form").find(
        (tag) =>
          (attr(tag, "id") === "setup" &&
            /install\.php\?step=\d/i.test(attr(tag, "action") ?? "")) ||
          /setup-config\.php\?step=\d/i.test(attr(tag, "action") ?? ""),
      );
      if (!form) return null;
      return {
        evidence: `${r.url} serves the WordPress installer form, which posts to ${attr(form, "action")}.`,
        excerpts: [excerpt("Form", form)],
      };
    },
  },
  {
    id: "cms-drupal-install-open",
    title: "Drupal installer is open to the first visitor",
    category: "configuration",
    severity: "critical",
    description:
      "The Drupal installation screen is being served, which means the site has no database or no administrator yet.",
    riskImpact:
      "The first visitor picks the database and creates user 1, the account that can do everything. With it an attacker can enable the PHP-capable modules and run code on the server, so this is a full takeover.",
    explanation:
      "A finished Drupal site answers install.php with 'Drupal already installed'. This answer held one of the installer's own forms (language, profile). The scanner only read the page. Critical because completing it is a handful of requests.",
    fixSteps: [
      "Complete the installation now, or take the site offline until you do.",
      "Deploy settings.php and the database together with the code so a new host never serves the installer.",
      "After installing, confirm that the site's user 1 account is yours.",
    ],
    codeExamples: [
      {
        label: "Drush: install from the command line",
        language: "bash",
        code: 'drush site:install standard --account-name=admin --account-pass="$ADMIN_PASSWORD"',
      },
    ],
    references: [
      "https://www.drupal.org/docs/getting-started/installing-drupal",
      "https://www.drupal.org/docs/administering-a-drupal-site/security-in-drupal",
      "https://cwe.mitre.org/data/definitions/306.html",
    ],
    cwe: "CWE-306",
    owasp: "A05:2021",
    seoDescription:
      "Finds a Drupal site that still serves its installation screen, so the first visitor can create the administrator account.",
    shortTitle: "Drupal installer open",
    evidenceClass: "proof",
    evidenceNote:
      "The installer's own form was retrieved; nothing was submitted to it.",
    tier: "exploitable",
    paths: ["/core/install.php", "/install.php"],
    method: "GET",
    scanTier: "quick",
    verify(r) {
      if (r.status !== 200 || !html(r)) return null;
      const form = startTags(r.body, "form").find((tag) =>
        /^install-select-(?:language|locale|profile)-form/.test(
          attr(tag, "id") ?? "",
        ),
      );
      if (!form) return null;
      return {
        evidence: `${r.url} serves the Drupal installer form "${attr(form, "id")}".`,
        excerpts: [excerpt("Form", form)],
      };
    },
  },
  {
    id: "cms-strapi-admin-unclaimed",
    title: "Strapi has no administrator yet and accepts the first sign-up",
    category: "configuration",
    severity: "critical",
    description:
      "Strapi's /admin/init answered hasAdmin false: the admin panel is waiting for its first account.",
    riskImpact:
      "Until an administrator exists, Strapi's admin panel offers a registration form to anyone who reaches it. The first account gets full control of content, users, API tokens and file uploads.",
    explanation:
      "Strapi's own admin app calls /admin/init to decide whether to show the sign-in page or the first-account form, and the answer is public by design. A flag of false means nobody has registered. The scanner read the flag and registered nothing, so the finding rests on Strapi's statement, not on a created account. Critical because there is nothing between an attacker and that form.",
    fixSteps: [
      "Open the admin panel yourself now and create the first administrator.",
      "Seed the administrator in the deployment, so a new environment is never reachable without one.",
      "Keep the admin panel off the public internet where you can, for example behind a VPN or an IP allow list.",
    ],
    codeExamples: [
      {
        label: "Strapi CLI: create the first administrator",
        language: "bash",
        code: 'npx strapi admin:create-user --firstname=Admin --lastname=User \\\n  --email=admin@example.com --password="$ADMIN_PASSWORD"',
      },
    ],
    references: [
      "https://docs.strapi.io/",
      "https://cwe.mitre.org/data/definitions/306.html",
    ],
    cwe: "CWE-306",
    owasp: "A05:2021",
    seoDescription:
      "Finds a Strapi install whose admin panel still reports no administrator, so the first visitor can register one.",
    shortTitle: "Strapi admin unclaimed",
    evidenceClass: "observed",
    evidenceNote:
      "Strapi's own status endpoint said no administrator exists; the sign-up form was not submitted.",
    tier: "exploitable",
    paths: ["/admin/init"],
    method: "GET",
    scanTier: "quick",
    verify(r) {
      if (r.status !== 200 || !json(r)) return null;
      let data: unknown;
      try {
        data = (JSON.parse(r.body) as { data?: unknown }).data;
      } catch {
        return null;
      }
      if (!data || typeof data !== "object") return null;
      const state = data as Record<string, unknown>;
      // Both keys: a flag named hasAdmin on its own is any app's field.
      if (!("uuid" in state) || state.hasAdmin !== false) return null;
      return {
        evidence: `${r.url} answered hasAdmin false: Strapi reports that no administrator account exists.`,
        excerpts: [excerpt("Response body", r.body)],
      };
    },
  },
  {
    id: "cms-wordpress-uploads-directory-listing",
    title: "WordPress uploads folder lists its files",
    category: "information-disclosure",
    severity: "medium",
    description:
      "/wp-content/uploads/ answered with a server-generated index of the folder, so every uploaded file can be found by name.",
    riskImpact:
      "An uploads folder holds everything anyone attached to the site, including files that were never linked from a page: invoices, exports, form attachments and backups dropped there by plugins. A listing turns 'unlinked' into 'public'.",
    explanation:
      "The answer was an Apache or nginx index whose title names /wp-content/uploads and which links to entries. Listing the folder is a web server setting, not a WordPress one. The existing directory-listing check reads the page the scan was pointed at; this one asks for the WordPress folders by path, so it also finds a listing on a site whose home page is fine. A look-alike page that merely mentions an index is not enough: the title has to name the folder that was requested.",
    fixSteps: [
      "Turn off automatic directory indexes for the site, not just for this folder.",
      "Add an empty index.php to the folder as a second line of defence.",
      "Review what is in the folder and remove files that should never have been public.",
    ],
    codeExamples: [
      {
        label: "nginx",
        language: "nginx",
        code: "autoindex off;",
      },
      {
        label: "Apache",
        language: "apache",
        code: "Options -Indexes",
      },
    ],
    references: [
      "https://nginx.org/en/docs/http/ngx_http_autoindex_module.html",
      "https://httpd.apache.org/docs/current/mod/mod_autoindex.html",
      "https://cwe.mitre.org/data/definitions/548.html",
    ],
    cwe: "CWE-548",
    owasp: "A05:2021",
    seoDescription:
      "Finds a WordPress uploads folder that the web server lists, which exposes files that were never linked from a page.",
    shortTitle: "WordPress uploads listing",
    evidenceClass: "proof",
    evidenceNote:
      "The folder's index was retrieved; it is the exposure itself.",
    tier: "hardening",
    paths: ["/wp-content/uploads/"],
    method: "GET",
    scanTier: "deep",
    verify(r) {
      const entries = listedEntries(r, "/wp-content/uploads");
      if (!entries) return null;
      return {
        evidence: `${r.url} lists ${entries.length} ${entries.length === 1 ? "entry" : "entries"}, starting with ${names(entries)}.`,
      };
    },
  },
  {
    id: "cms-wordpress-includes-directory-listing",
    title: "WordPress core folder wp-includes lists its files",
    category: "information-disclosure",
    severity: "low",
    description:
      "/wp-includes/ answered with a server-generated index of the folder.",
    riskImpact:
      "The files are public WordPress code, so nothing secret is listed. The index does let an attacker read which files this release ships and spot a stripped or modified core, and it shows that directory indexes are on for the whole site.",
    explanation:
      "The answer was an index whose title names /wp-includes and which links to entries. Severity is low because the folder holds the same code anyone can download from wordpress.org; the finding matters as proof that automatic indexes are enabled, which turns up the folders that do matter. It reports a different thing than the directory-listing check, which only reads the page the scan was pointed at.",
    fixSteps: [
      "Turn off automatic directory indexes for the site.",
      "Check the other folders under the web root for the same listing.",
    ],
    codeExamples: [
      {
        label: "nginx",
        language: "nginx",
        code: "autoindex off;",
      },
      {
        label: "Apache",
        language: "apache",
        code: "Options -Indexes",
      },
    ],
    references: [
      "https://nginx.org/en/docs/http/ngx_http_autoindex_module.html",
      "https://httpd.apache.org/docs/current/mod/mod_autoindex.html",
      "https://cwe.mitre.org/data/definitions/548.html",
    ],
    cwe: "CWE-548",
    owasp: "A05:2021",
    seoDescription:
      "Finds a WordPress wp-includes folder that the web server lists, which shows directory indexes are on for the whole site.",
    shortTitle: "wp-includes listing",
    evidenceClass: "proof",
    evidenceNote:
      "The folder's index was retrieved; it is the exposure itself.",
    tier: "hardening",
    paths: ["/wp-includes/"],
    method: "GET",
    scanTier: "deep",
    verify(r) {
      const entries = listedEntries(r, "/wp-includes");
      if (!entries) return null;
      return {
        evidence: `${r.url} lists ${entries.length} ${entries.length === 1 ? "entry" : "entries"}, starting with ${names(entries)}.`,
      };
    },
  },
  {
    id: "cms-wordpress-readme-version",
    title: "WordPress version printed in /readme.html",
    category: "information-disclosure",
    severity: "info",
    description:
      "WordPress's default readme.html is still in the web root and prints the installed version.",
    riskImpact:
      "Knowing the exact release lets an attacker pick exploits for that release and skip the ones that do not apply. The file adds no access by itself.",
    explanation:
      "The page carried WordPress's own readme title and a version heading. Removing the generator tag does not hide the version while this file is there, because readme.html ships with every release and each update puts it back. This check reports the disclosure only: the scan maps a version to advisories through its software inventory, and does not do it from this file.",
    fixSteps: [
      "Delete readme.html from the web root, and add the deletion to the deploy step because updates restore it.",
      "Or deny the file at the web server.",
    ],
    codeExamples: [
      {
        label: "nginx",
        language: "nginx",
        code: "location = /readme.html {\n    return 404;\n}",
      },
    ],
    references: [
      "https://developer.wordpress.org/advanced-administration/security/hardening/",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    owasp: "A05:2021",
    seoDescription:
      "Finds the default WordPress readme.html still in the web root, which prints the exact release the site runs.",
    shortTitle: "WordPress readme.html version",
    evidenceClass: "observed",
    evidenceNote:
      "The version was read from the heading of WordPress's own readme file.",
    tier: "informational",
    paths: ["/readme.html"],
    method: "GET",
    scanTier: "deep",
    verify(r) {
      if (r.status !== 200 || !html(r)) return null;
      if (!CMS_PATTERNS.wpReadmeTitle.test(r.body)) return null;
      const logo = startTags(r.body, "h1").find(
        (tag) => attr(tag, "id") === "logo",
      );
      if (!logo) return null;
      const from = r.body.indexOf(logo) + logo.length;
      const version = CMS_PATTERNS.wpReadmeVersion.exec(
        r.body.slice(from, from + 600),
      );
      if (!version) return null;
      return {
        evidence: `${r.url} is WordPress's readme and prints Version ${version[1]}.`,
        excerpts: [excerpt("Heading", `Version ${version[1]}`)],
      };
    },
  },
  {
    id: "cms-wordpress-plugin-readme-version",
    title: "WordPress plugin version printed in its readme.txt",
    category: "information-disclosure",
    severity: "info",
    description:
      "A common WordPress plugin's readme.txt is reachable and its Stable tag line names a version.",
    riskImpact:
      "The version tells an attacker which known plugin vulnerabilities to try. Plugins are where most WordPress compromises start, so this is the most useful of the version leaks. The file itself grants nothing.",
    explanation:
      "The scanner asked for readme.txt of six very common plugins and only reports a file that opens like a WordPress.org readme (a === Name === heading) and carries a dotted Stable tag. A tag of 'trunk' or a bare major number is skipped. Stable tag is the version the author last published, so it matches the installed copy on a site that updates through the dashboard and can differ on one that was patched by hand; that is why the class is inferred. It is reported as information and is not matched to an advisory here.",
    fixSteps: [
      "Deny direct requests to readme.txt files under /wp-content/plugins/.",
      "Keep plugins updated, which matters more than hiding the number.",
    ],
    codeExamples: [
      {
        label: "nginx",
        language: "nginx",
        code: "location ~* ^/wp-content/plugins/.+/readme\\.txt$ {\n    return 404;\n}",
      },
    ],
    references: [
      "https://developer.wordpress.org/plugins/wordpress-org/how-your-readme-txt-works/",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    owasp: "A05:2021",
    seoDescription:
      "Finds a readme.txt of a common WordPress plugin that is reachable and prints the plugin's version in its Stable tag line.",
    shortTitle: "Plugin readme.txt version",
    evidenceClass: "inferred",
    evidenceNote:
      "The Stable tag is what the author last published, which is the installed version unless the site was patched by hand.",
    tier: "informational",
    paths: WP_PLUGINS.map((slug) => `/wp-content/plugins/${slug}/readme.txt`),
    method: "GET",
    scanTier: "deep",
    verify(r) {
      if (r.status !== 200 || html(r)) return null;
      if (!CMS_PATTERNS.pluginReadmeHead.test(r.body)) return null;
      const tag = CMS_PATTERNS.pluginStableTag.exec(r.body);
      const slug = /\/wp-content\/plugins\/([a-z0-9-]{1,60})\//.exec(
        pathOf(r),
      )?.[1];
      if (!tag || !slug) return null;
      return {
        evidence: `${r.url} is the readme of the ${slug} plugin and gives Stable tag ${tag[1]}.`,
        excerpts: [excerpt("Stable tag", `Stable tag: ${tag[1]}`)],
      };
    },
  },
  {
    id: "cms-drupal-changelog-version",
    title: "Drupal version printed in CHANGELOG.txt",
    category: "information-disclosure",
    severity: "info",
    description:
      "Drupal's CHANGELOG.txt is served and its first line names the release the site runs.",
    riskImpact:
      "The exact release tells an attacker which Drupal security advisories still apply. Drupal has had several remotely exploitable flaws that were attacked within hours of the advisory, so the version narrows the search to the ones that work.",
    explanation:
      "The file started with 'Drupal x.y.z, date', the way Drupal's own changelog does. A page that quotes the line in the middle of other text, or a development header such as 7.x, does not match. This check reports the disclosure and does not look the version up: the scan maps versions to advisories through its software inventory only.",
    fixSteps: [
      "Remove CHANGELOG.txt, core/CHANGELOG.txt and the other top-level text files from the web root, or deny them at the web server.",
      "Keep Drupal on a supported release and apply security updates when they are announced.",
    ],
    codeExamples: [
      {
        label: "nginx",
        language: "nginx",
        code: "location ~* ^/(?:core/)?(?:CHANGELOG|COPYRIGHT|INSTALL[^/]*|LICENSE|MAINTAINERS|README)\\.txt$ {\n    return 404;\n}",
      },
    ],
    references: [
      "https://www.drupal.org/docs/administering-a-drupal-site/security-in-drupal",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    owasp: "A05:2021",
    seoDescription:
      "Finds a Drupal CHANGELOG.txt that is still served, which prints the exact Drupal release on its first line.",
    shortTitle: "Drupal CHANGELOG.txt version",
    evidenceClass: "observed",
    evidenceNote:
      "The version was read from the first line of Drupal's own changelog file.",
    tier: "informational",
    paths: ["/CHANGELOG.txt", "/core/CHANGELOG.txt"],
    method: "GET",
    scanTier: "deep",
    verify(r) {
      if (r.status !== 200 || html(r)) return null;
      const head = CMS_PATTERNS.drupalChangelog.exec(r.body);
      if (!head) return null;
      return {
        evidence: `${r.url} starts with "Drupal ${head[1]}, ${head[2]}".`,
        excerpts: [excerpt("First line", `Drupal ${head[1]}, ${head[2]}`)],
      };
    },
  },
  {
    id: "cms-drupal-jsonapi-user-listing",
    title: "Drupal JSON:API lists user accounts to anonymous visitors",
    category: "information-disclosure",
    severity: "low",
    description:
      "/jsonapi/user/user answered an anonymous request with user accounts.",
    riskImpact:
      "Account names are what a password-guessing or phishing run needs first. If the answer also carries email addresses, the same request hands out a mailing list of the site's staff.",
    explanation:
      "The answer was a JSON:API document whose items are of type user--user and carry a name. Drupal only returns users to a role that has the 'access user profiles' permission, so this is a permission granted to anonymous visitors, not a bug in the module. Severity is low for names and rises to medium when an item has a mail attribute. The names and addresses are counted in the finding, not copied into it.",
    fixSteps: [
      "Remove 'access user profiles' from the anonymous role at /admin/people/permissions.",
      "Disable the JSON:API module if the site does not use it, or set it to read-only for the content you publish.",
      "Check which fields on the user entity are visible to the role that can still read it.",
    ],
    codeExamples: [
      {
        label: "Drush: take the permission away",
        language: "bash",
        code: "drush role:perm:remove anonymous 'access user profiles'",
      },
    ],
    references: [
      "https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    owasp: "A01:2021",
    seoDescription:
      "Finds a Drupal JSON:API that lists user accounts to anonymous visitors, which gives an attacker real usernames to target.",
    shortTitle: "Drupal JSON:API user listing",
    evidenceClass: "proof",
    evidenceNote:
      "User records were retrieved without signing in; the names themselves are the exposure.",
    tier: "hardening",
    paths: ["/jsonapi/user/user"],
    method: "GET",
    scanTier: "deep",
    verify(r) {
      if (r.status !== 200 || !json(r)) return null;
      let doc: { jsonapi?: unknown; data?: unknown };
      try {
        doc = JSON.parse(r.body) as typeof doc;
      } catch {
        return null;
      }
      if (!doc.jsonapi || !Array.isArray(doc.data)) return null;
      const users = (doc.data as unknown[]).filter((item) => {
        const i = item as { type?: unknown; attributes?: { name?: unknown } };
        return (
          i?.type === "user--user" &&
          typeof i.attributes?.name === "string" &&
          i.attributes.name !== ""
        );
      }) as { attributes: { mail?: unknown } }[];
      if (users.length === 0) return null;
      const withMail = users.filter(
        (u) => typeof u.attributes.mail === "string" && u.attributes.mail,
      ).length;
      return {
        evidence: `${r.url} listed ${users.length} user ${users.length === 1 ? "account" : "accounts"} to an anonymous request${withMail ? `, ${withMail} with an email address` : ""}.`,
        ...(withMail ? { severity: "medium" as const } : {}),
      };
    },
  },
  {
    id: "cms-joomla-manifest-version",
    title: "Joomla version printed in its file manifest",
    category: "information-disclosure",
    severity: "info",
    description:
      "Joomla's core manifest, administrator/manifests/files/joomla.xml, is served and names the installed version.",
    riskImpact:
      "The exact release lets an attacker match the site to Joomla security announcements and skip exploits for other versions. The file grants no access by itself.",
    explanation:
      "The answer was Joomla's own manifest: an extension element named files_joomla with a three-part version. Joomla serves it from a folder the web server can read by default. This check reports the disclosure only and does not map the version to an advisory.",
    fixSteps: [
      "Deny requests to /administrator/manifests/ at the web server, or restrict /administrator/ to the addresses that need it.",
      "Keep Joomla on a supported release.",
    ],
    codeExamples: [
      {
        label: "nginx",
        language: "nginx",
        code: "location ^~ /administrator/manifests/ {\n    return 404;\n}",
      },
    ],
    references: [
      "https://docs.joomla.org/Security_Checklist",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    owasp: "A05:2021",
    seoDescription:
      "Finds Joomla's core manifest served to the public, which prints the exact Joomla version the site is running.",
    shortTitle: "Joomla manifest version",
    evidenceClass: "observed",
    evidenceNote: "The version was read from Joomla's own core manifest file.",
    tier: "informational",
    paths: ["/administrator/manifests/files/joomla.xml"],
    method: "GET",
    scanTier: "deep",
    verify(r) {
      if (r.status !== 200 || html(r)) return null;
      if (!r.body.includes("<extension")) return null;
      if (!CMS_PATTERNS.joomlaName.test(r.body)) return null;
      const version = CMS_PATTERNS.joomlaVersion.exec(r.body);
      if (!version) return null;
      return {
        evidence: `${r.url} is Joomla's core manifest and names version ${version[1]}.`,
        excerpts: [excerpt("Version", `<version>${version[1]}</version>`)],
      };
    },
  },
  {
    id: "cms-magento-version-endpoint",
    title: "Magento answers /magento_version with its release",
    category: "information-disclosure",
    severity: "info",
    description:
      "/magento_version answered with the product, the release line and the edition.",
    riskImpact:
      "It tells an attacker the shop runs Magento and which release line, which narrows the choice of exploits and extension flaws to try. It grants no access.",
    explanation:
      "Magento 2 prints a line such as 'Magento/2.4 (Community)' at this path by design. Recent releases print only major and minor, which is a partial version: this check reports it as the release line and never maps it to an advisory, because the patch level that decides whether a flaw applies is not in it.",
    fixSteps: [
      "Block /magento_version at the web server or the CDN if you do not need it for monitoring.",
      "Keep Magento and its extensions on the latest security patch.",
    ],
    codeExamples: [
      {
        label: "nginx",
        language: "nginx",
        code: "location = /magento_version {\n    return 404;\n}",
      },
    ],
    references: [
      "https://developer.adobe.com/commerce/",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    owasp: "A05:2021",
    seoDescription:
      "Finds a Magento shop that answers /magento_version, which names the Magento release line and edition to anyone.",
    shortTitle: "Magento /magento_version",
    evidenceClass: "observed",
    evidenceNote:
      "The line was returned by the shop's own version endpoint; it may hold only the release line.",
    tier: "informational",
    paths: ["/magento_version"],
    method: "GET",
    scanTier: "deep",
    verify(r) {
      if (r.status !== 200 || html(r)) return null;
      const line = CMS_PATTERNS.magentoVersion.exec(r.body.trim());
      if (!line) return null;
      return {
        evidence: `${r.url} answered "${line[0]}".`,
        excerpts: [excerpt("Response body", line[0])],
      };
    },
  },
  {
    id: "cms-magento1-local-xml-exposed",
    title:
      "Magento 1 configuration file with database login and encryption key is public",
    category: "information-disclosure",
    severity: "critical",
    description:
      "/app/etc/local.xml is served as a file and holds the database connection block and the crypt key.",
    riskImpact:
      "The file contains the database host, user and password and the key Magento encrypts stored secrets with. An attacker who can reach the database server, or who finds another way into the shop, can read customer data and decrypt what the shop encrypted.",
    explanation:
      "The answer was a Magento 1 configuration document: it had the config, resources and default_setup elements, a crypt key of 32 hex characters, and a connection block. A template with placeholders in place of the key does not match. The finding names which parts were present and never prints a value. Critical because the credentials work wherever the database accepts them.",
    fixSteps: [
      "Deny /app/ at the web server and keep the document root on the pub folder or the equivalent.",
      "Change the database password and move the crypt key to a new one with the re-encryption steps in the Magento docs.",
      "Plan the move off Magento 1, which no longer gets security patches.",
    ],
    codeExamples: [
      {
        label: "nginx",
        language: "nginx",
        code: "location ^~ /app/ {\n    deny all;\n}",
      },
    ],
    references: [
      "https://cwe.mitre.org/data/definitions/538.html",
      "https://owasp.org/Top10/A05_2021-Security_Misconfiguration/",
    ],
    cwe: "CWE-538",
    owasp: "A05:2021",
    seoDescription:
      "Finds a Magento 1 app/etc/local.xml served to the public, which holds the database password and the encryption key.",
    shortTitle: "Magento 1 local.xml exposed",
    evidenceClass: "proof",
    evidenceNote:
      "The configuration file itself was retrieved; its values are not shown.",
    tier: "exploitable",
    paths: ["/app/etc/local.xml"],
    method: "GET",
    scanTier: "deep",
    verify(r) {
      if (r.status !== 200 || html(r)) return null;
      for (const tag of [
        "<config>",
        "<resources>",
        "<default_setup>",
        "<connection>",
      ])
        if (!r.body.includes(tag)) return null;
      if (!CMS_PATTERNS.magentoCryptKey.test(r.body)) return null;
      return {
        evidence: `${r.url} is served as a file and holds a database connection block and a 32 character crypt key (values withheld).`,
      };
    },
  },
  {
    id: "cms-ghost-site-version",
    title: "Ghost admin API tells anonymous visitors its version",
    category: "information-disclosure",
    severity: "info",
    description:
      "/ghost/api/admin/site/ answered without a login and includes the Ghost version.",
    riskImpact:
      "The release line lets an attacker pick Ghost flaws and theme issues that apply. The endpoint is meant to be public, so nothing else is exposed.",
    explanation:
      "Ghost's admin app reads this endpoint before anyone signs in, so it is public by design and returns the site's title, URL and Ghost's version. Recent releases print major and minor only, a partial version: it is reported as such and never matched to an advisory.",
    fixSteps: [
      "Block /ghost/api/admin/site/ at the edge for anyone who is not an administrator, if the version bothers you.",
      "Keep Ghost updated, which matters more than hiding the number.",
    ],
    codeExamples: [
      {
        label: "nginx",
        language: "nginx",
        code: "location = /ghost/api/admin/site/ {\n    allow 203.0.113.0/24;\n    deny all;\n}",
      },
    ],
    references: [
      "https://ghost.org/docs/admin-api/",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    owasp: "A05:2021",
    seoDescription:
      "Finds a Ghost site whose admin API reports its version to anyone who asks, before any login.",
    shortTitle: "Ghost site endpoint version",
    evidenceClass: "observed",
    evidenceNote:
      "The version came from Ghost's own site endpoint; it may be the release line only.",
    tier: "informational",
    paths: ["/ghost/api/admin/site/"],
    method: "GET",
    scanTier: "deep",
    verify(r) {
      if (r.status !== 200 || !json(r)) return null;
      let site: { version?: unknown; url?: unknown } | undefined;
      try {
        site = (JSON.parse(r.body) as { site?: typeof site }).site;
      } catch {
        return null;
      }
      if (!site || typeof site.url !== "string") return null;
      if (
        typeof site.version !== "string" ||
        !CMS_PATTERNS.siteVersion.test(site.version)
      )
        return null;
      return {
        evidence: `${r.url} answered without a login and reports Ghost ${site.version}.`,
        excerpts: [excerpt("version", site.version)],
      };
    },
  },
  {
    id: "cms-typo3-install-tool-login",
    title: "TYPO3 Install Tool login is reachable",
    category: "configuration",
    severity: "medium",
    description:
      "/typo3/install.php shows the Install Tool password form, so the tool is switched on.",
    riskImpact:
      "The Install Tool is protected by one shared password and can change the site's configuration, create backend administrators and run database changes. Anyone who guesses or finds that password owns the site, and the tool is only meant to be on while someone is using it.",
    explanation:
      "TYPO3 locks the Install Tool unless a file named ENABLE_INSTALL_TOOL exists. This answer carried the password form, which means that file is present, so the tool has been left on. The scanner only read the page. Medium because exploiting it still needs the password, which is a single secret with no username and no lockout of its own.",
    fixSteps: [
      "Delete the ENABLE_INSTALL_TOOL file under var/transient (or typo3conf) when you are done with the tool.",
      "Set a long Install Tool password that is used nowhere else.",
      "Limit /typo3/ to the networks that administer the site.",
    ],
    codeExamples: [
      {
        label: "nginx: restrict the backend and tool",
        language: "nginx",
        code: "location ^~ /typo3/ {\n    allow 203.0.113.0/24;\n    deny all;\n}",
      },
    ],
    references: [
      "https://typo3.org/security",
      "https://cwe.mitre.org/data/definitions/16.html",
    ],
    cwe: "CWE-16",
    owasp: "A05:2021",
    seoDescription:
      "Finds a TYPO3 site whose Install Tool login is reachable, which means the tool was left switched on.",
    shortTitle: "TYPO3 Install Tool reachable",
    evidenceClass: "observed",
    evidenceNote:
      "The Install Tool's password form was served; no password was tried.",
    tier: "hardening",
    paths: ["/typo3/install.php"],
    method: "GET",
    scanTier: "deep",
    verify(r) {
      if (r.status !== 200 || !html(r)) return null;
      if (!CMS_PATTERNS.typo3Password.test(r.body)) return null;
      if (!/TYPO3/i.test(r.body)) return null;
      return {
        evidence: `${r.url} serves the TYPO3 Install Tool password form.`,
      };
    },
  },
];

export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes,
  referenced: [],
};
