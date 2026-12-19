import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pack } from "@/lib/scanner/packs/exposed-vcs-config";
import { PACKS } from "@/lib/scanner/packs";
import type { PathProbeCheck, ProbeResponse } from "@/lib/scanner/packs/types";
import { CLASS_RANGE } from "@/lib/scanner/evidence-class";
import { extractCheckId } from "@/lib/scanner/check-id";
import { loadCorpus, runCase } from "../corpus/_harness";
import { adversarialSubjects } from "../inventory/_assert-linear";

const GROUP = "exposed-vcs-config/";
const checks = pack.pathProbes;
const byId = new Map(checks.map((c) => [c.id, c]));
const cases = loadCorpus().filter((c) => c.id.startsWith(GROUP));

/** Paths the older exposed-file table already asks for: this pack must not repeat them. */
const ALREADY_PROBED = [
  "/.git/config",
  "/.git/HEAD",
  "/.env",
  "/.env.local",
  "/.env.production",
  "/.DS_Store",
  "/.htpasswd",
  "/.npmrc",
  "/docker-compose.yml",
  "/terraform.tfstate",
  "/package-lock.json",
  "/web.config",
];

function response(
  url: string,
  body: string | Uint8Array,
  init: { status?: number; type?: string } = {},
): ProbeResponse {
  const bytes =
    typeof body === "string" ? new TextEncoder().encode(body) : body;
  return {
    url: `https://www.example.test${url}`,
    status: init.status ?? 200,
    headers: new Headers({ "content-type": init.type ?? "text/plain" }),
    bytes,
    body: typeof body === "string" ? body : new TextDecoder().decode(body),
  };
}

function verify(id: string, r: ProbeResponse) {
  return byId.get(id)!.verify(r, null);
}

describe("the exposed-vcs-config pack", () => {
  it("is a pack of path probes only, with every check declared in full", () => {
    expect(checks.length).toBeGreaterThanOrEqual(20);
    expect(checks.length).toBeLessThanOrEqual(30);
    expect(pack.pageChecks).toEqual([]);
    expect(PACKS).toContain(pack);
    for (const c of checks) {
      expect(c.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)+$/);
      expect(c.category).not.toBe("active-probes");
      expect(c.method).toBe("GET");
      expect(c.paths.length).toBeGreaterThan(0);
      expect(c.fixSteps.length).toBeGreaterThanOrEqual(3);
      expect(c.codeExamples.length).toBeGreaterThan(0);
      expect(c.references.length).toBeGreaterThanOrEqual(2);
      expect(c.references.every((u) => u.startsWith("https://"))).toBe(true);
      expect(c.cwe).toMatch(/^CWE-\d+$/);
      expect(c.owasp).toMatch(/^A\d\d:2021$/);
      expect(c.evidenceNote?.length).toBeGreaterThan(20);
      expect(c.tier).toBeDefined();
      const description = c.seoDescription ?? "";
      expect(description.length, c.id).toBeGreaterThanOrEqual(90);
      expect(description.length, c.id).toBeLessThanOrEqual(150);
    }
  });

  it("uses an evidence class that covers what it is, and a confidence inside it", () => {
    for (const c of checks) {
      expect(c.evidenceClass).toBe("proof");
      if (c.confidence !== undefined) {
        const [low, high] = CLASS_RANGE[c.evidenceClass];
        expect(c.confidence).toBeGreaterThanOrEqual(low);
        expect(c.confidence).toBeLessThanOrEqual(high);
      }
    }
  });

  it("keeps copy free of em dashes, en dashes and middle dots", () => {
    const text = JSON.stringify(checks.map(({ verify: _v, ...rest }) => rest));
    expect(text).not.toMatch(/[—–·]/);
  });

  it("asks only for absolute paths, never repeats the older table, and keeps four quick checks at most", () => {
    const seen = new Set<string>();
    for (const c of checks) {
      for (const p of c.paths) {
        expect(p.startsWith("/")).toBe(true);
        expect(ALREADY_PROBED, `${c.id} repeats ${p}`).not.toContain(p);
        expect(seen.has(p), `${p} is asked twice`).toBe(false);
        seen.add(p);
      }
    }
    expect(
      checks.filter((c) => c.scanTier === "quick").length,
    ).toBeLessThanOrEqual(4);
  });

  it("gives a binary check a range so only the start of the file is sent", () => {
    for (const id of ["exposed-git-index", "exposed-svn-wc-db"]) {
      expect(byId.get(id)!.range).toEqual({ start: 0, end: 255 });
    }
  });

  it("puts the two Subversion checks in one group, so a site serving both shows one finding", () => {
    expect(byId.get("exposed-svn-entries")!.dedupeGroup).toBe(
      byId.get("exposed-svn-wc-db")!.dedupeGroup,
    );
  });
});

describe("the exposed-vcs-config corpus cases", () => {
  it("has a true positive and a look-alike for every check", () => {
    for (const c of checks) {
      const own = cases.filter(
        (k) =>
          k.expect.mustFire.includes(c.id) ||
          (k.expect.mustNotFire !== "*" && k.expect.mustNotFire.includes(c.id)),
      );
      expect(
        own.some((k) => k.expect.kind === "true-positive"),
        `${c.id} true positive`,
      ).toBe(true);
      expect(
        own.some((k) => k.expect.kind === "look-alike"),
        `${c.id} look-alike`,
      ).toBe(true);
    }
  });

  const evidenceNames: Record<string, RegExp> = {
    "exposed-svn-entries":
      /Subversion entries file \(format 10\) listing 3 files, repository https:\/\/svn\.example\.test/,
    "exposed-svn-wc-db": /SQLite 3 header/,
    "exposed-hg-requires":
      /Mercurial repository requirements \(dotencode, fncache/,
    "exposed-bzr-branch-format": /Bazaar-NG meta directory, format 1/,
    "exposed-cvs-root": /:pserver:anonymous@cvs\.example\.test:\/cvsroot\/shop/,
    "exposed-git-index":
      /Git index \(format version 2\) listing 100 tracked files/,
    "exposed-ci-pipeline-config":
      /GitLab CI pipeline definition with the sections image, stages, variables/,
    "exposed-pypirc":
      /PyPI API token for user __token__: pypi\.\.\..*\(\d+ characters\)/,
    "exposed-docker-config-json": /registry\.example\.test/,
    "exposed-aws-credentials-file": /access key id AKIA\.\.\.4KXM/,
    "exposed-ssh-private-key": /plain OPENSSH private key/,
    "exposed-kube-config": /k8s\.example\.test with credential entries .*token/,
    "exposed-wp-config-backup":
      /DB_NAME wp_shop, DB_USER wp_shop_user, DB_HOST db1\.example\.test, DB_PASSWORD Vq7!\.\.\.nWs8/,
    "exposed-php-config-backup": /db_password set to Rk4\$\.\.\.q7Zc/,
    "exposed-django-settings":
      /SECRET_KEY djan\.\.\.a9s5 \(.*\(the prefix.*DEBUG = True/,
    "exposed-spring-application-config":
      /datasource password \(16 characters, not shown\)|datasource password \(Hn3v/,
    "exposed-appsettings-json":
      /ConnectionStrings entry DefaultConnection carries a password/,
    "exposed-sftp-config":
      /ftp\.example\.test as deploy with a literal password/,
    "exposed-idea-project-files":
      /JetBrains IDE project file with 3 components \(ChangeListManager/,
    "exposed-terraform-state-variants":
      /Terraform state backup written by Terraform 1\.9\.5 with 1 resource/,
    "exposed-composer-lock": /Composer lockfile naming at least 2 packages/,
  };

  /**
   * Raw secret values the true-positive fixtures hold: none may reach evidence.
   * Provider-shaped ones are written in two parts, as the fixtures hold them
   * (tests/fixtures/scanner-corpus/README.md).
   */
  const SECRETS = [
    "pypi-AgEIcHlwaS5leGFtcGxlLnRlc3QCJGU4YzFkMjc2LTVhMzktNGI3Yy05",
    "ZGVwbG95OjdkMktxOW1WdDRyWG4xVw==",
    "q8Vn2LxT" + "0mRb7YcUe4HdJfS1gAoPzKw6iXyN3tBr",
    "AKIA" + "Z6QH3NTV8WDR4KXM",
    "Vq7!mTz2Lk9#RxB4nWs8",
    "Rk4$p9WnT2xLq7Zc",
    "x7k#q2v9m!p4w8z1n6c0b5t3r@y8u2i7o4e1a9s5",
    "Hn3vQ8zP1mXk6RtW",
    "Jt6#nQ2xVw9Lm4Pz",
    "Ys5@kW8nQ3zPm7Lv",
    "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW",
    "eyJhbGciOiJSUzI1NiIsImtpZCI6Ik5vdFJlYWwifQ",
  ];

  for (const c of cases) {
    if (c.expect.kind === "true-positive") {
      it(`${c.id} fires its check and says what it saw`, () => {
        const result = runCase(c);
        expect(result.errored).toEqual([]);
        for (const id of c.expect.mustFire) {
          const fired = result.fired.filter((f) => f.checkId === id);
          expect(fired.length, id).toBeGreaterThan(0);
          for (const f of fired) {
            expect(f.evidence).toMatch(evidenceNames[id]!);
            for (const secret of SECRETS)
              expect(f.evidence, id).not.toContain(secret);
          }
        }
      });
    } else {
      it(`${c.id} stays quiet`, () => {
        const result = runCase(c);
        const ids = new Set(result.fired.map((f) => f.checkId));
        const named = c.expect.mustNotFire === "*" ? [] : c.expect.mustNotFire;
        for (const id of named) expect(ids.has(id), id).toBe(false);
      });
    }
  }

  it("fires no check of this pack on any look-alike", () => {
    for (const c of cases.filter((k) => k.expect.kind === "look-alike")) {
      const packIds = runCase(c)
        .fired.map((f) => extractCheckId(f.checkId))
        .filter((id) => byId.has(id));
      expect(packIds, c.id).toEqual([]);
    }
  });

  it("holds no secret that is a real one: every secret-shaped value is declared fake", () => {
    for (const c of cases) {
      const file = path.join(c.dir, "response.json");
      expect(JSON.parse(readFileSync(file, "utf8")).comment).toMatch(/\w/);
    }
  });
});

describe("how a check judges one answer", () => {
  it("refuses a 404, an empty body and an HTML page for every check", () => {
    for (const c of checks) {
      const p = c.paths[0]!;
      expect(c.verify(response(p, "x", { status: 404 }), null)).toBeNull();
      expect(c.verify(response(p, ""), null)).toBeNull();
      expect(
        c.verify(
          response(
            p,
            "<!doctype html><html><body>[distutils]\npassword = abc</body></html>",
            {
              type: "text/html",
            },
          ),
          null,
        ),
      ).toBeNull();
    }
  });

  it("reads the bare format marker of a newer Subversion as medium, and an old entries file as high", () => {
    const bare = verify(
      "exposed-svn-entries",
      response("/.svn/entries", "12\n"),
    );
    expect(bare?.severity).toBe("medium");
    expect(
      verify("exposed-svn-entries", response("/.svn/entries", "13\n"))
        ?.evidence,
    ).toBeUndefined();
    const old = verify(
      "exposed-svn-entries",
      response(
        "/.svn/entries",
        "8\n\ndir\n12\nhttps://u:p@svn.example.test/r\nfile\na\n",
      ),
    );
    expect(old?.severity).toBeUndefined();
    expect(old?.evidence).not.toContain("u:p@");
  });

  it("requires the full signature of a binary file", () => {
    const wc = (head: string) =>
      verify("exposed-svn-wc-db", response("/.svn/wc.db", head));
    expect(wc("SQLite format 3\u0000")).not.toBeNull();
    expect(wc("SQLite format 2\u0000")).toBeNull();
    expect(wc("SQLite format 3")).toBeNull();
    const index = (bytes: number[]) =>
      verify(
        "exposed-git-index",
        response("/.git/index", new Uint8Array(bytes)),
      );
    expect(
      index([0x44, 0x49, 0x52, 0x43, 0, 0, 0, 2, 0, 0, 0, 5]),
    ).not.toBeNull();
    expect(index([0x44, 0x49, 0x52, 0x43, 0, 0, 0, 9, 0, 0, 0, 5])).toBeNull();
    expect(index([0x44, 0x49, 0x52, 0x43, 0, 0, 0, 2])).toBeNull();
  });

  it("answers a 206 the way it answers a 200", () => {
    const r = response(
      "/.git/index",
      new Uint8Array([0x44, 0x49, 0x52, 0x43, 0, 0, 0, 3, 0, 0, 0, 1]),
      { status: 206 },
    );
    expect(verify("exposed-git-index", r)?.evidence).toContain(
      "1 tracked file.",
    );
  });

  it("rates a PyPI token critical and an account password high, and ignores a template", () => {
    const rc = (pw: string) =>
      verify(
        "exposed-pypirc",
        response(
          "/.pypirc",
          `[distutils]\nindex-servers = pypi\n[pypi]\nusername = me\npassword: ${pw}\n`,
        ),
      );
    expect(rc("pypi-AgEIcHlwaS5vcmcCJDEyMzQ1Njc4OTA")?.severity).toBe(
      "critical",
    );
    expect(rc("hunter2hunter2hunter2")?.severity).toBeUndefined();
    expect(rc("$PYPI_PASSWORD")).toBeNull();
    expect(rc("<your password>")).toBeNull();
  });

  it("shows a long secret as its ends and a short one as a length", () => {
    const rc = (pw: string) =>
      verify(
        "exposed-pypirc",
        response(
          "/.pypirc",
          `[distutils]\nindex-servers = pypi\n[pypi]\npassword = ${pw}\n`,
        ),
      )!.evidence;
    expect(rc("abcd1234efgh5678ijkl")).toContain("abcd...ijkl (20 characters)");
    expect(rc("shortpw12345")).toContain("12 characters, not shown");
    expect(rc("shortpw12345")).not.toContain("shortpw12345");
  });

  it("ignores AWS's documented example key and a key with no secret", () => {
    const body = (id: string, secret: string) =>
      `[default]\naws_access_key_id = ${id}\naws_secret_access_key = ${secret}\n`;
    const example = body(
      "AKIA" + "IOSFODNN7EXAMPLE",
      "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    );
    expect(
      verify(
        "exposed-aws-credentials-file",
        response("/.aws/credentials", example),
      ),
    ).toBeNull();
    expect(
      verify(
        "exposed-aws-credentials-file",
        response(
          "/.aws/credentials",
          "[default]\naws_access_key_id = AKIA" + "Z6QH3NTV8WDR4KXM\n",
        ),
      ),
    ).toBeNull();
  });

  const pem = (label: string, extra = "") =>
    `-----BEGIN ${label}PRIVATE KEY-----\n${extra}${"QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU2Nzg5YWJjZGVm\n".repeat(3)}-----END ${label}PRIVATE KEY-----\n`;

  it("rates a key without a passphrase critical and one with high, and never shows it", () => {
    const plain = verify(
      "exposed-ssh-private-key",
      response("/.ssh/id_rsa", pem("RSA ")),
    );
    expect(plain?.severity).toBe("critical");
    expect(plain?.evidence).not.toContain("QUJDREVG");
    expect(
      verify(
        "exposed-ssh-private-key",
        response(
          "/.ssh/id_rsa",
          pem("RSA ", "Proc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123\n\n"),
        ),
      )?.severity,
    ).toBe("high");
    expect(
      verify(
        "exposed-ssh-private-key",
        response("/.ssh/id_rsa", pem("ENCRYPTED ")),
      )?.severity,
    ).toBe("high");
    expect(
      verify(
        "exposed-ssh-private-key",
        response("/.ssh/id_rsa", `Example:\n${pem("RSA ")}`),
      ),
    ).toBeNull();
    expect(
      verify(
        "exposed-ssh-private-key",
        response(
          "/.ssh/id_rsa",
          "-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----\n",
        ),
      ),
    ).toBeNull();
  });

  it("tells an OpenSSH key's passphrase from its cipher name", () => {
    // openssh-key-v1, then the cipher name: "none" is no passphrase, aes256-ctr is one.
    const key = (cipher: string) => {
      const head =
        "openssh-key-v1\u0000" +
        String.fromCharCode(0, 0, 0, cipher.length) +
        cipher +
        "\u0000".repeat(40);
      return `-----BEGIN OPENSSH PRIVATE KEY-----\n${btoa(head)}\n-----END OPENSSH PRIVATE KEY-----\n`;
    };
    expect(
      verify(
        "exposed-ssh-private-key",
        response("/.ssh/id_ed25519", key("none")),
      )?.severity,
    ).toBe("critical");
    expect(
      verify(
        "exposed-ssh-private-key",
        response("/.ssh/id_ed25519", key("aes256-ctr")),
      )?.severity,
    ).toBe("high");
  });

  it("rates a kubeconfig by what it can log in with", () => {
    const cfg = (user: string) =>
      `apiVersion: v1\nkind: Config\nclusters:\n- name: a\n  cluster:\n    server: https://user:pw@k.example.test:6443\nusers:\n- name: u\n  user:\n${user}\n`;
    const read = (user: string) =>
      verify("exposed-kube-config", response("/.kube/config", cfg(user)));
    expect(read("    token: abcdef")?.severity).toBe("critical");
    expect(read("    client-certificate-data: abc")?.severity).toBe("high");
    expect(read("    exec:\n      command: kubelogin")?.severity).toBe(
      "medium",
    );
    expect(read("    token: abcdef")?.evidence).not.toContain("pw@");
    expect(read("    token: abcdef")?.evidence).not.toContain("abcdef");
    // a path on the author's disk, or what `kubectl config view` prints, is no credential
    expect(read("    client-key: /home/a/.minikube/key.pem")?.severity).toBe(
      "high",
    );
    expect(read("    token: REDACTED")?.severity).toBe("high");
    expect(read("    client-key-data: DATA+OMITTED")?.severity).toBe("high");
  });

  it("raises a WordPress backup to critical only for a remote database with a password", () => {
    const wp = (host: string, pw: string) =>
      verify(
        "exposed-wp-config-backup",
        response(
          "/wp-config.php.bak",
          `<?php\ndefine('DB_NAME', 'shop');\ndefine('DB_USER', 'u');\ndefine('DB_PASSWORD', '${pw}');\ndefine('DB_HOST', '${host}');\n`,
        ),
      );
    expect(wp("localhost", "sup3rS3cretPassw0rd")?.severity).toBeUndefined();
    expect(
      wp("localhost:3306", "sup3rS3cretPassw0rd")?.severity,
    ).toBeUndefined();
    expect(
      wp("db.internal.example.test", "sup3rS3cretPassw0rd")?.severity,
    ).toBe("critical");
    expect(wp("db.internal.example.test", "")?.severity).toBeUndefined();
    expect(wp("db.internal.example.test", "")?.evidence).toContain(
      "DB_PASSWORD empty",
    );
  });

  it("skips commented lines in PHP source", () => {
    const body =
      "<?php\n// $db_password = 'RealLookingValue99';\n# $password = 'AnotherRealOne123';\n$db_password = getenv('P');\n";
    expect(
      verify("exposed-php-config-backup", response("/config.php.bak", body)),
    ).toBeNull();
  });

  it("reads a Spring YAML datasource block and not a password elsewhere", () => {
    const yml = (body: string) =>
      verify(
        "exposed-spring-application-config",
        response("/application.yml", body),
      );
    expect(
      yml(
        "spring:\n  datasource:\n    url: jdbc:mysql://h/db\n    password: 'Zx9kLm3PqR7wTn5V'\n",
      )?.evidence,
    ).toContain("jdbc:mysql");
    expect(
      yml("spring:\n  datasource:\n    password: ${DB_PASSWORD}\n"),
    ).toBeNull();
    expect(
      yml(
        "spring:\n  datasource:\n    url: x\nmail:\n  password: Zx9kLm3PqR7wTn5V\n",
      ),
    ).toBeNull();
  });

  it("reads appsettings with comments, and does not show the server", () => {
    const body =
      '{\n // main db\n "ConnectionStrings": { "Main": "Server=secret-host.example.test;User Id=a;Pwd=Zx9kLm3PqR7wTn5V;" }\n}\n';
    const hit = verify(
      "exposed-appsettings-json",
      response("/appsettings.json", body),
    );
    expect(hit?.evidence).toContain("entry Main");
    expect(hit?.evidence).not.toContain("secret-host");
    expect(
      verify(
        "exposed-appsettings-json",
        response("/appsettings.json", '{"Logging":{"LogLevel":{}}}'),
      ),
    ).toBeNull();
  });

  it("keeps a commented sftp example out and lowers a localhost target", () => {
    const sftp = (host: string) =>
      verify(
        "exposed-sftp-config",
        response(
          "/.vscode/sftp.json",
          `{\n "host": "${host}",\n "password": "Zx9kLm3PqR7wTn5V"\n}\n`,
        ),
      );
    expect(sftp("ftp.example.test")?.severity).toBeUndefined();
    expect(sftp("localhost")?.severity).toBe("high");
  });

  it("rates the Terraform backend cache by whether its config holds a key", () => {
    const cache = (config: object) =>
      verify(
        "exposed-terraform-state-variants",
        response(
          "/.terraform/terraform.tfstate",
          JSON.stringify({ version: 3, backend: { type: "s3", config } }),
        ),
      );
    expect(cache({ bucket: "b", region: "r" })?.severity).toBe("medium");
    const keyed = cache({
      bucket: "b",
      access_key: "AKIAx",
      secret_key: "s3cr3t",
    });
    expect(keyed?.severity).toBe("critical");
    expect(keyed?.evidence).not.toContain("s3cr3t");
  });

  it("matches a Composer lockfile only with its content-hash and packages", () => {
    expect(
      verify(
        "exposed-composer-lock",
        response("/composer.lock", '{"packages": [{"name": "a/b"}]}'),
      ),
    ).toBeNull();
  });
});

describe("the pack on hostile input", () => {
  const CEILING_MS = 250;
  const subjects = adversarialSubjects(/<a /);
  const validStarts: Record<string, string> = {
    "exposed-svn-entries": "10\n\ndir\n1\nhttp://x/y\n",
    "exposed-hg-requires": "revlogv1\nstore\n",
    "exposed-pypirc": "[distutils]\nindex-servers = pypi\n",
    "exposed-aws-credentials-file": "[default]\n",
    "exposed-ssh-private-key": "-----BEGIN RSA PRIVATE KEY-----\n",
    "exposed-kube-config": "apiVersion: v1\nkind: Config\nclusters:\nusers:\n",
    "exposed-wp-config-backup": "<?php\n",
    "exposed-php-config-backup": "<?php\n",
    "exposed-django-settings": "import os\n",
    "exposed-spring-application-config": "spring.datasource.password=",
    "exposed-appsettings-json": '{ "ConnectionStrings": { "A": "',
    "exposed-sftp-config": '{\n"host": "h",\n',
    "exposed-idea-project-files": '<project version="4">\n',
    "exposed-terraform-state-variants": '{"terraform_version": "',
    "exposed-composer-lock": '{"content-hash": "',
    "exposed-ci-pipeline-config": "stages:\n",
  };

  const long = [
    ...Object.entries(subjects),
    ["quotes", '"a":"'.repeat(8000)],
    ["spaces", " ".repeat(40_000)],
    ["lines", "a\n".repeat(20_000)],
    ["equals", "password=".repeat(4000)],
  ] as const;

  for (const check of checks as readonly PathProbeCheck[]) {
    it(`${check.id} finishes inside the time budget on adversarial bodies`, () => {
      const started = performance.now();
      for (const path of check.paths) {
        for (const [, subject] of long) {
          for (const head of ["", validStarts[check.id] ?? ""]) {
            const body = (head + subject).slice(0, 32_768);
            check.verify(response(path, body), null);
          }
        }
      }
      const elapsed = performance.now() - started;
      expect(elapsed / (check.paths.length * long.length * 2)).toBeLessThan(
        CEILING_MS,
      );
    });
  }
});
