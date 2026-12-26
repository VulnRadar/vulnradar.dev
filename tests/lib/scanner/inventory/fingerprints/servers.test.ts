import { describe, expect, it } from "vitest";
import { validateTable } from "@/lib/scanner/inventory/engine";
import { SERVER_FINGERPRINTS } from "@/lib/scanner/inventory/fingerprints/servers";
import {
  loadFixture,
  runFixture,
  runModuleFixtures,
} from "../_fixture-harness";
import { assertTableLinear, detectHeaders } from "./_headers";

const NAMES = SERVER_FINGERPRINTS.map((f) => f.name);

describe("servers table", () => {
  it("is sound", () => {
    expect(validateTable(SERVER_FINGERPRINTS)).toEqual([]);
  });

  it("holds only linear patterns", () => {
    assertTableLinear(SERVER_FINGERPRINTS);
  });

  it("has a fixture for every product", () => {
    const covered = new Set<string>();
    for (const slug of [
      "redmine-passenger-apache-ubuntu",
      "nginx-plain-1.18.0",
      "tomcat-coyote-jetty-kestrel",
      "jetty-parenthesized-banner",
      "kestrel-banner",
      "openresty-banner",
      "litespeed-banner",
      "caddy-banner",
      "microsoft-iis-10-banner",
      "gunicorn-banner",
      "waitress-banner",
      "werkzeug-python-token",
      "apache-centos-openssl-token",
      "lighttpd-banner",
      "apache-traffic-server-banner",
      "cherokee-banner",
      "h2o-banner",
      "ibm-http-server-banner",
      "rompager-banner",
      "glassfish-banner",
      "resin-banner",
      "couchdb-banner",
      "tornado-banner",
      "twisted-banner",
      "aiohttp-banner",
      "zope-banner",
      "webrick-banner",
      "squid-banner",
      "apache-module-tokens",
    ]) {
      for (const must of loadFixture(slug).expect.must) covered.add(must.name);
    }
    expect(NAMES.filter((name) => !covered.has(name))).toEqual([]);
  });
});

runModuleFixtures(SERVER_FINGERPRINTS, NAMES);

describe("distro-patched banners (SI-08)", () => {
  it("reads Passenger 6.0.17 and Apache 2.4.41 patched by Ubuntu from the redmine capture", () => {
    const found = new Map(
      runFixture(
        loadFixture("redmine-passenger-apache-ubuntu"),
        SERVER_FINGERPRINTS,
      ).map((d) => [d.name, d]),
    );
    expect(found.get("Phusion Passenger")).toMatchObject({
      version: "6.0.17",
      versionKind: "exact",
    });
    expect(found.get("Apache HTTP Server")).toMatchObject({
      version: "2.4.41",
      patchedBy: "Ubuntu",
    });
    // The version came from X-Powered-By, so no distro owns it.
    expect(found.get("Phusion Passenger")?.patchedBy).toBeUndefined();
  });

  it("leaves a plain banner unpatched", () => {
    const [nginx] = runFixture(
      loadFixture("nginx-plain-1.18.0"),
      SERVER_FINGERPRINTS,
    );
    expect(nginx).toMatchObject({ name: "nginx", version: "1.18.0" });
    expect(nginx.patchedBy).toBeUndefined();
  });

  it("tags both the Apache and the OpenSSL token of one CentOS banner", () => {
    const found = new Map(
      runFixture(
        loadFixture("apache-centos-openssl-token"),
        SERVER_FINGERPRINTS,
      ).map((d) => [d.name, d]),
    );
    expect(found.get("Apache HTTP Server")?.patchedBy).toBe("CentOS");
    expect(found.get("OpenSSL")?.patchedBy).toBe("CentOS");
  });
});

// The banner grammar: one row per header value a server really sends. The
// first twenty rows are the keys of the table this replaced, each of which has
// to keep naming the same product in the same category.
describe("banner grammar", () => {
  const rows: [string, string, string, string, string?][] = [
    ["server", "nginx/1.18.0", "nginx", "server", "1.18.0"],
    ["server", "nginx", "nginx", "server"],
    ["server", "openresty/1.19.3.1", "OpenResty", "server", "1.19.3.1"],
    [
      "server",
      "Apache/2.4.41 (Ubuntu)",
      "Apache HTTP Server",
      "server",
      "2.4.41",
    ],
    ["server", "Apache", "Apache HTTP Server", "server"],
    ["server", "Microsoft-IIS/10.0", "Microsoft IIS", "server", "10.0"],
    ["server", "Microsoft-IIS/7.5", "Microsoft IIS", "server", "7.5"],
    ["server", "LiteSpeed", "LiteSpeed", "server"],
    ["server", "Caddy", "Caddy", "server"],
    ["server", "Jetty/9.4.51.v20230217", "Jetty", "server", "9.4.51"],
    ["server", "Jetty(9.4.51.v20230217)", "Jetty", "server", "9.4.51"],
    ["server", "Jetty(winstone-2.8)", "Jetty", "server"],
    ["server", "Apache Tomcat/9.0.84", "Apache Tomcat", "server", "9.0.84"],
    ["server", "Apache-Tomcat/8.5.99", "Apache Tomcat", "server", "8.5.99"],
    ["server", "Tomcat/7.0.109", "Apache Tomcat", "server", "7.0.109"],
    ["server", "Apache-Coyote/1.1", "Apache Tomcat", "server"],
    ["server", "Kestrel", "Kestrel", "server"],
    ["server", "gunicorn/20.1.0", "Gunicorn", "server", "20.1.0"],
    ["server", "gunicorn", "Gunicorn", "server"],
    ["server", "waitress", "Waitress", "server"],
    ["server", "Werkzeug/2.0.1 Python/3.9.5", "Werkzeug", "framework", "2.0.1"],
    ["server", "Werkzeug/2.0.1 Python/3.9.5", "Python", "runtime", "3.9.5"],
    ["server", "BaseHTTP/0.6 Python/3.8.10", "Python", "runtime", "3.8.10"],
    [
      "server",
      "Apache/2.4.6 (CentOS) OpenSSL/1.0.2k-fips",
      "OpenSSL",
      "runtime",
      "1.0.2k",
    ],
    [
      "server",
      "Apache/2.2.22 (Debian) Phusion_Passenger/4.0.53",
      "Phusion Passenger",
      "server",
      "4.0.53",
    ],
    [
      "server",
      "nginx/1.24.0 + Phusion Passenger(R) 6.0.17",
      "Phusion Passenger",
      "server",
      "6.0.17",
    ],
    ["server", "Passenger/5.0.30", "Phusion Passenger", "server", "5.0.30"],
    [
      "x-powered-by",
      "Phusion Passenger(R) 6.0.17",
      "Phusion Passenger",
      "server",
      "6.0.17",
    ],
    [
      "x-powered-by",
      "Phusion Passenger 6.0.17",
      "Phusion Passenger",
      "server",
      "6.0.17",
    ],
  ];

  it.each(rows)("%s: %s names %s", (header, value, name, category, version) => {
    const found = detectHeaders(SERVER_FINGERPRINTS, { [header]: value }).find(
      (d) => d.name === name,
    );
    expect(found).toBeDefined();
    expect(found?.category).toBe(category);
    expect(found?.version).toBe(version);
    expect(found?.confidence).toBeGreaterThanOrEqual(85);
  });

  it("names Tomcat from the connector alone, below certain and with no version", () => {
    const [tomcat] = detectHeaders(SERVER_FINGERPRINTS, {
      server: "Apache-Coyote/1.1",
    });
    expect(tomcat).toMatchObject({ name: "Apache Tomcat", confidence: 85 });
    expect(tomcat.version).toBeUndefined();
  });

  it("implies Python from a WSGI server", () => {
    for (const server of ["gunicorn/20.1.0", "waitress", "Werkzeug/2.0.1"]) {
      const python = detectHeaders(SERVER_FINGERPRINTS, { server }).find(
        (d) => d.name === "Python",
      );
      expect(python?.version).toBeUndefined();
      expect(python?.evidence.join(" ")).toContain("implied by");
    }
  });

  it("keeps a three-component version exact and a two-component one the table asks for", () => {
    const [nginx] = detectHeaders(SERVER_FINGERPRINTS, {
      server: "nginx/1.18",
    });
    expect(nginx.versionKind).toBe("partial");
    const [iis] = detectHeaders(SERVER_FINGERPRINTS, {
      server: "Microsoft-IIS/10.0",
    });
    expect(iis.versionKind).toBe("exact");
  });

  it("names no product from a banner that merely contains the word", () => {
    for (const server of [
      "CPython/3.8",
      "mod_passenger/5.0",
      "mynginx-proxy",
      "Apache-Something/2.0",
      "cloudflare",
      "",
    ]) {
      expect(detectHeaders(SERVER_FINGERPRINTS, { server })).toEqual([]);
    }
  });

  it("keeps Tomcat's own banners out of the Apache HTTP Server entry", () => {
    for (const server of ["Apache-Coyote/1.1", "Apache Tomcat/9.0.84"]) {
      expect(
        detectHeaders(SERVER_FINGERPRINTS, { server }).map((d) => d.name),
      ).toEqual(["Apache Tomcat"]);
    }
  });

  it("does not read an unbounded run as a version", () => {
    const [nginx] = detectHeaders(SERVER_FINGERPRINTS, {
      server: `nginx/1.${"9".repeat(5000)}`,
    });
    expect(nginx?.name).toBe("nginx");
    // normalizeVersion bounds what it keeps.
    expect((nginx.version ?? "").length).toBeLessThanOrEqual(64);
  });
});
