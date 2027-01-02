/**
 * The letter a page gets for its headers and cookies alone: weak setups that
 * look careful must drop, and careful ones written differently must not.
 */
import { describe, expect, it } from "vitest";
import { runSyncChecks } from "@/lib/scanner/engine";
import { describeResponse } from "@/lib/scanner/response-scope";
import { gradeByRules } from "@/lib/scanner/rule-grade";

const URL_ = "https://www.example.test/";
const LOCKED = "object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const BODY =
  '<!doctype html><html lang="en"><head><title>Orders</title></head><body><main>Orders</main></body></html>';
const CAREFUL = {
  "content-type": "text/html; charset=utf-8",
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "content-security-policy": `default-src 'self'; ${LOCKED}`,
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
};

function letter(changed: Record<string, string | string[]>): string | null {
  const headers = new Headers();
  for (const [name, value] of Object.entries({ ...CAREFUL, ...changed }))
    for (const one of [value].flat()) headers.append(name, one);
  const { findings } = runSyncChecks(
    URL_,
    headers,
    BODY,
    null,
    undefined,
    URL_,
    describeResponse(200, headers, BODY),
  );
  return gradeByRules(findings).grade;
}

const csp = (policy: string) =>
  letter({ "content-security-policy": `${policy}; ${LOCKED}` });
const cookies = (...set: string[]) => letter({ "set-cookie": set });

describe("the grade of a page with careful headers", () => {
  it("is A+", () => expect(letter({})).toBe("A+"));

  it.each([
    "script-src *",
    "default-src *",
    "script-src 'self'; script-src-elem *",
    "default-src https:",
    "script-src 'self' data:",
    "default-src 'self' 'unsafe-inline'",
    "img-src 'self'",
  ])("is B when the policy does not limit scripts: %s", (policy) => {
    expect(csp(policy)).toBe("B");
  });

  it.each([
    "default-src 'self'; connect-src *",
    "default-src 'self'; style-src * 'unsafe-inline'",
    "default-src 'self'; img-src * data: blob:",
    "script-src * 'strict-dynamic' 'nonce-k3Jx9QpL2mVb7TzR5wYc1A=='",
    "script-src 'self' *.example.test",
  ])("stays A+ when only something else is open: %s", (policy) => {
    expect(csp(policy)).toBe("A+");
  });

  it("is B for a header that is there and protects nothing", () => {
    expect(letter({ "x-content-type-options": "yes" })).toBe("B");
    const framing = (who: string) =>
      letter({
        "content-security-policy": `default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors ${who}`,
      });
    expect(framing("*")).toBe("B");
    expect(framing("'self' *.example.test")).toBe("A+");
  });

  it("reads two policies as both applying, and names in any case", () => {
    const two = (...sent: string[]) =>
      letter({ "content-security-policy": sent });
    expect(
      two("frame-ancestors 'none'", "default-src 'none'; base-uri 'none'"),
    ).toBe("A+");
    expect(
      two(`default-src 'self' 'unsafe-inline'; ${LOCKED}`, "script-src 'self'"),
    ).toBe("A+");
    expect(two(`script-src *; ${LOCKED}`, "img-src 'self'")).toBe("B");
    expect(two(`DEFAULT-SRC 'SELF'; ${LOCKED.toUpperCase()}`)).toBe("A+");
  });

  it("does not fall for a cookie that is not a sign-in, or is deleted", () => {
    expect(
      cookies("theme=dark; Path=/", "_ga=GA1.1.12.67; Path=/", "SERVERID=web3"),
    ).toBe("A+");
    expect(cookies("session=; Path=/; Max-Age=0")).toBe("A+");
  });

  it("falls for a sign-in cookie without its flags", () => {
    expect(
      cookies("sessionid=k3Jx9QpL2mVb7TzR5wYc1A; Path=/; Secure; HttpOnly"),
    ).toBe("A");
    expect(
      cookies("sessionid=k3Jx9QpL2mVb7TzR5wYc1A; Path=/; Secure; SameSite=Lax"),
    ).toBe("C");
  });
});
