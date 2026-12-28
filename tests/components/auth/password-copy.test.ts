import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzePassword,
  checkPasswordRequirements,
} from "@/lib/auth/password-strength";
import {
  isKnownHint,
  passwordHint,
  requirementLabel,
  strengthLabel,
} from "@/components/auth/password-copy";
import { PASSWORD_MIN_LENGTH } from "@/lib/config/client-constants";
import { authT } from "./_intl";

/**
 * lib/auth/password-strength.ts writes English and is shared with the server,
 * so the sign-up and reset screens translate what it says: requirements by id,
 * the strength by level, and the advice by recognising the sentence.
 */
describe("strengthLabel", () => {
  it("has a word for each of the five levels, in each language", () => {
    expect([0, 1, 2, 3, 4].map((l) => strengthLabel(l, authT()))).toEqual([
      "Too Weak",
      "Weak",
      "Fair",
      "Strong",
      "Very Strong",
    ]);
    expect([0, 4].map((l) => strengthLabel(l, authT("de")))).toEqual([
      "Zu schwach",
      "Sehr stark",
    ]);
  });

  it("holds a level outside the range at its end", () => {
    expect(strengthLabel(9, authT())).toBe("Very Strong");
    expect(strengthLabel(-1, authT())).toBe("Too Weak");
  });
});

describe("requirementLabel", () => {
  const requirements = checkPasswordRequirements("");

  it("names every requirement the checker can return", () => {
    const labels = requirements.map((r) => requirementLabel(r, authT()));
    expect(labels).toEqual([
      `At least ${PASSWORD_MIN_LENGTH} characters`,
      "A lowercase letter",
      "An uppercase letter",
      "A number",
      "A special character",
      "Doesn't contain your email",
      "Doesn't contain your name",
      'Doesn\'t contain "VulnRadar"',
      "Not a common password with an ending added",
    ]);
  });

  it("is the checker's own text only for an id it has never heard of", () => {
    expect(
      requirementLabel(
        { id: "future", label: "Brand new", met: false },
        authT(),
      ),
    ).toBe("Brand new");
  });

  it("reads in German", () => {
    expect(requirementLabel(requirements[0], authT("de"))).toBe(
      `Mindestens ${PASSWORD_MIN_LENGTH} Zeichen`,
    );
  });
});

describe("passwordHint", () => {
  it("returns nothing when there is no advice", () => {
    expect(passwordHint(undefined, authT())).toBeUndefined();
  });

  it("carries the numbers out of the sentence", () => {
    expect(
      passwordHint(
        "Contains 2 sequential character sequence(s) (abc, 123)",
        authT(),
      ),
    ).toBe("Contains 2 sequential runs (abc, 123)");
    expect(
      passwordHint(
        "Use at least 3 different character types (you have 1)",
        authT(),
      ),
    ).toBe("Use at least 3 different character types (you have 1)");
    expect(
      passwordHint(
        "Use at least 12 characters for better security",
        authT("de"),
      ),
    ).toBe("Nutze mindestens 12 Zeichen für mehr Sicherheit");
  });

  it("falls back to a general line for advice it does not recognise", () => {
    expect(passwordHint("Something new the analyzer says", authT())).toBe(
      "Make it longer and less predictable.",
    );
  });

  it("recognises everything the analyzer says about real passwords", () => {
    const said = new Set<string>();
    for (const pw of [
      "a",
      "abc",
      "password",
      "qwerty12",
      "aaaa1111",
      "abc123abc123",
      "Tr0ub4dor&3",
      "correct horse battery staple",
    ]) {
      const { feedback } = analyzePassword(pw);
      for (const line of [...feedback.suggestions, ...feedback.warnings]) {
        said.add(line);
      }
    }
    expect(said.size).toBeGreaterThan(4);
    expect([...said].filter((line) => !isKnownHint(line))).toEqual([]);
  });

  it("recognises every sentence written in the analyzer's source", () => {
    // A new suggestion added to lib/auth/password-strength.ts without a line
    // here would silently show the general fallback in every language.
    const source = readFileSync(
      path.resolve(__dirname, "../../../lib/auth/password-strength.ts"),
      "utf8",
    );
    const pushed = [
      ...source.matchAll(
        /(?:suggestions|warnings)\.push\(\s*[`"]([^`"]+)[`"]/g,
      ),
    ].map((m) => m[1].replace(/\$\{[^}]+\}/g, "3"));
    expect(pushed.length).toBe(9);
    expect(pushed.filter((line) => !isKnownHint(line))).toEqual([]);
  });
});
