import { describe, expect, it } from "vitest";
import { pack } from "@/lib/scanner/packs/cloud-storage";
import { runReferencedChecks } from "@/lib/scanner/probe-runner";
import { buildPageContext } from "@/lib/scanner/page-context";
import type { ProbeResponse } from "@/lib/scanner/packs/types";
import { packCheckGroups } from "@/lib/scanner/packs";
import { dedupeFindings } from "@/lib/scanner/dedupe";
import { tierOf } from "@/lib/scanner/finding-tier";
import { storedProbeFetch, casesWith } from "../corpus/_probe-fixtures";
import { CEILING_MS, SHAPES, SUBJECT_CHARS } from "../inventory/_assert-linear";

/**
 * The cloud-storage pack: every check over the corpus cases that name it
 * (tests/fixtures/scanner-corpus/cloud-storage), the answers each verify()
 * refuses, the requests the runner is allowed to make for it, and the time
 * extraction takes on hostile pages.
 */

const checks = pack.referenced;
const byId = (id: string) => checks.find((c) => c.id === id)!;

const page = (body: string) =>
  buildPageContext(
    "https://www.example.test/",
    new Headers({ "content-type": "text/html" }),
    body,
  );

const answer = (
  status: number,
  body: string,
  url = "https://x.example.test/",
): ProbeResponse => ({
  url,
  status,
  headers: new Headers(),
  bytes: new TextEncoder().encode(body),
  body,
});

const listingXml = (keys: string[]) =>
  `<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${keys
    .map((k) => `<Contents><Key>${k}</Key></Contents>`)
    .join("")}</ListBucketResult>`;

const noSuchBucket = (name?: string) =>
  `<Error><Code>NoSuchBucket</Code>${name ? `<BucketName>${name}</BucketName>` : ""}</Error>`;

describe("the cloud-storage pack", () => {
  it("is nine referenced checks and nothing else", () => {
    expect(checks.map((c) => c.id).sort()).toEqual([
      "cloud-digitalocean-spaces-listing",
      "cloud-firebase-rtdb-open-read",
      "cloud-firebase-storage-listing",
      "cloud-gcs-bucket-unclaimed",
      "cloud-gcs-vhost-bucket-listing",
      "cloud-s3-bucket-unclaimed",
      "cloud-s3-compatible-bucket-listing",
      "cloud-s3-compatible-bucket-unclaimed",
      "cloud-wasabi-bucket-listing",
    ]);
    expect(pack.pageChecks).toHaveLength(0);
    expect(pack.pathProbes).toHaveLength(0);
  });

  it("rates a page loading code from a missing bucket as exploitable, like a claimable CNAME", () => {
    for (const c of checks) {
      const tier = tierOf({ id: `${c.id}--a1`, severity: c.severity });
      if (c.id.endsWith("-unclaimed")) expect(tier, c.id).toBe("exploitable");
      else expect(tier, c.id).not.toBe("exploitable");
    }
  });

  it("only ever asks with GET, and names the hosts it may touch", () => {
    for (const c of checks) {
      expect(c.method, c.id).toBe("GET");
      expect(c.hosts.length, c.id).toBeGreaterThan(0);
      for (const h of c.hosts) expect(h, c.id).toContain(".");
    }
  });

  it("explains its severity and declares a class, a note, a CWE and primary references", () => {
    for (const c of checks) {
      expect(c.evidenceNote, c.id).toBeTruthy();
      expect(["proof", "observed"], c.id).toContain(c.evidenceClass);
      expect(c.explanation, c.id).toMatch(/Severity is (high|medium)/);
      expect(c.references.length, c.id).toBeGreaterThanOrEqual(2);
      for (const r of c.references) expect(r, c.id).toMatch(/^https:\/\//);
      expect(c.seoDescription!.length, c.id).toBeGreaterThanOrEqual(90);
      expect(c.seoDescription!.length, c.id).toBeLessThanOrEqual(150);
    }
  });

  it("uses no dash punctuation in its copy", () => {
    const text = JSON.stringify(
      checks.map(({ extract, verify, ...rest }) => rest),
    );
    expect(text).not.toMatch(/[\u2014\u2013\u00b7]/);
  });
});

describe("the corpus cases for this pack", () => {
  const cases = casesWith("probes.json").filter((c) =>
    c.id.startsWith("cloud-storage/"),
  );

  const firedOn = async (c: (typeof cases)[number]) => {
    const { findings } = await runReferencedChecks({
      page: buildPageContext(c.response.url, c.headers, c.body),
      fetch: storedProbeFetch(c),
    });
    return findings;
  };

  it("has a true positive and a look-alike for every check", async () => {
    const hit = new Set<string>();
    const quiet = new Set<string>();
    for (const c of cases) {
      const expectFile = JSON.parse(
        (await import("node:fs")).readFileSync(`${c.dir}/expect.json`, "utf8"),
      ) as { kind: string; mustFire: string[]; mustNotFire: string[] };
      for (const id of expectFile.mustFire) hit.add(id);
      for (const id of expectFile.mustNotFire) quiet.add(id);
    }
    for (const c of checks) {
      expect(hit.has(c.id), `${c.id} true positive`).toBe(true);
      expect(quiet.has(c.id), `${c.id} look-alike`).toBe(true);
    }
  });

  it("fires on every true positive and names what it saw", async () => {
    for (const c of cases.filter(
      (x) => x.id.includes("-public") || /unclaimed|rtdb-open/.test(x.id),
    )) {
      const findings = await firedOn(c);
      expect(findings.length, c.id).toBeGreaterThan(0);
      for (const f of findings) {
        expect(f.evidence, c.id).toMatch(/^GET https:\/\//);
        expect(f.detectionMethod, c.id).toBe("network-probe");
      }
    }
  });

  it("stays quiet on every look-alike", async () => {
    for (const c of cases.filter((x) =>
      /denied|docs-example|other-region|domain-named|html-quoting|locked|tutorial/.test(
        x.id,
      ),
    )) {
      const mine = (await firedOn(c)).filter((f) => f.id.startsWith("cloud-"));
      expect(
        mine.map((f) => f.id),
        c.id,
      ).toEqual([]);
    }
  });

  it("names the bucket and the provider in an unclaimed finding", async () => {
    const c = cases.find((x) =>
      x.id.endsWith("spaces-bucket-unclaimed-stylesheet"),
    )!;
    const [finding] = await firedOn(c);
    expect(finding!.evidence).toContain(
      "DigitalOcean Spaces bucket named retired-demo",
    );
    expect(finding!.evidence).toContain("NoSuchBucket");
  });
});

describe("what the checks read from an answer", () => {
  it("a listing must be the document's root, with status 200", () => {
    const v = byId("cloud-wasabi-bucket-listing").verify;
    expect(v(answer(200, listingXml(["a.txt", "b.txt"])))?.evidence).toMatch(
      /2 object keys .*a\.txt, b\.txt/,
    );
    expect(v(answer(200, listingXml([])))?.evidence).toContain("empty listing");
    expect(v(answer(403, listingXml(["a"])))).toBeNull();
    expect(
      v(answer(200, `<html><pre>${listingXml(["a"])}</pre></html>`)),
    ).toBeNull();
    expect(
      v(answer(200, "<Error><Code>AccessDenied</Code></Error>")),
    ).toBeNull();
  });

  it("an unclaimed bucket is NoSuchBucket for the bucket the page asked for", () => {
    const v = byId("cloud-s3-bucket-unclaimed").verify;
    const url = "https://gone-demo.s3.amazonaws.com/";
    expect(v(answer(404, noSuchBucket("gone-demo"), url))).not.toBeNull();
    expect(v(answer(404, noSuchBucket(), url))).not.toBeNull();
    expect(v(answer(404, noSuchBucket("someone-else"), url))).toBeNull();
    expect(v(answer(403, noSuchBucket("gone-demo"), url))).toBeNull();
    expect(
      v(answer(404, "<Error><Code>AccessDenied</Code></Error>", url)),
    ).toBeNull();
    expect(
      v(answer(404, noSuchBucket("gone-demo"), "https://www.example.test/")),
    ).toBeNull();
  });

  it("a Firebase database read is the shallow shape, or an empty readable root", () => {
    const v = byId("cloud-firebase-rtdb-open-read").verify;
    const url = "https://demo-default-rtdb.firebaseio.com/.json?shallow=true";
    expect(
      v(answer(200, '{"users":true,"orders":true}', url))?.evidence,
    ).toContain("2 top-level nodes (users, orders)");
    expect(v(answer(200, "null", url))?.severity).toBe("medium");
    expect(v(answer(401, '{"error":"Permission denied"}', url))).toBeNull();
    expect(v(answer(200, "{}", url))).toBeNull();
    expect(v(answer(200, '{"a":{"b":1}}', url))).toBeNull();
    expect(v(answer(200, "[1,2]", url))).toBeNull();
    expect(v(answer(200, "<html></html>", url))).toBeNull();
  });

  it("a Firebase Storage listing needs files or folders in the answer", () => {
    const v = byId("cloud-firebase-storage-listing").verify;
    expect(
      v(answer(200, '{"prefixes":["a"],"items":[{"name":"b"}]}'))?.evidence,
    ).toContain("1 file and 1 folder");
    expect(v(answer(200, "{}"))).toBeNull();
    expect(v(answer(200, '{"items":[],"prefixes":[]}'))).toBeNull();
    expect(v(answer(403, '{"error":{"code":403}}'))).toBeNull();
  });
});

describe("what the checks pick out of a page", () => {
  it("unclaimed checks read loaded code only, never prose or images", () => {
    const body = `<p>See https://prose-demo.s3.amazonaws.com/a.js</p><img src="https://img-demo.s3.amazonaws.com/a.png"><script src="https://code-demo.s3.amazonaws.com/a.js"></script>`;
    expect(byId("cloud-s3-bucket-unclaimed").extract(page(body))).toEqual([
      "https://code-demo.s3.amazonaws.com/",
    ]);
  });

  it("an Amazon host that is not a bucket is not a candidate", () => {
    const body = `<script src="https://execute-api.us-east-1.amazonaws.com/x.js"></script><script src="https://s3.amazonaws.com/"></script>`;
    expect(byId("cloud-s3-bucket-unclaimed").extract(page(body))).toEqual([]);
  });

  it("a Google bucket name with a dot is never unclaimed", () => {
    const body = `<script src="https://storage.googleapis.com/static.demo.example/a.js"></script><script src="https://nodot-demo.storage.googleapis.com/a.js"></script>`;
    expect(byId("cloud-gcs-bucket-unclaimed").extract(page(body))).toEqual([
      "https://storage.googleapis.com/nodot-demo",
    ]);
  });

  it("the Google listing check reads the vhost form only", () => {
    const body = `<img src="https://storage.googleapis.com/path-demo/a.png"><img src="https://vhost-demo.storage.googleapis.com/a.png">`;
    expect(byId("cloud-gcs-vhost-bucket-listing").extract(page(body))).toEqual([
      "https://storage.googleapis.com/vhost-demo",
    ]);
  });

  it("a Spaces CDN address is listed at the origin, with dotted and JSON-escaped forms read too", () => {
    const body = `"https:\\/\\/media-demo.nyc3.cdn.digitaloceanspaces.com\\/a.png" //other-demo.ams3.digitaloceanspaces.com/b.png`;
    expect(
      byId("cloud-digitalocean-spaces-listing").extract(page(body)),
    ).toEqual([
      "https://media-demo.nyc3.digitaloceanspaces.com/",
      "https://other-demo.ams3.digitaloceanspaces.com/",
    ]);
    expect(
      byId("cloud-wasabi-bucket-listing").extract(
        page("https://dotted.bucket.demo.s3.wasabisys.com/a"),
      ),
    ).toEqual(["https://dotted.bucket.demo.s3.wasabisys.com/"]);
  });

  it("each provider's check leaves the other providers' addresses alone", () => {
    const body = `https://a-demo.nyc3.digitaloceanspaces.com/x https://b-demo.s3.wasabisys.com/x https://c-demo.s3.us-west-004.backblazeb2.com/x`;
    expect(
      byId("cloud-digitalocean-spaces-listing").extract(page(body)),
    ).toHaveLength(1);
    expect(
      byId("cloud-wasabi-bucket-listing").extract(page(body)),
    ).toHaveLength(1);
    expect(
      byId("cloud-s3-compatible-bucket-listing").extract(page(body)),
    ).toEqual(["https://c-demo.s3.us-west-004.backblazeb2.com/"]);
  });

  it("Firebase hosts of both forms, and a storage bucket from a URL or the config", () => {
    const rtdb = byId("cloud-firebase-rtdb-open-read").extract(
      page(
        `databaseURL: "https://a-demo.firebaseio.com", "https://b-demo-default-rtdb.europe-west1.firebasedatabase.app/x", wss://s-usc1-nss-1.firebaseio.com`,
      ),
    );
    expect(rtdb).toEqual([
      "https://a-demo.firebaseio.com/.json?shallow=true",
      "https://b-demo-default-rtdb.europe-west1.firebasedatabase.app/.json?shallow=true",
    ]);
    const storage = byId("cloud-firebase-storage-listing").extract(
      page(
        `https://firebasestorage.googleapis.com/v0/b/url-demo.appspot.com/o/a.png?alt=media, {"storageBucket":"cfg-demo.firebasestorage.app"}`,
      ),
    );
    expect(storage.map((u) => u.split("/v0/b/")[1]!.split("/")[0])).toEqual([
      "url-demo.appspot.com",
      "cfg-demo.firebasestorage.app",
    ]);
  });

  it("returns at most three Firebase Storage buckets from one page", () => {
    const body =
      Array.from(
        { length: 5 },
        (_, i) => `https://firebasestorage.googleapis.com/v0/b/b${i}-demo/o `,
      ).join("") + `storageBucket:"cfg-demo"`;
    expect(
      byId("cloud-firebase-storage-listing").extract(page(body)),
    ).toHaveLength(3);
  });

  it("returns at most three candidates from one page", () => {
    const body = Array.from(
      { length: 9 },
      (_, i) => `https://b${i}-demo.nyc3.digitaloceanspaces.com/x`,
    ).join(" ");
    expect(
      byId("cloud-digitalocean-spaces-listing").extract(page(body)),
    ).toHaveLength(3);
  });
});

describe("what the runner may do for this pack", () => {
  it("sends only GETs, only to named hosts, at most five URLs, no body", async () => {
    const body = [
      ...Array.from(
        { length: 4 },
        (_, i) => `https://l${i}-demo.nyc3.digitaloceanspaces.com/x`,
      ),
      "https://evil.example.test/https://notlisted.example.test/",
      "https://u-demo.s3.amazonaws.com/x",
      "https://f-demo.firebaseio.com/",
      "https://assets-demo.storage.googleapis.com/x",
    ]
      .map((u) => `<script src="${u}"></script>`)
      .join("");
    const sent: { method: string; url: string; hasBody: boolean }[] = [];
    const { requests } = await runReferencedChecks({
      page: page(body),
      checks,
      fetch: async (spec) => {
        sent.push({
          method: spec.method,
          url: spec.url,
          hasBody: "body" in spec,
        });
        return answer(404, "", spec.url);
      },
    });
    expect(requests.length).toBeLessThanOrEqual(5);
    expect(sent.length).toBeLessThanOrEqual(5);
    for (const s of sent) {
      expect(s.method).toBe("GET");
      expect(s.hasBody).toBe(false);
      expect(new URL(s.url).hostname).toMatch(
        /(digitaloceanspaces\.com|amazonaws\.com|firebaseio\.com|firebasedatabase\.app|storage\.googleapis\.com|firebasestorage\.googleapis\.com)$/,
      );
    }
  });

  it("shares one request between the listing check and the unclaimed check", async () => {
    const urls: string[] = [];
    await runReferencedChecks({
      page: page(
        `<script src="https://shared-demo.nyc3.digitaloceanspaces.com/a.js"></script>`,
      ),
      checks,
      fetch: async (spec) => {
        urls.push(spec.url);
        return answer(404, noSuchBucket("shared-demo"), spec.url);
      },
    });
    expect(urls).toEqual(["https://shared-demo.nyc3.digitaloceanspaces.com/"]);
  });
});

describe("findings in a dedupe group", () => {
  it("keep one finding per bucket, across checks and within one", async () => {
    const run = async (body: string, text: string) => {
      const { findings } = await runReferencedChecks({
        page: page(body),
        checks,
        fetch: async (spec) => answer(200, text, spec.url),
      });
      return dedupeFindings(findings, packCheckGroups).findings;
    };
    const listed = await run(
      `https://a-demo.nyc3.digitaloceanspaces.com/x https://b-demo.nyc3.digitaloceanspaces.com/x https://c-demo.s3.wasabisys.com/x`,
      listingXml(["a.txt"]),
    );
    expect(listed.map((f) => f.id.split("--")[0]).sort()).toEqual([
      "cloud-digitalocean-spaces-listing",
      "cloud-digitalocean-spaces-listing",
      "cloud-wasabi-bucket-listing",
    ]);
  });

  it("keep one unclaimed finding per missing bucket", async () => {
    const { findings } = await runReferencedChecks({
      page: page(
        `<script src="https://one-demo.s3.amazonaws.com/a.js"></script><script src="https://two-demo.s3.amazonaws.com/a.js"></script>`,
      ),
      checks,
      fetch: async (spec) =>
        answer(
          404,
          noSuchBucket(new URL(spec.url).hostname.split(".")[0]),
          spec.url,
        ),
    });
    expect(dedupeFindings(findings, packCheckGroups).findings).toHaveLength(2);
  });
});

describe("time on a hostile page", () => {
  const hostile: Record<string, string> = {
    ...SHAPES,
    slashRun: "/".repeat(SUBJECT_CHARS),
    schemeRun: "https://".repeat(SUBJECT_CHARS / 8),
    hostRun: `https://${"a".repeat(SUBJECT_CHARS)}`,
    dottedRun: `//${"a.".repeat(SUBJECT_CHARS / 2)}`,
    nearMissHosts: "//aaaaaaaaaa.digitaloceanspace.com ".repeat(
      SUBJECT_CHARS / 35,
    ),
    nearMissFirebase: "https://a-demo.firebaseio.co ".repeat(
      SUBJECT_CHARS / 28,
    ),
    configRun: 'storageBucket:"'.repeat(SUBJECT_CHARS / 15),
    scriptRun: '<script src="https://a.s3.amazonaws.com/'.repeat(
      SUBJECT_CHARS / 42,
    ),
  };

  it("extracts from a 256 KB body well inside the ceiling, for every check", () => {
    for (const [shape, body] of Object.entries(hostile)) {
      const ctx = page(body);
      for (const c of checks) {
        const started = performance.now();
        c.extract(ctx);
        const ms = performance.now() - started;
        // The page parse is shared and timed elsewhere; this is the check's own scan.
        expect(ms, `${c.id} on ${shape}`).toBeLessThan(CEILING_MS * 10);
      }
    }
  });

  it("verifies a large answer quickly", () => {
    const big = `<ListBucketResult>${"<Key>a</Key>".repeat(2700)}`;
    const started = performance.now();
    for (const c of checks) c.verify(answer(200, big));
    expect(performance.now() - started).toBeLessThan(CEILING_MS * 10);
  });
});
