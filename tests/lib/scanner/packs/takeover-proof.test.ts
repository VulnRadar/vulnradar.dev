import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  OTHER_SERVICES,
  SERVICE_LIST,
  pack,
} from "@/lib/scanner/packs/takeover-proof";
import { PACKS } from "@/lib/scanner/packs";
import {
  DNS_MAIN_RESPONSE_CHARS,
  runDnsPacks,
} from "@/lib/scanner/probe-runner";
import { extractCheckId } from "@/lib/scanner/check-id";
import { assertLinear } from "../inventory/_assert-linear";
import { casesWith, storedDns } from "../corpus/_probe-fixtures";
import type {
  DnsAnswer,
  DnsPackContext,
  DnsLookupType,
} from "@/lib/scanner/packs/types";
import type { DnsRecords } from "@/lib/scanner/dns-records";

/**
 * The takeover-proof pack: a CNAME to a service plus that service's own
 * statement that the name is free. The corpus cases under
 * tests/fixtures/scanner-corpus/takeover-proof are the real-shaped answers;
 * this file holds the rules around them.
 */

const CHECKS = pack.dnsChecks;
const byId = (id: string) => CHECKS.find((c) => c.id === id)!;
const cases = casesWith("dns.json").filter((c) =>
  c.id.startsWith("takeover-proof/"),
);

const expectOf = (dir: string) =>
  JSON.parse(readFileSync(path.join(dir, "expect.json"), "utf8")) as {
    kind: string;
    mustFire: string[];
    mustNotFire: string[] | "*";
  };

const records = (cname: string[]): DnsRecords => ({
  hostname: "app.example.test",
  resolvedAt: "2026-01-01T00:00:00.000Z",
  a: [],
  aaaa: [],
  cname,
  mx: [],
  ns: [],
  txt: [],
  caa: [],
  soa: null,
});

function ctxOf(
  chain: string[],
  main: { status: number; body: string } | null,
  answer: DnsAnswer<DnsLookupType> = { error: "ENOTFOUND" },
): DnsPackContext {
  const asked: string[] = [];
  const ctx: DnsPackContext = {
    hostname: "app.example.test",
    records: records(chain.slice(0, 1)),
    cnameChain: chain,
    resolve: (async (name: string, type: string) => {
      asked.push(`${type} ${name}`);
      return answer;
    }) as DnsPackContext["resolve"],
    mainResponse: main && { ...main, headers: new Headers() },
  };
  (ctx as DnsPackContext & { asked: string[] }).asked = asked;
  return ctx;
}

describe("the takeover-proof pack", () => {
  it("is 16 dns checks for one service each, one for the rest, and nothing else", () => {
    expect(CHECKS).toHaveLength(17);
    expect(SERVICE_LIST).toHaveLength(16);
    for (const list of [
      pack.pageChecks,
      pack.tlsChecks,
      pack.pathProbes,
      pack.referenced,
    ])
      expect(list).toEqual([]);
  });

  it("is registered with the other packs", () => {
    expect(PACKS).toContain(pack);
  });

  it("gives every check the metadata a developer can act on", () => {
    for (const c of CHECKS) {
      expect(c.id, c.id).toMatch(/^takeover-[a-z0-9-]+$/);
      expect(c.category).toBe("dns");
      expect(c.dedupeGroup).toBe("subdomain-takeover");
      expect(c.cwe).toMatch(/^CWE-\d+$/);
      expect(c.owasp).toMatch(/^A\d\d:2021$/);
      expect(c.fixSteps.length).toBeGreaterThanOrEqual(3);
      expect(c.codeExamples.length).toBeGreaterThan(0);
      expect(c.evidenceNote, c.id).toMatch(/Claiming it was not tried\.$/);
      expect(c.seoDescription!.length, c.id).toBeGreaterThanOrEqual(90);
      expect(c.seoDescription!.length, c.id).toBeLessThanOrEqual(150);
      for (const ref of c.references) expect(ref).toMatch(/^https:\/\//);
      expect(c.references.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("calls a check observed only where the service said so itself", () => {
    for (const s of SERVICE_LIST) {
      const c = CHECKS.find((x) => x.title.includes(s.name))!;
      expect(c.evidenceClass).toBe(s.unclaimed ? "observed" : "inferred");
      expect(c.severity).toBe("high");
      expect(c.tier).toBe(s.unclaimed ? "exploitable" : "hardening");
    }
  });

  it("writes copy without dashes or middle dots", () => {
    for (const c of CHECKS) {
      const text = JSON.stringify([
        c.title,
        c.shortTitle,
        c.description,
        c.riskImpact,
        c.explanation,
        c.fixSteps,
        c.seoDescription,
        c.evidenceNote,
      ]);
      expect(text, c.id).not.toMatch(/[—–·]/);
    }
  });

  it("says in each overlapping check how it differs from the weaker one", () => {
    for (const id of [
      "takeover-github-pages",
      "takeover-heroku",
      "takeover-fastly",
      "takeover-pantheon",
      "takeover-shopify",
    ])
      expect(byId(id).explanation).toContain("subdomain-takeover-fingerprint");
    expect(byId("takeover-azure-cloudapp").explanation).toContain(
      "Dangling CNAME Record",
    );
  });
});

describe("the fingerprints", () => {
  it("run in linear time", () => {
    for (const s of [...SERVICE_LIST, ...OTHER_SERVICES]) {
      assertLinear(s.target);
      if (s.unclaimed) assertLinear(s.unclaimed);
    }
  });

  it("stay inside the per-check time budget on a full-size answer", async () => {
    const adversarial = "<p>There isn't a GitHub Pages site ".repeat(
      Math.floor(DNS_MAIN_RESPONSE_CHARS / 36),
    );
    for (const c of CHECKS) {
      const started = performance.now();
      await c.run(
        ctxOf(["a.github.io", "a.herokudns.com"], {
          status: 404,
          body: adversarial,
        }),
      );
      expect(performance.now() - started, c.id).toBeLessThan(100);
    }
  });
});

describe("the corpus cases", () => {
  it("has a true positive and a look-alike for every check", () => {
    const kinds = (id: string) =>
      new Set(
        cases
          .filter((c) => {
            const e = expectOf(c.dir);
            return (
              e.mustFire.includes(id) ||
              (e.mustNotFire === "*" ? false : e.mustNotFire.includes(id))
            );
          })
          .map((c) => expectOf(c.dir).kind),
      );
    for (const c of CHECKS)
      expect([...kinds(c.id)].sort(), c.id).toEqual([
        "look-alike",
        "true-positive",
      ]);
  });

  for (const c of cases) {
    it(`${c.id} runs through the real runner`, async () => {
      const { records: rec, lookup } = storedDns(c);
      const findings = await runDnsPacks({
        records: rec,
        url: c.response.url,
        mainResponse: async () => ({
          status: c.response.status,
          headers: c.headers,
          body: c.body,
        }),
        lookup,
        packs: [pack],
      });
      const { kind, mustFire } = expectOf(c.dir);
      if (kind === "look-alike") {
        expect(findings.map((f) => f.title)).toEqual([]);
        return;
      }
      expect(findings.map((f) => extractCheckId(f.id))).toEqual(mustFire);
      const [finding] = findings;
      // The evidence names the host and what was seen.
      expect(finding!.evidence).toContain("app.example.test");
      expect(finding!.evidence).toMatch(
        /answered \d{3} with "[^"]+"|does not exist in DNS \(NXDOMAIN\)/,
      );
      expect(finding!.detectionMethod).toBe("dns-record");
    });
  }
});

describe("what a check refuses to call a takeover", () => {
  const github = () => byId("takeover-github-pages");
  const message = "<h1>There isn't a GitHub Pages site here.</h1>";

  it("fires on the CNAME and the text, and quotes the text", async () => {
    const hit = await github().run(
      ctxOf(["site.github.io"], { status: 404, body: message }),
    );
    expect(hit).toMatchObject({
      evidence: expect.stringContaining("answered 404 with \"There isn't"),
      excerpts: [{ value: "There isn't a GitHub Pages site here." }],
    });
  });

  it("stays quiet without the CNAME", async () => {
    expect(
      await github().run(ctxOf([], { status: 404, body: message })),
    ).toBeNull();
    expect(
      await github().run(
        ctxOf(["site.github.io.evil.test"], { status: 404, body: message }),
      ),
    ).toBeNull();
    expect(
      await github().run(
        ctxOf(["notgithub.io"], { status: 404, body: message }),
      ),
    ).toBeNull();
  });

  it("stays quiet on a success answer, a long page or no response", async () => {
    expect(
      await github().run(
        ctxOf(["site.github.io"], { status: 200, body: message }),
      ),
    ).toBeNull();
    expect(
      await github().run(
        ctxOf(["site.github.io"], {
          status: 404,
          body: message + "x".repeat(30_001),
        }),
      ),
    ).toBeNull();
    expect(await github().run(ctxOf(["site.github.io"], null))).toBeNull();
  });

  it("names the smaller service that says the name is free", async () => {
    const other = byId("takeover-other-service");
    const said: Record<string, [string, string]> = {
      Ghost: ["a.ghost.io", "Failed to resolve DNS path for this host"],
      ReadMe: [
        "a.readme.io",
        "The creators of this project are still working on making everything perfect!",
      ],
      YouTrack: [
        "a.youtrack.cloud",
        "a.youtrack.cloud is not a registered InCloud YouTrack",
      ],
      Canny: [
        "a.canny.io",
        "There is no such company. Did you enter the right URL?",
      ],
      Uberflip: [
        "read.uberflip.com",
        "The URL you've accessed does not provide a hub.",
      ],
      Pingdom: ["stats.pingdom.com", "Sorry, couldn't find the status page"],
      SurveySparrow: ["a.surveysparrow.com", "Account not found."],
      "Hatena Blog": ["hatenablog.com", "404 Blog is not found"],
      Worksites: [
        "a.worksites.net",
        "Hello! Sorry, but the website you&rsquo;re looking for doesn&rsquo;t exist.",
      ],
      UptimeRobot: ["stats.uptimerobot.com", "page not found"],
      Strikingly: ["s.strikinglydns.com", "PAGE NOT FOUND."],
      Helpjuice: [
        "a.helpjuice.com",
        "We could not find what you're looking for.",
      ],
      Anima: ["a.animaapp.io", "The page you were looking for does not exist."],
      Gemfury: ["a.furyns.com", "404: This page could not be found."],
      "Agile CRM": [
        "a.agilecrm.com",
        "Sorry, this page is no longer available.",
      ],
    };
    expect(Object.keys(said)).toEqual(OTHER_SERVICES.map((s) => s.name));
    for (const s of OTHER_SERVICES) {
      const [cname, text] = said[s.name]!;
      const ask = (path: string, chain = [cname]) =>
        other.run({
          ...ctxOf(chain, { status: 404, body: `<p>${text}</p>` }),
          path,
        });
      expect(await ask("/"), s.name).toMatchObject({
        evidence: expect.stringContaining(`${cname} (${s.name})`),
      });
      expect(await ask("/", ["elsewhere.test"]), s.name).toBeNull();
      expect((await ask("/old")) === null, s.name).toBe(s.atRoot === true);
    }
  });

  it("needs the text for a service whose names always resolve", async () => {
    const ctx = ctxOf(["site.github.io"], { status: 404, body: "Not found" });
    expect(await github().run(ctx)).toBeNull();
    expect((ctx as unknown as { asked: string[] }).asked).toEqual([]);
  });

  it("calls an NXDOMAIN target a takeover only when it ends the chain", async () => {
    const tm = byId("takeover-azure-traffic-manager");
    const hit = await tm.run(ctxOf(["acme.trafficmanager.net"], null));
    expect(hit).toMatchObject({
      evidence: expect.stringContaining("does not exist in DNS (NXDOMAIN)"),
    });
    expect(
      await tm.run(ctxOf(["acme.trafficmanager.net", "elsewhere.test"], null)),
    ).toBeNull();
  });

  it("does not read a spent budget, a failed lookup or a missing record as NXDOMAIN", async () => {
    const tm = byId("takeover-azure-traffic-manager");
    for (const error of ["budget", "failed", "ENODATA"] as const)
      expect(
        await tm.run(ctxOf(["acme.trafficmanager.net"], null, { error })),
      ).toBeNull();
    expect(
      await tm.run(
        ctxOf(["acme.trafficmanager.net"], null, { records: ["192.0.2.1"] }),
      ),
    ).toBeNull();
  });

  it("asks at most one extra question", async () => {
    const ctx = ctxOf(["acme.trafficmanager.net"], null);
    await byId("takeover-azure-traffic-manager").run(ctx);
    expect((ctx as unknown as { asked: string[] }).asked).toEqual([
      "a acme.trafficmanager.net",
    ]);
  });
});
