import { describe, expect, it } from "vitest";
import { readsAsWords } from "@/lib/scanner/_helpers";
import { detectors } from "@/lib/scanner/checks/code";

describe("readsAsWords", () => {
  it.each([
    "createBraintreeTokenizationKey",
    "getPayPalClientSecretFromEnv",
    "process.env.VULTR_API_KEY",
    "your-auth0-client-secret",
    "YOUR_RUBYGEMS_API_KEY_HERE",
    "xxxxxxxxxxxxxxxxxxxxxxxx",
  ])("takes %s for words", (value) => {
    expect(readsAsWords(value)).toBe(true);
  });

  it("almost never takes random characters for words", () => {
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    // A fixed sequence, so a run never differs from the last one.
    let seed = 20261229;
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let taken = 0;
    for (let i = 0; i < 20_000; i++) {
      let value = "";
      for (let j = 0; j < 20; j++) value += alphabet[Math.floor(next() * 62)];
      if (readsAsWords(value)) taken++;
    }
    expect(taken).toBeLessThan(20);
  });
});

describe("code-sqli-raw-query-string", () => {
  const detect = detectors["code-sqli-raw-query-string"]!;
  const fires = (body: string) =>
    detect("https://a.example.test/app.js", new Headers(), body) !== null;

  it.each(["SELECT * FROM t WHERE id = ", "SHOW TABLES LIKE ", "(SELECT "])(
    "fires when %s is joined to the request",
    (sql) => expect(fires(`db.query("${sql}" + req.query.x)`)).toBe(true),
  );

  it("stays quiet on a cache key", () => {
    expect(fires('cache.query("user:" + req.query.x)')).toBe(false);
  });
});
