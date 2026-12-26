import { readFileSync } from "node:fs";
import { NextResponse } from "next/server";
import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/config";
import {
  inReadersLanguage,
  inReadersWords,
  translator,
} from "@/lib/i18n/server-text/translate";
import { serverMessages } from "../../../scripts/i18n/server-messages.mjs";

const slots = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort().join();

function read(locale: string): Record<string, string> {
  return JSON.parse(
    readFileSync(`lib/i18n/server-text/${locale}.json`, "utf8"),
  );
}

const page = (locale: string, init: RequestInit = {}) =>
  new Request("https://example.test/api/internal/x", {
    ...init,
    headers: { cookie: `a=b; vr_locale=${locale}`, ...init.headers },
  });

describe("what the server answers, in the reader's language", () => {
  const english = [...serverMessages().keys()].sort();

  it.each(LOCALES.filter((locale) => locale !== "en"))(
    "%s has every sentence, with its values and no em dash",
    (locale) => {
      const words = read(locale);
      expect(Object.keys(words).sort()).toEqual(english);
      for (const [text, translated] of Object.entries(words)) {
        expect(translated, text).not.toBe("");
        expect(translated, text).not.toContain("—");
        expect(slots(translated), text).toBe(slots(text));
      }
    },
  );

  it("puts the values back, in their own language where it has one", () => {
    const translate = translator({
      "Try again in {0}.": "In {0} noch einmal.",
      "{0} minutes": "{0} Minuten",
      "{0} must be {1}.": "{1}: {0}.",
      "Name must be {0}.": "Name: {0}.",
    });
    expect(translate("Try again in 5 minutes.")).toBe(
      "In 5 Minuten noch einmal.",
    );
    expect(translate("Colour must be $1 & blue.")).toBe("$1 & blue: Colour.");
    expect(translate("Name must be short.")).toBe("Name: short.");
    expect(translate("Nobody wrote this.")).toBe("Nobody wrote this.");
  });

  it("translates an error and keeps its status, codes and cookies", async () => {
    const answer = NextResponse.json(
      { error: "Teams are disabled on this deployment.", code: "FORBIDDEN" },
      { status: 403 },
    );
    answer.cookies.set("one", "1");
    answer.cookies.set("two", "2");
    const translated = await inReadersLanguage(page("de"), answer);
    expect(translated.status).toBe(403);
    expect(translated.headers.getSetCookie()).toHaveLength(2);
    expect(await translated.json()).toEqual({
      error: read("de")["Teams are disabled on this deployment."],
      code: "FORBIDDEN",
    });
  });

  it("leaves English readers, scripts and page data alone", async () => {
    const answer = NextResponse.json(
      { error: "Invalid tag." },
      { status: 400 },
    );
    expect(await inReadersLanguage(page("en"), answer)).toBe(answer);
    const script = page("de", { headers: { authorization: "Bearer x" } });
    expect(await inReadersLanguage(script, answer)).toBe(answer);
    expect(await inReadersWords(script, "Invalid tag.")).toBe("Invalid tag.");
    const data = NextResponse.json({ message: "Code sent." });
    expect(await inReadersLanguage(page("de"), data)).toBe(data);
  });

  it("translates what a change answered", async () => {
    const answer = NextResponse.json({ message: "Code sent." });
    const request = page("ja", { method: "POST" });
    const translated = await inReadersLanguage(request, answer);
    expect((await translated.json()).message).toBe(read("ja")["Code sent."]);
  });
});
