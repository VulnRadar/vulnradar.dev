/**
 * Which client-side library, at which exact version, a script URL loads.
 *
 * Two checks read this: the static known-vulnerable table in
 * checks/page-checks/libraries.ts, which works offline, and the live OSV.dev
 * lookup in osv-check.ts. Each used to carry its own copy of these patterns
 * and they drifted: the static copy learned that jsDelivr and unpkg pin a
 * version as name@1.2.3 and that momentum.js is not Moment.js, the OSV copy
 * learned Vue, React, Alpine and GSAP, and neither knew what the other did.
 * One table now, so a library is either detected by both or by neither.
 *
 * Passive and safe by construction: this reads a URL and never fetches or
 * executes the script. A version the URL does not carry is not guessed.
 */

import { openTags } from "./checks/_tag-scan";
import { compareSemver } from "@/lib/updater/semver";
import { escapeRegExp } from "@/lib/utils/escape";

export interface LibraryFingerprint {
  name: string;
  /** The npm package name, which is also what OSV.dev is queried with. */
  npmPackage: string;
  /** Matches the library's identity in the resolved script URL. */
  filePattern: RegExp;
  /**
   * Extracts a full x.y.z version from the same URL. Accepts the ways CDNs
   * and build output encode one: jquery-1.12.4.min.js, jquery.1.12.4.js,
   * npm/jquery@1.12.4 (jsDelivr, unpkg, esm.sh) and cdnjs's
   * ajax/libs/jquery/1.12.4/ or lodash.js/4.17.15/ directories.
   */
  versionPattern: RegExp;
}

/** `name` followed by an optional `.js`, a separator, and x.y.z. */
function versionAfter(name: string): RegExp {
  return new RegExp(`${name}(?:\\.js)?[-.@/]?v?(\\d+\\.\\d+\\.\\d+)`, "i");
}

// Order matters only where one library's name contains another's: a script
// is matched by the first fingerprint whose file AND version patterns both
// match, so jQuery UI is listed before jQuery.
export const LIBRARY_FINGERPRINTS: readonly LibraryFingerprint[] = [
  {
    name: "DOMPurify",
    npmPackage: "dompurify",
    filePattern: /dompurify|purify(?:\.min)?\.js/i,
    versionPattern: versionAfter("dompurify"),
  },
  {
    name: "marked",
    npmPackage: "marked",
    filePattern: /(?:^|[/@-])marked(?:\.min)?\.js|marked[@/-]\d/i,
    versionPattern: versionAfter("marked"),
  },
  {
    name: "TinyMCE",
    npmPackage: "tinymce",
    filePattern: /tinymce/i,
    versionPattern: versionAfter("tinymce"),
  },
  {
    name: "Prism",
    npmPackage: "prismjs",
    filePattern: /prism(?:\.min)?\.js|prismjs|\/prism\//i,
    versionPattern: /prism(?:js)?(?:\.js)?[-.@/]?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "jQuery UI",
    npmPackage: "jquery-ui",
    filePattern: /jquery-?ui/i,
    versionPattern: /jquery-?ui(?:\.js)?[-.@/]?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "DataTables",
    npmPackage: "datatables.net",
    // The core file only: dataTables.bootstrap4.js and dataTables.buttons.js
    // are integrations and extensions that sit next to it. Listed before
    // jQuery because jquery.dataTables.min.js contains that name too.
    filePattern:
      /(?:^|\/)(?:jquery\.)?datatables(?:\.min)?\.js|(?:^|\/)datatables(?:\.net)?(?:@\d|\/)/i,
    // cdn.datatables.net/1.13.6/ and its download-builder form,
    // cdn.datatables.net/v/dt/jq-3.7.0/dt-1.13.6/, as well as the usual
    // datatables/1.13.6 and datatables.net@1.13.6.
    versionPattern:
      /(?:datatables(?:\.net)?[-.@/]v?|datatables\.net\/v\/[a-z0-9]+\/(?:[a-z]+-[\d.]+\/)*dt-)(\d+\.\d+\.\d+)/i,
  },
  {
    name: "jQuery",
    npmPackage: "jquery",
    filePattern: /jquery(?!-?ui)/i,
    versionPattern: versionAfter("jquery"),
  },
  {
    name: "Bootstrap",
    npmPackage: "bootstrap",
    filePattern: /bootstrap/i,
    versionPattern: versionAfter("bootstrap"),
  },
  {
    name: "Lodash",
    npmPackage: "lodash",
    filePattern: /lodash/i,
    versionPattern: versionAfter("lodash"),
  },
  {
    name: "Moment.js",
    npmPackage: "moment",
    // Anchored so it does not also match momentum.js, which is a different
    // library that has never had Moment's CVEs.
    filePattern: /(?:^|[/@._-])moment(?:[@/._-]|$)/i,
    versionPattern: versionAfter("moment"),
  },
  {
    name: "Handlebars",
    npmPackage: "handlebars",
    filePattern: /handlebars/i,
    versionPattern: versionAfter("handlebars"),
  },
  {
    name: "Underscore.js",
    npmPackage: "underscore",
    filePattern: /underscore/i,
    versionPattern: versionAfter("underscore"),
  },
  {
    name: "Axios",
    npmPackage: "axios",
    filePattern: /axios/i,
    versionPattern: versionAfter("axios"),
  },
  {
    name: "Vue.js",
    npmPackage: "vue",
    // Not preceded by a hyphen: swiper-react@1.0.0 and quill-vue@2.0.0 are
    // other packages, not React 1.0.0 or Vue 2.0.0.
    filePattern: /(?:^|[^\w-])vue[@/.]/i,
    versionPattern: /\bvue[@/-]?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "React",
    npmPackage: "react",
    filePattern: /(?:^|[^\w-])react(?!-dom)[@/.]/i,
    versionPattern: /\breact[@/-]?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "Alpine.js",
    npmPackage: "alpinejs",
    filePattern: /alpinejs/i,
    versionPattern: /alpinejs[@/-]?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "GSAP",
    npmPackage: "gsap",
    filePattern: /(?:^|[^\w-])gsap[@/.]/i,
    versionPattern: /gsap[@/-]?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "AngularJS",
    npmPackage: "angular",
    // AngularJS 1.x only. Angular 2+ ships as @angular/*, and the add-on
    // modules (angular-route, angular-material) are different packages.
    filePattern:
      /(?:^|\/)angular(?:\.?js)?(?:[-.@]v?\d+\.\d+\.\d+)?(?:\.min)?(?:\.js)?(?:[/?#]|$)/i,
    // code.angularjs.org/1.8.2/angular.min.js is the project's own CDN and
    // carries the version in the directory.
    versionPattern:
      /(?:\bangular(?:\.?js)?[-.@/]|code\.angularjs\.org\/)v?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "CKEditor 4",
    npmPackage: "ckeditor4",
    // CKEditor 5 is a different package with its own numbering, and the 4.x
    // bound on the version is what keeps cdn.ckeditor.com/ckeditor5/35.0.0/
    // from being read as CKEditor 35.
    filePattern: /(?:^|\/)ckeditor4?(?:(?:\.min)?\.js|[-.@]\d|\/)/i,
    versionPattern:
      /(?:ckeditor4?(?:\.js)?[-.@/]|cdn\.ckeditor\.com\/)v?(4\.\d+\.\d+)/i,
  },
  {
    name: "Select2",
    npmPackage: "select2",
    filePattern:
      /(?:^|\/)select2(?:\.full)?(?:\.min)?(?:\.js|\/)|(?:^|\/)select2[-.@]v?\d/i,
    versionPattern: /select2(?:\.js)?[-.@/]v?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "Swiper",
    npmPackage: "swiper",
    // swiper-bundle.js is Swiper itself. swiper-react and the other
    // swiper-* names are wrappers and plugins.
    filePattern:
      /(?:^|\/)swiper(?:-bundle|\.jquery)?(?:\.min)?\.js|(?:^|\/)swiper(?:@v?\d|\/)/i,
    versionPattern: /swiper(?:-bundle)?(?:\.js)?[-.@/]v?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "Chart.js",
    npmPackage: "chart.js",
    // No bare chart-1.2.3.js: a site's own chart module is named like that
    // as often as the library is. The version has to come from a CDN path or
    // a name@x.y.z pin, and chartjs-plugin-* is not this library.
    filePattern:
      /(?:^|\/)chart(?:\.(?:umd|bundle|esm))?(?:\.min)?\.js(?![\w-])/i,
    versionPattern: /\bchart\.js[-@/]v?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "Highcharts",
    npmPackage: "highcharts",
    filePattern:
      /(?:^|\/)highcharts(?:\.src)?(?:\.min)?\.js|(?:^|\/)highcharts(?:@v?\d|\/)/i,
    // code.highcharts.com/10.3.3/highcharts.js carries it in the directory.
    versionPattern:
      /(?:highcharts[-.@/]|code\.highcharts\.com\/)v?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "Socket.IO client",
    npmPackage: "socket.io-client",
    // /socket.io/socket.io.js is the path a Socket.IO server serves its own
    // client at and says nothing about the version, so it is skipped.
    filePattern:
      /(?:^|\/)socket\.io(?:\.slim|\.msgpack)?(?:\.min)?\.js|(?:^|\/)socket\.io(?:-client)?(?:[-@]\d|\/)/i,
    versionPattern: /socket\.io(?:-client)?[-@/]v?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "Video.js",
    npmPackage: "video.js",
    filePattern:
      /(?:^|\/)video(?:\.novtt)?(?:\.min)?\.js(?!\w)|(?:^|\/)video\.js[@/]/i,
    // vjs.zencdn.net/7.20.3/video.min.js carries it in the directory.
    versionPattern: /(?:video\.js[-@/]|vjs\.zencdn\.net\/)v?(\d+\.\d+\.\d+)/i,
  },
  {
    name: "Quill",
    npmPackage: "quill",
    filePattern:
      /(?:^|\/)quill(?:\.core)?(?:\.min)?\.js(?!\w)|(?:^|\/)quill[@/]/i,
    versionPattern: /(?:quill[@/]|cdn\.quilljs\.com\/)v?(\d+\.\d+\.\d+)/i,
  },
];

/**
 * The npm packages that name an inventory entry as well (the Angular
 * framework is looked up as @angular/core and keyed "angular"), so the
 * AngularJS library cannot claim that key. check-research/products.ts holds
 * the library out as a key conflict for the same reason.
 */
const INVENTORY_KEY_CLASHES: ReadonlySet<string> = new Set(["angular"]);

const LIBRARY_KEY_BY_NAME: ReadonlyMap<string, string> = new Map(
  LIBRARY_FINGERPRINTS.filter(
    (lib) => !INVENTORY_KEY_CLASHES.has(lib.npmPackage.toLowerCase()),
  ).map((lib) => [lib.name.toLowerCase(), lib.npmPackage.toLowerCase()]),
);

/**
 * The product key a version check names a client-side library by: its npm
 * package, as OSV and the built-in CVE index know it. The inventory row
 * carries the display name ("Moment.js"), so the evaluator and the research
 * product list both go through here. Undefined for a name that is not a
 * library fingerprint or whose key an inventory entry owns.
 */
export function libraryProductKey(name: string): string | undefined {
  return LIBRARY_KEY_BY_NAME.get(name.toLowerCase());
}

/** The fingerprint a product key names, for the display name its inventory row carries. */
export function libraryForProductKey(
  key: string,
): LibraryFingerprint | undefined {
  return LIBRARY_FINGERPRINTS.find(
    (lib) =>
      LIBRARY_KEY_BY_NAME.get(lib.name.toLowerCase()) === key.toLowerCase(),
  );
}

export interface DetectedLibrary {
  name: string;
  npmPackage: string;
  version: string;
}

/** cdnjs and Google Hosted Libraries: /ajax/libs/<package>/<version>/. */
const HOSTED_LIBRARY_PATH = /\/ajax\/libs\/([^/?#]+)\/v?\d+\.\d+\.\d+\//i;

/**
 * WordPress core registers each vendor library it bundles with that
 * library's own version as `?ver=`, as in
 * /wp-includes/js/jquery/jquery.min.js?ver=3.7.1. Anywhere else `?ver=` is a
 * theme's or plugin's own version or a cache key, so it is only read under
 * /wp-includes/js/ and only for the file that is the library itself:
 * jquery-migrate.min.js?ver=3.4.1 is not jQuery 3.4.1.
 */
const WORDPRESS_CORE_FILES: Readonly<Record<string, RegExp>> = {
  jquery: /^jquery(?:\.min)?\.js$/i,
  underscore: /^underscore(?:\.min)?\.js$/i,
  lodash: /^lodash(?:\.min)?\.js$/i,
  moment: /^moment(?:\.min)?\.js$/i,
  react: /^react(?:\.min)?\.js$/i,
};
const WORDPRESS_CORE_VERSION =
  /\/wp-includes\/js\/[^?#]*\?(?:[^#]*&)?ver=(\d+\.\d+\.\d+)/i;

/**
 * Whether the URL loads the library itself rather than something that sits
 * next to it. The library has to be the file, the package a CDN URL pins as
 * name@x.y.z, or the package directory of a hosted-library path. A directory
 * that merely shares the name is not enough: /assets/bootstrap/3.2.0/init.js
 * is a site's own start-up script, and it was reported as Bootstrap 3.2.0
 * with Bootstrap's CVEs named against it.
 */
function loadsLibrary(fp: LibraryFingerprint, scriptUrl: string): boolean {
  const path = scriptUrl.split(/[?#]/, 1)[0];
  const fileName = path.slice(path.lastIndexOf("/") + 1);
  if (fp.filePattern.test(fileName)) return true;
  const pinned = new RegExp(
    `(?:^|/)${escapeRegExp(fp.npmPackage)}@v?\\d+\\.\\d+\\.\\d+`,
    "i",
  );
  if (pinned.test(path)) return true;
  const hosted = HOSTED_LIBRARY_PATH.exec(path);
  return !!hosted && fp.filePattern.test(`${hosted[1]}/`);
}

/** The library and exact version a script URL loads, or null. */
export function detectLibrary(scriptUrl: string): DetectedLibrary | null {
  for (const fp of LIBRARY_FINGERPRINTS) {
    if (!fp.filePattern.test(scriptUrl)) continue;
    if (!loadsLibrary(fp, scriptUrl)) continue;
    const version =
      scriptUrl.match(fp.versionPattern)?.[1] ??
      wordpressCoreVersion(fp, scriptUrl);
    if (!version) continue;
    return { name: fp.name, npmPackage: fp.npmPackage, version };
  }
  return null;
}

function wordpressCoreVersion(
  fp: LibraryFingerprint,
  scriptUrl: string,
): string | undefined {
  const file = WORDPRESS_CORE_FILES[fp.npmPackage];
  if (!file) return undefined;
  const path = scriptUrl.split(/[?#]/, 1)[0];
  if (!file.test(path.slice(path.lastIndexOf("/") + 1))) return undefined;
  return WORDPRESS_CORE_VERSION.exec(scriptUrl)?.[1];
}

/**
 * The finding `component` for a detected library: `npm-package@version`.
 * Both library checks set it, which is what lets dedupe merge their two
 * findings about one library without merging two different libraries.
 */
export function libraryComponent(lib: DetectedLibrary): string {
  return `${lib.npmPackage}@${lib.version}`;
}

/**
 * True when version `a` sorts below `b`, in semver order: numeric parts left
 * to right with a missing part read as 0, then a prerelease below the release
 * it leads up to. Shared by both library checks, the OSV interval logic and
 * framework-fingerprint.ts, which compares CMS core versions. The ordering
 * itself is compareSemver in lib/updater/semver.ts, which the app's own update
 * checks use too; this keeps the scanner's name for it.
 *
 * The prerelease used to be read as more numeric parts, so 2.0.0 sorted below
 * 2.0.0-rc.1 and a site on 2.0.0 was reported for an advisory fixed in that
 * release candidate. A leading "v" is ignored rather than read as 0.
 */
export function versionBelow(a: string, b: string): boolean {
  return compareSemver(a, b) < 0;
}

/** Caps how many distinct libraries a page lists, so one with hundreds of script tags stays cheap. */
export const MAX_LIBRARIES_TO_CHECK = 15;

/**
 * The src of every script tag, in document order.
 *
 * Was `<script\b[^>]*\bsrc=...[^>]*>`, the same unbounded splice shape
 * checks/_tag-scan.ts replaced everywhere else: on a body of unterminated
 * <script src=" it took 88 seconds at 32KB. This module is not in allChecks
 * either, so nothing measured it.
 */
const SCRIPT_SRC_ATTR = /\bsrc\s*=\s*["']([^"']+)["']/i;

export interface DetectedScriptLibrary extends DetectedLibrary {
  scriptUrl: string;
}

// Lives here, not in osv-check.ts, so the inventory, the OSV check and the
// corpus all list the SAME libraries without the corpus reaching the database.
export function extractDetectedLibraries(
  html: string,
  baseUrl: string,
): DetectedScriptLibrary[] {
  const seen = new Set<string>();
  const detected: DetectedScriptLibrary[] = [];

  for (const tag of openTags(html, "script")) {
    if (detected.length >= MAX_LIBRARIES_TO_CHECK) break;
    const srcAttr = SCRIPT_SRC_ATTR.exec(tag);
    if (!srcAttr) continue;
    let resolved: URL;
    try {
      resolved = new URL(srcAttr[1], baseUrl);
    } catch {
      continue;
    }
    const scriptUrl = resolved.toString();
    const lib = detectLibrary(scriptUrl);
    if (!lib) continue;
    const key = libraryComponent(lib);
    if (seen.has(key)) continue;
    seen.add(key);
    detected.push({ ...lib, scriptUrl });
  }

  return detected;
}
