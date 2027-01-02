import { describe, expect, it } from "vitest";
import { RULE_PATTERNS, pack } from "@/lib/scanner/packs/exposed-backups-logs";
import { buildPageContext } from "@/lib/scanner/page-context";
import type { PathProbeCheck, ProbeResponse } from "@/lib/scanner/packs/types";
import { loadCorpus, runCase } from "../corpus/_harness";
import { adversarialSubjects, assertLinear } from "../inventory/_assert-linear";

/**
 * The exposed-backups-logs pack: every check over its corpus cases (the same
 * cases tests/lib/scanner/corpus runs, here also read for what the evidence
 * says), the byte-level edges a text fixture cannot store, and the limits the
 * probe runner relies on.
 */

const probes = pack.pathProbes;
const byId = (id: string): PathProbeCheck => {
  const check = probes.find((c) => c.id === id);
  if (!check) throw new Error(`no check ${id}`);
  return check;
};

const answer = (
  body: string | Uint8Array,
  init: { status?: number; type?: string; url?: string } = {},
): ProbeResponse => {
  const bytes =
    typeof body === "string" ? new TextEncoder().encode(body) : body;
  return {
    url: init.url ?? "https://shop.example.test/x",
    status: init.status ?? 200,
    headers: new Headers(init.type ? { "content-type": init.type } : undefined),
    bytes,
    body: new TextDecoder().decode(bytes),
  };
};

describe("the pack's declarations", () => {
  it("holds 15 path probes, nine page checks and nothing else", () => {
    expect(probes).toHaveLength(15);
    expect(pack.pageChecks).toHaveLength(9);
    expect(pack.tlsChecks).toHaveLength(0);
    expect(pack.dnsChecks).toHaveLength(0);
    expect(pack.referenced).toHaveLength(0);
  });

  it("sends only GET, from the origin root, and keeps quick scans to the two dump and log checks", () => {
    for (const c of probes) {
      expect(c.method, c.id).toBe("GET");
      for (const p of c.paths)
        expect(p.startsWith("/"), `${c.id} ${p}`).toBe(true);
    }
    const quick = probes.filter((c) => c.scanTier === "quick");
    expect(quick.map((c) => c.id)).toEqual([
      "exposed-sql-dump",
      "exposed-laravel-log",
    ]);
    expect(quick.reduce((n, c) => n + c.paths.length, 0)).toBeLessThanOrEqual(
      5,
    );
  });

  it("asks for paths no existing check asks for", () => {
    const taken = [
      "/backup.sql",
      "/debug.log",
      "/.DS_Store",
      "/crossdomain.xml",
    ];
    const mine = probes.flatMap((c) => c.paths);
    for (const p of taken) expect(mine).not.toContain(p);
    expect(new Set(mine).size).toBe(mine.length);
  });

  it("never states an evidence class outside what it proves", () => {
    const classes = Object.fromEntries(
      probes.map((c) => [c.id, c.evidenceClass]),
    );
    expect(classes["exposed-shell-history"]).toBe("inferred");
    expect(classes["exposed-site-archive"]).toBe("observed");
    expect(classes["exposed-sql-dump"]).toBe("proof");
  });

  it("writes copy without em dashes, en dashes or middle dots", () => {
    for (const c of probes) {
      const text = JSON.stringify(c);
      expect(text, c.id).not.toMatch(/[—–·]/);
    }
  });
});

describe("the corpus cases for this pack", () => {
  const cases = loadCorpus().filter((c) =>
    c.id.startsWith("exposed-backups-logs/"),
  );

  it("has a true positive for every check and a look-alike naming every check", () => {
    for (const c of probes) {
      expect(
        cases.some(
          (k) =>
            k.expect.kind === "true-positive" &&
            k.expect.mustFire.includes(c.id),
        ),
        `${c.id} true positive`,
      ).toBe(true);
      expect(
        cases.some(
          (k) =>
            k.expect.kind === "look-alike" &&
            k.expect.mustNotFire !== "*" &&
            k.expect.mustNotFire.includes(c.id),
        ),
        `${c.id} look-alike`,
      ).toBe(true);
    }
  });

  const evidenceWords: Record<string, RegExp> = {
    "exposed-site-archive":
      /ZIP archive whose first entry is public_html\/index\.php/,
    "exposed-sql-dump":
      /a mysqldump header\): 1 CREATE TABLE statement and 1 INSERT INTO statement/,
    "exposed-postgres-custom-dump": /archive version 1\.14/,
    "exposed-sqlite-database": /page size 4096 bytes/,
    "exposed-php-error-log":
      /3 PHP error lines.*\/home\/acme\/public_html\/cart\.php/,
    "exposed-laravel-log":
      /2 log lines.*production environment.*ERROR, WARNING/,
    "exposed-wordpress-debug-log":
      /2 PHP error lines.*\/var\/www\/html\/wp-includes\/functions\.php/,
    "exposed-package-manager-log": /a Yarn debug log/,
    "exposed-access-log": /4 request lines.*2 distinct client addresses/,
    "exposed-web-server-error-log": /3 error lines in nginx's error log format/,
    "exposed-nohup-output": /nohup: ignoring input/,
    "exposed-shell-history": /8 lines.*8 of them starting with a shell command/,
    "exposed-vim-swap-file":
      /Vim swap file \(b0VIM header\) for \/var\/www\/html\/index\.php/,
    "exposed-core-dump": /ELF core file \(64-bit, file type ET_CORE\)/,
    "permissive-clientaccesspolicy": /uri="\*".*include-subpaths="true"/,
  };

  for (const [id, words] of Object.entries(evidenceWords)) {
    it(`${id} says what it saw`, () => {
      const tp = cases.find(
        (k) =>
          k.expect.kind === "true-positive" && k.expect.mustFire.includes(id),
      )!;
      const fired = runCase(tp).fired.filter((f) => f.checkId === id);
      expect(fired).toHaveLength(1);
      expect(fired[0]!.evidence).toMatch(words);
    });
  }

  it("never copies a log line, a row or a command into the evidence", () => {
    for (const k of cases.filter((c) => c.expect.kind === "true-positive")) {
      for (const f of runCase(k).fired) {
        expect(f.evidence, f.checkId).not.toMatch(
          /alice@example|token=|Connection refused|git pull|nano \.env/,
        );
      }
    }
  });
});

describe("what a text fixture cannot store", () => {
  const archive = byId("exposed-site-archive");

  it("reads a gzip stream and refuses one with reserved flag bits", () => {
    const gz = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x00, 0x03]);
    expect(
      archive.verify(answer(gz, { type: "application/gzip" }), null)?.evidence,
    ).toMatch(/gzip stream \(1f 8b 08\)/);
    const reserved = new Uint8Array([0x1f, 0x8b, 0x08, 0xe0, 0, 0, 0, 0]);
    expect(archive.verify(answer(reserved), null)).toBeNull();
  });

  it("reads a range answer and refuses an HTML page with archive bytes in it", () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 8, 0]);
    expect(archive.verify(answer(zip, { status: 206 }), null)).not.toBeNull();
    expect(archive.verify(answer(zip, { type: "text/html" }), null)).toBeNull();
    expect(archive.verify(answer(zip, { status: 404 }), null)).toBeNull();
    expect(archive.verify(answer(zip, { status: 403 }), null)).toBeNull();
  });

  it("reads non-ASCII bytes in a SQLite header and a binary core file", () => {
    const sqlite = new Uint8Array(100);
    sqlite.set(new TextEncoder().encode("SQLite format 3"), 0);
    sqlite[16] = 0x00;
    sqlite[17] = 0x01; // 1 means 65536
    sqlite[18] = 2;
    sqlite[19] = 2;
    expect(
      byId("exposed-sqlite-database").verify(answer(sqlite), null)?.evidence,
    ).toMatch(/page size 65536 bytes/);
    const core = new Uint8Array(64);
    core.set([0x7f, 0x45, 0x4c, 0x46, 1, 2], 0);
    core[17] = 4; // big-endian ET_CORE
    expect(
      byId("exposed-core-dump").verify(answer(core), null)?.evidence,
    ).toMatch(/32-bit/);
  });
});

describe("shapes that must stay quiet", () => {
  const sql = byId("exposed-sql-dump");
  const history = byId("exposed-shell-history");
  const access = byId("exposed-access-log");

  it("does not read a CREATE TABLE alone, or an INSERT alone, as a dump", () => {
    expect(sql.verify(answer("CREATE TABLE t (id int);\n"), null)).toBeNull();
    expect(sql.verify(answer("INSERT INTO t VALUES (1);\n"), null)).toBeNull();
    expect(
      sql.verify(
        answer("CREATE TABLE t (id int);\nINSERT INTO t VALUES (1);\n"),
        null,
      ),
    ).not.toBeNull();
  });

  it("does not read a SQL dump header inside HTML", () => {
    const body = "<html><body><pre>-- MySQL dump 10.13</pre></body></html>";
    expect(sql.verify(answer(body, { type: "text/html" }), null)).toBeNull();
    expect(sql.verify(answer(body), null)).toBeNull();
  });

  it("needs five lines and a 70 percent ratio before it calls text a shell history", () => {
    expect(
      history.verify(answer("cd /\nls\ngit pull\nnpm i\n"), null),
    ).toBeNull();
    const mixed = "cd /\nls\nhello there\nthanks for reading\nsee you soon\n";
    expect(history.verify(answer(mixed), null)).toBeNull();
    const zsh = Array.from(
      { length: 6 },
      (_, i) => `: 169703000${i}:0;ls -la`,
    ).join("\n");
    expect(history.verify(answer(zsh), null)?.evidence).toMatch(/6 lines/);
  });

  it("needs two request lines before it calls text an access log", () => {
    const line =
      '203.0.113.9 - - [28/Oct/2023:12:30:56 +0000] "GET / HTTP/1.1" 200 512\n';
    expect(access.verify(answer(line), null)).toBeNull();
    expect(access.verify(answer(line + line), null)).not.toBeNull();
  });

  it("does not read a Vim header without a version digit or a non-ASCII edited path", () => {
    const swap = byId("exposed-vim-swap-file");
    expect(swap.verify(answer("b0VIM x"), null)).toBeNull();
    const bytes = new Uint8Array(400);
    bytes.set(new TextEncoder().encode("b0VIM 9.0"), 0);
    bytes[108] = 0xc3;
    bytes[109] = 0xa9;
    expect(swap.verify(answer(bytes), null)?.evidence).not.toMatch(/ for /);
  });
});

describe("the pack stays inside the per-page time budget", () => {
  const SIZE = 262_144;
  const subjects: [string, string][] = [
    ...Object.entries(adversarialSubjects(/<meta /)),
    ["newlines", "\n".repeat(SIZE)],
    ["spaces", " ".repeat(SIZE)],
    ["tabs and newlines", "\t\n".repeat(SIZE / 2)],
    ["log-line prefix", "[28-Oct-2023 12:34:56 ".repeat(SIZE / 22)],
    ["combined prefix", "203.0.113.9 - - [".repeat(SIZE / 16)],
    ["resource tags", "<policy><resource ".repeat(SIZE / 18)],
    ["domain tags", "<policy><domain uri=".repeat(SIZE / 20)],
  ];

  it("runs every check over hostile bodies of 256 KB in well under a second each", () => {
    for (const check of probes) {
      for (const [shape, body] of subjects) {
        const started = performance.now();
        check.verify(answer(body, { type: "text/plain" }), null);
        const took = performance.now() - started;
        expect(took, `${check.id} on ${shape}`).toBeLessThan(1000);
      }
    }
  });
});

describe("database rules", () => {
  const rules = (body: string, path = "/supabase/schema.sql") => {
    const check = pack.pageChecks.find(
      (c) => c.id === "served-database-rules-open",
    )!;
    const hit = check.run(
      buildPageContext(
        `https://shop.example.test${path}`,
        new Headers({ "content-type": "text/plain" }),
        body,
      ),
    );
    return hit && "evidence" in hit ? hit.evidence : null;
  };

  it("names the table and who gets in", () => {
    expect(
      rules("alter table public.orders disable row level security;"),
    ).toContain("row level security off for public.orders");
    expect(
      rules('CREATE POLICY "x" ON "public"."notes" USING (true);'),
    ).toContain("lets anyone change every row of public.notes");
  });

  it("is quiet when the table is locked again further down", () => {
    expect(
      rules(
        "alter table orders disable row level security;\ncopy orders from stdin;\nalter table orders enable row level security;",
      ),
    ).toBeNull();
  });

  it("does not read a rule that is commented out, or a sample", () => {
    const open = (line: string) =>
      `service cloud.firestore {\n  match /databases/{d}/documents {\n    match /{x=**} {\n      ${line}\n    }\n  }\n}`;
    expect(rules(open("allow write;"), "/firestore.rules")).toContain(
      "lets anyone change",
    );
    expect(
      rules(open("// allow write: if true;"), "/firestore.rules"),
    ).toBeNull();
    expect(rules(open("allow write;"), "/examples/firestore.rules")).toBeNull();
  });

  it("runs in linear time on adversarial input", () => {
    for (const re of RULE_PATTERNS) assertLinear(re);
    const many = "alter table a disable row level security;".repeat(6000);
    const started = performance.now();
    rules(`supabase ${many} alter table a enable row level security`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("cloud access rules", () => {
  const rules = (body: string, path = "/infra/policy.json") => {
    const check = pack.pageChecks.find(
      (c) => c.id === "served-cloud-rights-open",
    )!;
    const hit = check.run(
      buildPageContext(
        `https://shop.example.test${path}`,
        new Headers({ "content-type": "application/json" }),
        body,
      ),
    );
    return hit && "evidence" in hit ? hit.evidence : null;
  };
  const policy = (statement: unknown) =>
    JSON.stringify({ Version: "2012-10-17", Statement: statement });

  it("names the action that is open, past the ones that only read", () => {
    expect(
      rules(
        policy({
          Effect: "Allow",
          Principal: { AWS: ["*"] },
          Action: ["s3:GetObject*", "s3:DeleteObject"],
        }),
      ),
    ).toContain("lets anyone use s3:DeleteObject");
  });

  it("names the role everyone gets in Terraform", () => {
    expect(
      rules(
        'resource "google_storage_bucket_iam_binding" "b" {\n  role = "roles/storage.objectAdmin"\n  members = ["allAuthenticatedUsers"]\n}',
        "/main.tf",
      ),
    ).toContain("gives everyone the role roles/storage.objectAdmin");
  });

  it("does not trip over a function address, a broken file or a sample", () => {
    const open = policy([
      null,
      { Effect: "Allow", Principal: "*", Action: "s3:*" },
    ]);
    expect(rules(open)).toContain("s3:*");
    expect(rules(open, "/examples/policy.json")).toBeNull();
    expect(rules(open.slice(0, -2))).toBeNull();
    expect(rules('{"Statement": null}')).toBeNull();
    expect(
      rules(
        policy({
          Effect: "Allow",
          Principal: "*",
          Action: "lambda:InvokeFunctionUrl",
        }),
      ),
    ).toBeNull();
  });
});
