import type { Fingerprint, Rule } from "../types";

/**
 * Web servers, application servers and the version tokens they print.
 *
 * Every rule here reads one header with its own pattern, because a Server
 * value is not one grammar: `Phusion Passenger(R) 6.0.17`, `Jetty(9.4.51.v20230217)`,
 * `Apache-Coyote/1.1` and `Kestrel` all carry a product and none of them is
 * `Name/1.2.3`. A single "Name/version" parser missed all four.
 *
 * The distro tag in `Apache/2.4.41 (Ubuntu)` is not read here: the engine
 * takes the parenthesised token from the Server header the version came from
 * and reports it as `patchedBy`, which is what caps the CVE finding later.
 */

/**
 * A version as a banner prints it, with any packaging suffix
 * (`1.0.2k-fips`, `1.18.0-0ubuntu1`) kept for `normalizeVersion` to judge.
 * The tail is bounded, so a hostile header cannot make it run long.
 */
const VERSION = String.raw`(\d+(?:\.\d+)*[\w+~-]{0,24})`;

/**
 * `Name` or `Name/1.2.3` as its own token: not the end of a longer word
 * (`mod_passenger`, `CPython`) and not the start of one (`Apache-Coyote`).
 */
function banner(name: string, guard = ""): RegExp {
  return new RegExp(
    String.raw`(?<![\w.-])${name}(?:/${VERSION})?(?![\w-])${guard}`,
    "i",
  );
}

function server(match: RegExp, weight: number, minComponents?: number): Rule {
  return {
    in: "header",
    name: "server",
    match,
    version: { group: 1, ...(minComponents ? { minComponents } : {}) },
    weight,
    provenance: "fixture",
  };
}

/** A Server banner rule taken from webappanalyzer. */
function known(
  technology: string,
  match: RegExp,
  minComponents?: number,
): Rule {
  return {
    ...server(match, 99, minComponents),
    provenance: "wappalyzer",
    source: { upstream: "webappanalyzer", technology },
  };
}

const JAVA = [{ name: "Java", category: "language" }] as const;
const PYTHON = [{ name: "Python", category: "runtime" }] as const;

export const SERVER_FINGERPRINTS: readonly Fingerprint[] = [
  {
    name: "nginx",
    category: "server",
    rules: [server(banner("nginx"), 99)],
  },
  {
    name: "OpenResty",
    category: "server",
    rules: [server(banner("openresty"), 99)],
  },
  {
    name: "Apache HTTP Server",
    category: "server",
    // `Apache-Coyote` is Tomcat's connector and `Apache Tomcat` is Tomcat, so
    // both are left to the Tomcat entry.
    rules: [server(banner("Apache", String.raw`(?!\s+Tomcat)`), 99)],
  },
  {
    name: "Microsoft IIS",
    category: "server",
    // IIS prints two components ("10.0"), which is all it ever has.
    rules: [server(banner("Microsoft-IIS"), 99, 2)],
  },
  {
    name: "LiteSpeed",
    category: "server",
    rules: [server(banner("LiteSpeed"), 99)],
  },
  {
    name: "Caddy",
    category: "server",
    rules: [server(banner("Caddy"), 99)],
  },
  {
    name: "Jetty",
    category: "server",
    rules: [
      // Both `Jetty/9.x` and `Jetty(9.4.51.v20230217)`; `Jetty(winstone-2.8)`
      // (Jenkins) is still Jetty, with no version to read.
      server(/(?<![\w.-])Jetty(?:[/(]\s{0,2}(\d+(?:\.\d+)*))?/i, 99),
    ],
  },
  {
    name: "Apache Tomcat",
    category: "server",
    rules: [
      server(
        new RegExp(
          String.raw`(?<![\w.-])(?:Apache[ -])?Tomcat(?:/${VERSION})?(?![\w-])`,
          "i",
        ),
        99,
      ),
      {
        // The connector name is not a Tomcat version, and JBoss Web sends it
        // too, so it names the product without a version and without certainty.
        in: "header",
        name: "server",
        match: /(?<![\w.-])Apache-Coyote(?![\w-])/i,
        weight: 85,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "Kestrel",
    category: "server",
    rules: [server(banner("Kestrel"), 99)],
  },
  {
    name: "Gunicorn",
    category: "server",
    implies: PYTHON,
    rules: [server(banner("gunicorn"), 99)],
  },
  {
    name: "Waitress",
    category: "server",
    implies: PYTHON,
    rules: [server(banner("waitress"), 99)],
  },
  {
    name: "Werkzeug",
    category: "framework",
    implies: PYTHON,
    rules: [server(banner("Werkzeug"), 99)],
  },
  {
    name: "lighttpd",
    category: "server",
    rules: [known("lighttpd", banner("lighttpd"))],
  },
  {
    name: "Apache Traffic Server",
    category: "server",
    // The banner is only "ATS", so it counts as the whole value or not at all.
    rules: [known("Apache Traffic Server", /^ATS(?:\/(\d+(?:\.\d+)*))?$/)],
  },
  {
    name: "Cherokee",
    category: "server",
    rules: [known("Cherokee", banner("Cherokee"))],
  },
  {
    name: "H2O",
    category: "server",
    rules: [known("H2O", new RegExp(String.raw`^h2o(?:/${VERSION})?$`))],
  },
  {
    name: "IBM HTTP Server",
    category: "server",
    rules: [known("IBM HTTP Server", banner("IBM_HTTP_Server"))],
  },
  {
    name: "Squid",
    category: "server",
    // `4.10` is a whole Squid version. A reverse proxy names itself in Via.
    rules: [
      server(banner("squid"), 99, 2),
      {
        in: "header",
        name: "via",
        match: /\(squid\/(\d+(?:\.\d+)+)/,
        version: { group: 1, minComponents: 2 },
        weight: 97,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "RomPager",
    category: "server",
    // The web server inside many routers. It prints two components.
    rules: [server(banner("RomPager"), 99, 2)],
  },
  {
    name: "GlassFish",
    category: "server",
    implies: JAVA,
    rules: [
      known(
        "GlassFish",
        /GlassFish(?: Server)?(?: Open Source Edition)?(?:\s{1,4}(\d+(?:\.\d+)*))?/,
      ),
    ],
  },
  {
    name: "Resin",
    category: "server",
    implies: JAVA,
    rules: [known("Resin", new RegExp(String.raw`^Resin(?:/${VERSION})?`))],
  },
  {
    name: "Apache CouchDB",
    category: "application",
    rules: [known("CouchDB", banner("CouchDB"))],
  },
  {
    name: "Tornado",
    category: "server",
    implies: PYTHON,
    // `6.1` is a whole Tornado version.
    rules: [known("TornadoServer", banner("TornadoServer"), 2)],
  },
  {
    name: "Twisted",
    category: "server",
    implies: PYTHON,
    rules: [known("TwistedWeb", banner("TwistedWeb"))],
  },
  {
    name: "aiohttp",
    category: "server",
    implies: PYTHON,
    rules: [server(banner("aiohttp"), 99)],
  },
  {
    name: "Zope",
    category: "server",
    implies: PYTHON,
    rules: [known("Zope", /^Zope\/\((\d+(?:\.\d+)*)/)],
  },
  {
    name: "mod_wsgi",
    category: "server",
    implies: PYTHON,
    // `3.4` is a whole version of the 3.x line.
    rules: [known("mod_wsgi", banner("mod_wsgi"), 2)],
  },
  {
    name: "mod_perl",
    category: "server",
    rules: [known("mod_perl", banner("mod_perl"))],
  },
  {
    name: "mod_jk",
    category: "server",
    rules: [known("mod_jk", banner("mod_jk"))],
  },
  {
    name: "WEBrick",
    category: "server",
    implies: [{ name: "Ruby", category: "language" }],
    rules: [known("WEBrick", banner("WEBrick"))],
  },
  {
    name: "Phusion Passenger",
    category: "server",
    // `Phusion Passenger(R) 6.0.17` (X-Powered-By), `Phusion_Passenger/4.0.53`
    // and `Passenger/5.0.30` (Server).
    rules: (["x-powered-by", "server"] as const).map((name): Rule => ({
      in: "header",
      name,
      match: new RegExp(
        String.raw`(?<![\w.-])(?:Phusion[_ ])?Passenger(?:\(R\))?(?:[\s/]+${VERSION})?`,
        "i",
      ),
      version: { group: 1 },
      weight: 99,
      provenance: "fixture",
    })),
  },
  {
    name: "OpenSSL",
    category: "runtime",
    // Only a token with a version: a bare "OpenSSL" in a banner says nothing
    // about which release.
    rules: [
      server(new RegExp(String.raw`(?<![\w.-])OpenSSL/${VERSION}`, "i"), 99),
    ],
  },
  {
    name: "Python",
    category: "runtime",
    // `CPython/3.8` is not matched: it is a different token.
    rules: [
      server(new RegExp(String.raw`(?<![\w.-])Python/${VERSION}`, "i"), 99),
    ],
  },
];
