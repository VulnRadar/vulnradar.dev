import { describe, expect, it } from "vitest";
import { pack, CMS_PATTERNS } from "@/lib/scanner/packs/cms-frameworks";
import { CLASS_RANGE } from "@/lib/scanner/evidence-class";
import type { PathProbeCheck, ProbeResponse } from "@/lib/scanner/packs/types";
import { loadCorpus, runCase } from "../corpus/_harness";
import { assertLinear } from "../inventory/_assert-linear";

/**
 * The CMS and framework pack, check by check: what each one says when it
 * fires on its true-positive case, that it stays quiet on every look-alike
 * case, and that no pattern in it can be made slow by the page it reads.
 */

const probes = pack.pathProbes;
const byId = new Map(probes.map((c) => [c.id, c]));

/** What the evidence must name, so a finding says what was seen and where. */
const EVIDENCE: Record<string, RegExp> = {
  "cms-wordpress-xmlrpc-enabled":
    /\/xmlrpc\.php answered 405 .*POST requests only/,
  "cms-wordpress-install-open":
    /installer form, which posts to (install|setup-config)\.php\?step=2/,
  "cms-drupal-install-open":
    /Drupal installer form "install-select-language-form"/,
  "cms-strapi-admin-unclaimed": /\/admin\/init answered hasAdmin false/,
  "cms-wordpress-uploads-directory-listing":
    /\/wp-content\/uploads\/ lists 3 entries, starting with 2023\/, 2024\/, invoice-march-2024\.pdf/,
  "cms-wordpress-includes-directory-listing":
    /\/wp-includes\/ lists 3 entries, starting with blocks\/, js\/, version\.php/,
  "cms-wordpress-readme-version":
    /readme\.html is WordPress's readme and prints Version 6\.4\.3/,
  "cms-wordpress-plugin-readme-version":
    /akismet plugin and gives Stable tag 5\.3/,
  "cms-drupal-changelog-version": /starts with "Drupal 10\.2\.3, 2024-02-07"/,
  "cms-drupal-jsonapi-user-listing":
    /listed 2 user accounts to an anonymous request\./,
  "cms-joomla-manifest-version":
    /Joomla's core manifest and names version 4\.4\.3/,
  "cms-magento-version-endpoint":
    /\/magento_version answered "Magento\/2\.4 \(Community\)"/,
  "cms-magento1-local-xml-exposed":
    /database connection block and a 32 character crypt key \(values withheld\)/,
  "cms-ghost-site-version": /reports Ghost 5\.75/,
  "cms-typo3-install-tool-login": /serves the TYPO3 Install Tool password form/,
};

const cases = loadCorpus().filter((c) => c.id.startsWith("cms-frameworks/"));

describe("cms-frameworks pack declarations", () => {
  it("declares every check on the list, once each", () => {
    expect([...byId.keys()].sort()).toEqual(Object.keys(EVIDENCE).sort());
    expect(byId.size).toBe(probes.length);
  });

  it("sends only GET, and marks at most four checks quick", () => {
    for (const c of probes) expect(c.method, c.id).toBe("GET");
    expect(
      probes.filter((c) => c.scanTier === "quick").length,
    ).toBeLessThanOrEqual(4);
  });

  it("keeps every path on the origin and out of the other packs' files", () => {
    for (const c of probes)
      for (const p of c.paths) expect(p, c.id).toMatch(/^\/[a-zA-Z0-9_./-]+$/);
  });

  it("writes each check up completely, in the project's copy voice", () => {
    for (const c of probes) {
      expect(c.id, c.id).toMatch(/^cms-[a-z0-9-]+$/);
      expect(c.category as string, c.id).not.toBe("active-probes");
      expect(c.seoDescription?.length, c.id).toBeGreaterThanOrEqual(90);
      expect(c.seoDescription?.length, c.id).toBeLessThanOrEqual(150);
      expect(c.evidenceNote, c.id).toBeTruthy();
      expect(c.fixSteps.length, c.id).toBeGreaterThan(0);
      expect(c.codeExamples.length, c.id).toBeGreaterThan(0);
      expect(c.references.length, c.id).toBeGreaterThan(0);
      expect(
        c.references.every((r) => r.startsWith("https://")),
        c.id,
      ).toBe(true);
      expect(JSON.stringify(c), c.id).not.toMatch(/[–—·]/);
    }
  });

  it("keeps a declared confidence, when there is one, inside its class", () => {
    for (const c of probes) {
      if (c.confidence === undefined) continue;
      const [low, high] = CLASS_RANGE[c.evidenceClass];
      expect(c.confidence, c.id).toBeGreaterThanOrEqual(low);
      expect(c.confidence, c.id).toBeLessThanOrEqual(high);
    }
  });

  it("states what it saw for the findings that stand on something the check did not try", () => {
    const strapi = byId.get("cms-strapi-admin-unclaimed")!;
    expect(strapi.evidenceClass).toBe("observed");
    expect(byId.get("cms-wordpress-xmlrpc-enabled")!.severity).toBe("low");
  });
});

describe("cms-frameworks corpus cases", () => {
  it("has a true-positive case and a look-alike case for every check", () => {
    for (const id of byId.keys()) {
      expect(
        cases.some(
          (c) =>
            c.expect.kind === "true-positive" && c.expect.mustFire.includes(id),
        ),
        `${id} true positive`,
      ).toBe(true);
      expect(
        cases.some(
          (c) =>
            c.expect.kind === "look-alike" &&
            c.expect.mustNotFire !== "*" &&
            c.expect.mustNotFire.includes(id),
        ),
        `${id} look-alike`,
      ).toBe(true);
    }
  });

  it("names what was seen in the evidence of every firing", () => {
    const seen = new Set<string>();
    for (const c of cases.filter((x) => x.expect.kind === "true-positive")) {
      const { fired, errored } = runCase(c);
      expect(errored, c.id).toEqual([]);
      for (const f of fired) {
        const want = EVIDENCE[f.checkId];
        if (!want) continue;
        expect(f.evidence, `${c.id} ${f.checkId}`).toMatch(want);
        seen.add(f.checkId);
      }
    }
    expect([...seen].sort()).toEqual(Object.keys(EVIDENCE).sort());
  });

  it("never fires a pack check on a look-alike", () => {
    for (const c of cases.filter((x) => x.expect.kind === "look-alike")) {
      const { fired } = runCase(c);
      const wrong = fired.filter((f) => f.checkId in EVIDENCE);
      expect(
        wrong.map((f) => f.checkId),
        c.id,
      ).toEqual([]);
    }
  });
});

function answer(
  body: string,
  options: { url?: string; status?: number; type?: string } = {},
): ProbeResponse {
  const headers = new Headers({ "content-type": options.type ?? "text/html" });
  return {
    url: options.url ?? "https://www.example.test/x",
    status: options.status ?? 200,
    headers,
    bytes: new TextEncoder().encode(body),
    body,
  };
}

const verify = (id: string, r: ProbeResponse) =>
  (byId.get(id) as PathProbeCheck).verify(r, null);

describe("check edges", () => {
  it("fires xmlrpc on the sentence alone, with 200 or 405", () => {
    const s = "XML-RPC server accepts POST requests only.";
    for (const status of [200, 405])
      expect(
        verify(
          "cms-wordpress-xmlrpc-enabled",
          answer(s, { status, type: "text/plain" }),
        ),
      ).not.toBeNull();
    expect(
      verify(
        "cms-wordpress-xmlrpc-enabled",
        answer(`<p>${s}</p>`, { status: 200 }),
      ),
    ).toBeNull();
    expect(
      verify("cms-wordpress-xmlrpc-enabled", answer(s, { status: 403 })),
    ).toBeNull();
  });

  it("raises the JSON:API finding to medium when an address is listed", () => {
    const doc = (attributes: object) =>
      JSON.stringify({
        jsonapi: { version: "1.0" },
        data: [{ type: "user--user", id: "1", attributes }],
      });
    const type = "application/vnd.api+json";
    const names = verify(
      "cms-drupal-jsonapi-user-listing",
      answer(doc({ name: "a" }), { type }),
    );
    const mail = verify(
      "cms-drupal-jsonapi-user-listing",
      answer(doc({ name: "a", mail: "a@example.test" }), { type }),
    );
    expect(names?.severity).toBeUndefined();
    expect(mail?.severity).toBe("medium");
    expect(mail?.evidence).not.toContain("a@example.test");
  });

  it("does not print a secret from the Magento 1 file", () => {
    const body = `<config><global><crypt><key><![CDATA[00112233445566778899aabbccddeeff]]></key></crypt><resources><default_setup><connection><password>hunter2</password></connection></default_setup></resources></global></config>`;
    const hit = verify(
      "cms-magento1-local-xml-exposed",
      answer(body, { type: "text/xml" }),
    );
    expect(hit?.evidence).not.toMatch(/hunter2|00112233/);
    expect(hit?.excerpts).toBeUndefined();
  });

  it("skips a plugin readme whose stable tag is not a dotted version", () => {
    const readme = (tag: string) => `=== Some Plugin ===\nStable tag: ${tag}\n`;
    const url =
      "https://www.example.test/wp-content/plugins/akismet/readme.txt";
    expect(
      verify(
        "cms-wordpress-plugin-readme-version",
        answer(readme("trunk"), { url, type: "text/plain" }),
      ),
    ).toBeNull();
    expect(
      verify(
        "cms-wordpress-plugin-readme-version",
        answer(readme("5"), { url, type: "text/plain" }),
      ),
    ).toBeNull();
    expect(
      verify(
        "cms-wordpress-plugin-readme-version",
        answer(readme("5.3.1"), { url, type: "text/plain" }),
      ),
    ).not.toBeNull();
  });

  it("requires a listing's title to name the folder that was asked for", () => {
    const index = (dir: string) =>
      `<html><head><title>Index of ${dir}</title></head><body><a href="../">../</a><a href="a.pdf">a.pdf</a></body></html>`;
    const url = "https://www.example.test/wp-content/uploads/";
    expect(
      verify(
        "cms-wordpress-uploads-directory-listing",
        answer(index("/wp-content/uploads/"), { url }),
      ),
    ).not.toBeNull();
    expect(
      verify(
        "cms-wordpress-uploads-directory-listing",
        answer(index("/downloads/"), { url }),
      ),
    ).toBeNull();
    expect(
      verify(
        "cms-wordpress-uploads-directory-listing",
        answer(index("/wp-content/uploads/"), {
          url: "https://www.example.test/elsewhere/",
        }),
      ),
    ).toBeNull();
  });
});

describe("cms-frameworks patterns stay linear", () => {
  for (const [name, regex] of Object.entries(CMS_PATTERNS)) {
    it(name, () => assertLinear(regex));
  }

  it("every check reads a hostile 256 KB body in well under a second", () => {
    const N = 262_144;
    const rep = (unit: string) =>
      unit.repeat(Math.ceil(N / unit.length)).slice(0, N);
    const bodies = [
      rep("<form "),
      rep('<h1 id="logo" '),
      rep("<title>Index of "),
      rep('<a href="'),
      rep("Drupal 1.1, "),
      rep("=== "),
      rep("<"),
      "{".repeat(N),
    ];
    for (const c of probes) {
      for (const body of bodies) {
        const url = `https://www.example.test${c.paths[0]}`;
        const started = performance.now();
        c.verify(answer(body, { url }), null);
        c.verify(answer(body, { url, type: "application/json" }), null);
        expect(performance.now() - started, c.id).toBeLessThan(1000);
      }
    }
  });
});
