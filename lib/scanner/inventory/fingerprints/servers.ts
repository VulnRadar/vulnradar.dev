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
