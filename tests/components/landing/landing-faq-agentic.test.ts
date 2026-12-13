/**
 * The home FAQ's "AI pentesting" answer is the same claim as the one on every
 * /alternatives page (AGENTIC_PENTEST_FAQ), but the home page reads it from
 * its own catalog so it can be translated. The English copy of the two must
 * stay one sentence, or the two pages would make different promises.
 */
import { describe, expect, it } from "vitest";
import { APP_NAME } from "@/lib/config/constants";
import { AGENTIC_PENTEST_FAQ } from "@/lib/seo/alternatives";
import { landingText } from "./_render";

describe("the home page's agentic-pentest answer", () => {
  it("is the comparison pages' answer word for word, in English", () => {
    const fill = (value: string) => value.replaceAll("{app}", APP_NAME);
    expect(fill(landingText("en", "faq.agentic.q"))).toBe(
      AGENTIC_PENTEST_FAQ.question,
    );
    expect(fill(landingText("en", "faq.agentic.a"))).toBe(
      AGENTIC_PENTEST_FAQ.answer,
    );
  });
});
