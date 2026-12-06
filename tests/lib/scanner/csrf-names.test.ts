import { describe, it, expect } from "vitest";
import { looksLikeCsrfFieldName } from "@/lib/scanner/csrf-names";
import { formChecks } from "@/lib/scanner/checks/page-checks/forms";
import { buildPageContext } from "@/lib/scanner/page-context";

describe("looksLikeCsrfFieldName", () => {
  it.each([
    "csrf_token",
    "_csrf",
    "csrfmiddlewaretoken",
    "authenticity_token",
    "__RequestVerificationToken",
    "_wpnonce",
    "sesskey",
    "logintoken",
    "form_key",
    "form_token",
    "XSRF-TOKEN",
    "token",
  ])("accepts %s", (name) => {
    expect(looksLikeCsrfFieldName(name)).toBe(true);
  });

  it.each(["email", "password", "amount", "tokenizer", "id", ""])(
    "rejects %s",
    (name) => {
      expect(looksLikeCsrfFieldName(name)).toBe(false);
    },
  );

  it("treats a missing name as no token", () => {
    expect(looksLikeCsrfFieldName(null)).toBe(false);
  });
});

describe("page-form-missing-csrf-token severity", () => {
  const check = formChecks.find(
    (c) => c.id === "page-form-missing-csrf-token",
  )!;
  function run(body: string, cookies: string[] = []) {
    const headers = new Headers();
    for (const c of cookies) headers.append("set-cookie", c);
    const hit = check.run(
      buildPageContext("https://example.com/", headers, body),
    );
    return Array.isArray(hit) ? hit[0] : hit;
  }

  it("is medium when a session cookie would travel with the forged post", () => {
    const hit = run('<form method="post" action="/a"><input name="x"></form>', [
      "PHPSESSID=abc; path=/",
    ]);
    expect(hit?.severity).toBe("medium");
  });

  it("is low for a login form with nothing session-like to forge", () => {
    const hit = run(
      '<form method="post" action="/login"><input type="password" name="p"></form>',
    );
    expect(hit?.severity).toBe("low");
  });

  it("counts only the forms it flagged", () => {
    const hit = run(
      '<form method="post" action="/a"><input name="x"></form><form method="post" action="/b"><input name="csrf_token" type="hidden"></form>',
      ["PHPSESSID=abc; path=/"],
    );
    expect(hit?.evidence).toMatch(/^1 of 2 state-changing/);
  });

  it("is quiet when every session cookie is SameSite=Strict", () => {
    const hit = run('<form method="post" action="/a"><input name="x"></form>', [
      "session=abc; SameSite=Strict",
      "other=1",
    ]);
    expect(hit).toBeNull();
  });
});
