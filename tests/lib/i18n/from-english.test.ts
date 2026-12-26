/**
 * The comparison data and the brand palette stay English in code and reach a
 * reader through their `data` messages, matched by the English itself. A
 * sentence edited on one side only would print in English in every language.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LOGO_PALETTE,
  SEVERITY_PALETTE,
  UI_PALETTE,
  USE_TERMS,
} from "@/lib/brand/kit";
import { fromEnglish } from "@/lib/i18n/from-english";
import alternatives from "@/lib/i18n/messages/en/alternatives.json";
import brand from "@/lib/i18n/messages/en/brand.json";
import staffInvite from "@/lib/i18n/messages/en/staffInvite.json";
import { getAllAlternatives } from "@/lib/seo/alternatives";
import { alternativeValues } from "@/lib/seo/alternatives-words";
import {
  NOT_TESTED,
  TOOL_STRENGTHS,
  VULNRADAR_STRENGTHS,
} from "@/lib/seo/not-tested";

const untranslated = (
  english: Record<string, string>,
  strings: string[],
  values?: Record<string, string>,
) => {
  const word = fromEnglish(english, () => "translated", values);
  return strings.filter((text) => word(text) !== "translated");
};

/** Messages no data sentence reaches. */
const unused = (
  english: Record<string, string>,
  strings: string[],
  values: Record<string, string> = {},
) =>
  Object.values(english).filter(
    (message) =>
      !strings.includes(
        message.replace(/\{(\w+)\}/g, (_, name) => values[name]),
      ),
  );

describe("the data messages", () => {
  it("hold every sentence of the comparisons, word for word", () => {
    const strings = [
      ...getAllAlternatives().flatMap((a) => [
        a.category,
        a.summary,
        a.positioning,
        ...a.rows.flatMap((r) => [r.feature, r.vulnradar, r.them]),
        ...a.differentiators,
        ...a.faq.flatMap((f) => [f.question, f.answer]),
      ]),
      ...NOT_TESTED.flatMap((n) => [n.name, n.fact]),
      ...TOOL_STRENGTHS.map((t) => t.stronger),
      ...VULNRADAR_STRENGTHS,
    ];
    expect(
      untranslated(alternatives.data, strings, alternativeValues("en")),
    ).toEqual([]);
    expect(unused(alternatives.data, strings, alternativeValues("en"))).toEqual(
      [],
    );
  });

  it("hold every word of the brand palette", () => {
    const strings = [
      USE_TERMS,
      ...LOGO_PALETTE.flatMap((c) => [c.name, c.part]),
      ...UI_PALETTE.flatMap((c) => [c.name, c.use]),
      ...SEVERITY_PALETTE.map((c) => c.name),
    ];
    expect(untranslated(brand.data, strings)).toEqual([]);
  });

  it("match the sentences the invite route answers with", () => {
    const route = readFileSync(
      "app/api/internal/auth/staff-invite/[token]/route.ts",
      "utf8",
    );
    for (const sentence of Object.values(staffInvite.server)) {
      expect(route).toContain(`"${sentence}"`);
    }
  });
});
