import { describe, it, expect } from "vitest";
import {
  CODE_LANGUAGES,
  buildCodeSample,
  type RequestShape,
} from "@/lib/api/code-samples";

const POST: RequestShape = {
  method: "POST",
  url: "https://vulnradar.dev/api/v3/scan",
  body: '{\n  "url": "https://example.com"\n}',
  apiKey: "vr_live_abc",
};

const GET: RequestShape = {
  method: "GET",
  url: "https://vulnradar.dev/api/v3/history/42",
};

describe("buildCodeSample", () => {
  it("has a generator for every advertised language", () => {
    for (const lang of CODE_LANGUAGES) {
      const code = buildCodeSample(lang.id, POST);
      expect(code.length).toBeGreaterThan(0);
    }
  });

  it("embeds the pasted key and a compacted single-line body (curl)", () => {
    const code = buildCodeSample("curl", POST);
    expect(code).toContain("curl -X POST 'https://vulnradar.dev/api/v3/scan'");
    expect(code).toContain("Authorization: Bearer vr_live_abc");
    expect(code).toContain("Content-Type: application/json");
    // Compacted to one line, no embedded newline.
    expect(code).toContain(`-d '{"url":"https://example.com"}'`);
  });

  it("falls back to a placeholder when no key is given", () => {
    const code = buildCodeSample("python", { ...POST, apiKey: undefined });
    expect(code).toContain("Bearer YOUR_API_KEY");
    expect(code).not.toContain("vr_live_abc");
  });

  it("omits the body and Content-Type for a GET request", () => {
    for (const id of ["curl", "javascript", "python", "go", "php", "java"]) {
      const code = buildCodeSample(id, GET);
      expect(code).not.toContain("application/json");
      expect(code).not.toContain("example.com");
    }
  });

  it("escapes double quotes for Java's string literal body", () => {
    const code = buildCodeSample("java", POST);
    // The JSON body is embedded in a double-quoted Java string, so its quotes
    // must be backslash-escaped or the snippet would not compile.
    expect(code).toContain('ofString("{\\"url\\":\\"https://example.com\\"}")');
  });

  it("uses the requests convenience method matching the verb (python)", () => {
    expect(buildCodeSample("python", POST)).toContain("requests.post(");
    expect(buildCodeSample("python", GET)).toContain("requests.get(");
  });

  it("unknown language ids fall back to cURL", () => {
    expect(buildCodeSample("cobol", POST)).toContain("curl -X POST");
  });
});

// A body holding a single quote, a double quote, a newline and a backslash:
// every one of them is special in at least one target language.
const AWKWARD_BODY = JSON.stringify({ note: `it's "q"\nline\\back` });

/** The last single-quoted literal on the line that carries the body. */
function lastSingleQuoted(code: string, marker: string): string {
  const line = code.split("\n").find((l) => l.includes(marker)) ?? "";
  const all = [...line.matchAll(/'((?:[^'\\]|\\.)*)'/g)];
  return all[all.length - 1]?.[1] ?? "";
}

describe("string bodies survive each language's escaping", () => {
  const awkward: RequestShape = { ...POST, body: AWKWARD_BODY };

  it("cURL: a single quote closes, escapes and reopens the shell string", () => {
    const code = buildCodeSample("curl", awkward);
    const literal = code.match(/-d ('(?:[^']|'\\'')*')$/)?.[1] ?? "";
    expect(literal.replace(/'\\''/g, "'").slice(1, -1)).toBe(AWKWARD_BODY);
  });

  it.each(["python", "go", "java", "csharp"])(
    "%s: the body is a double-quoted literal that reads back to the JSON",
    (lang) => {
      expect(buildCodeSample(lang, awkward)).toContain(
        JSON.stringify(AWKWARD_BODY),
      );
    },
  );

  it.each([
    ["php", "CURLOPT_POSTFIELDS"],
    ["ruby", "request.body"],
  ])("%s: backslash and quote are escaped in the literal", (lang, marker) => {
    const literal = lastSingleQuoted(buildCodeSample(lang, awkward), marker);
    expect(literal.replace(/\\(['\\])/g, "$1")).toBe(AWKWARD_BODY);
  });

  it("shell-quotes the URL too", () => {
    const code = buildCodeSample("curl", {
      ...GET,
      url: "https://x.test/a?q=it's",
    });
    expect(code).toContain(`'https://x.test/a?q=it'\\''s'`);
  });
});

describe("auth flavours", () => {
  const SESSION_POST: RequestShape = { ...POST, auth: "session" };

  it("a session operation names a Cookie placeholder and no Authorization", () => {
    for (const lang of CODE_LANGUAGES) {
      const code = buildCodeSample(lang.id, SESSION_POST);
      expect(code).toContain("YOUR_SESSION_COOKIE");
      expect(code).not.toContain("Authorization");
      expect(code).not.toContain("vr_live_abc");
      expect(code).toContain("Session only");
    }
  });

  it("opens with a comment in the language's own syntax", () => {
    expect(buildCodeSample("curl", SESSION_POST)).toMatch(/^# Session/);
    expect(buildCodeSample("go", SESSION_POST)).toMatch(/^\/\/ Session/);
    expect(buildCodeSample("php", SESSION_POST)).toMatch(
      /^<\?php\n\/\/ Session/,
    );
  });

  it("sends the Origin a cookie write needs, and none on a GET", () => {
    expect(buildCodeSample("curl", SESSION_POST)).toContain(
      "-H 'Origin: https://vulnradar.dev'",
    );
    expect(buildCodeSample("curl", { ...GET, auth: "session" })).not.toContain(
      "Origin",
    );
  });

  it("a public operation carries no credential at all", () => {
    for (const lang of CODE_LANGUAGES) {
      const code = buildCodeSample(lang.id, { ...GET, auth: "public" });
      expect(code).not.toContain("Authorization");
      expect(code).not.toContain("Cookie");
      expect(code).not.toContain("YOUR_API_KEY");
    }
  });

  it("a key operation still sends the Bearer header", () => {
    expect(buildCodeSample("curl", POST)).toContain(
      "-H 'Authorization: Bearer vr_live_abc'",
    );
  });

  it("a DELETE with a body keeps it", () => {
    const code = buildCodeSample("curl", { ...POST, method: "DELETE" });
    expect(code).toContain("-X DELETE");
    expect(code).toContain("-d ");
  });
});
