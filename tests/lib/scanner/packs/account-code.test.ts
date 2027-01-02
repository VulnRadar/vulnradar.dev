import { describe, expect, it } from "vitest";
import { judgeCase, loadCorpus, runCase } from "../corpus/_harness";
import { ACCOUNT_CODE_PATTERNS, pack } from "@/lib/scanner/packs/account-code";
import { buildPageContext } from "@/lib/scanner/page-context";
import { assertLinear } from "../inventory/_assert-linear";

/**
 * The account-code pack over its own corpus cases, and the small differences
 * that decide between a mistake and the way it should be written.
 */

const cases = loadCorpus().filter((c) => c.id.startsWith("account-code/"));

const found = (body: string, type = "text/javascript") => {
  const ctx = buildPageContext(
    "https://www.example.test/file",
    new Headers({ "content-type": type }),
    body,
  );
  return pack.pageChecks.filter((c) => c.run(ctx)).map((c) => c.id);
};
const route = (code: string) =>
  `const app = express();\napp.post('/x', async (req, res) => { ${code} });\n`;
const php = (code: string) => found(`<?php\n${code}\n`, "text/plain");

describe("account-code corpus", () => {
  it("has both kinds of case", () => {
    const kinds = new Set(cases.map((c) => c.expect.kind));
    expect([...kinds].sort()).toEqual(["look-alike", "true-positive"]);
  });
  for (const c of cases)
    it(`${c.id} behaves as its expect.json says`, () => {
      expect(judgeCase(c, runCase(c), new Set(), new Set())).toEqual([]);
    });
});

describe("account-code details", () => {
  it("follows a password through the variable that holds its hash", () => {
    const save = (first: string) =>
      found(
        route(
          `${first} await db.query('INSERT INTO users (email, password) VALUES ($1, $2)', [email, password]);`,
        ),
      );
    expect(save("const { email, password } = req.body;")).toEqual([
      "code-password-kept-as-typed",
    ]);
    expect(
      save("const password = await bcrypt.hash(req.body.pw, 12);"),
    ).toEqual([]);
  });

  it("leaves a repeated password and a missing cookie alone", () => {
    expect(
      found(route("if (req.body.password !== req.body.password2) return;")),
    ).toEqual([]);
    expect(found(route("if (req.cookies.role === undefined) return;"))).toEqual(
      [],
    );
  });

  it("does not read a comment as code", () => {
    expect(
      found(
        `const app = express();\n// if (req.cookies.role === 'admin') was wrong\napp.get('/a', (req, res) => res.end());\n`,
      ),
    ).toEqual([]);
  });

  it("accepts every way to stop a PHP page", () => {
    const guard = (stop: string) =>
      php(
        `if (empty($_SESSION['id'])) {\n  header('Location: login.php');${stop}\n}\nshow();`,
      );
    expect(guard("")).toEqual(["code-page-runs-after-redirect"]);
    for (const stop of ["exit;", "exit();", "die;", "return;"])
      expect(guard(`\n  ${stop}`)).toEqual([]);
  });

  it("says nothing about a page that shows such code", () => {
    expect(
      found(
        "<html><body><pre>app.get('/admin', (req, res) => { if (req.cookies.role === 'admin') x(); })</pre></body></html>",
        "text/html",
      ),
    ).toEqual([]);
  });

  it("runs in linear time on adversarial input", () => {
    for (const re of ACCOUNT_CODE_PATTERNS) assertLinear(re);
  });
});
