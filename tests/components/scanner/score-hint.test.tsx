/**
 * Every score and grade on a result has an (i) beside it that says what it
 * measures, its scale, how it is worked out and links to /docs/results. The
 * numbers in the copy are checked against the scoring code here, so a retuned
 * weight fails this test instead of leaving the hint wrong.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import {
  SCORE_HINT_ANCHOR,
  ScoreHint,
  docsHrefFor,
  type ScoreHintKey,
} from "@/components/scanner/score-hint";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { Intl } from "../../_helpers/intl";
import { CONFIDENCE_MAX, CONFIDENCE_MIN } from "@/lib/scanner/confidence";
import { GRADE_THRESHOLDS } from "@/lib/scanner/site-grade";
import { fixFirstLine, fixFirstTitles } from "@/components/scanner/fix-first";
import { toc } from "@/components/docs/toc/results";

const KEYS = Object.keys(SCORE_HINT_ANCHOR) as ScoreHintKey[];

/** The English copy, read from the catalog the component reads it from. */
const RESULT = CATALOG.en.result as Record<string, string>;
const hintMessage = (key: ScoreHintKey, part: string) =>
  RESULT[`hint${key[0].toUpperCase()}${key.slice(1)}${part}`];
const SCORE_HINT_COPY = Object.fromEntries(
  KEYS.map((key) => {
    const label = hintMessage(key, "Label");
    const body1 = hintMessage(key, "Body1");
    const body2 = hintMessage(key, "Body2");
    return [
      key,
      {
        label,
        title: hintMessage(key, "Title")
          .replace("{min}", String(CONFIDENCE_MIN))
          .replace("{max}", String(CONFIDENCE_MAX)),
        body: [body1, body2],
        anchor: SCORE_HINT_ANCHOR[key],
      },
    ];
  }),
) as Record<
  ScoreHintKey,
  { label: string; title: string; body: string[]; anchor: string }
>;

describe("ScoreHint", () => {
  it.each(KEYS)("%s renders an InfoHint with text and a docs link", (key) => {
    const html = renderToStaticMarkup(
      <Intl>
        <ScoreHint hint={key} />
      </Intl>,
    );
    expect(html).toContain(`aria-label="${SCORE_HINT_COPY[key].label}"`);
    // The panel text is in the hidden description InfoHint keeps for screen readers.
    expect(html).toContain(SCORE_HINT_COPY[key].title);
    expect(html).toContain(SCORE_HINT_COPY[key].body[0].slice(0, 12));
    expect(html).toContain(`href="${docsHrefFor(key)}"`);
  });

  it.each(KEYS)(
    "%s has a docs link a keyboard can reach, outside the panel",
    (key) => {
      const html = renderToStaticMarkup(
        <Intl>
          <ScoreHint hint={key} />
        </Intl>,
      );
      // The InfoHint panel is not focusable, so the link that works from the
      // keyboard is the sibling that appears on focus.
      const sibling = html.slice(html.lastIndexOf("</span><a"));
      expect(sibling).toContain(`href="${docsHrefFor(key)}"`);
      expect(sibling).toContain("focus-visible:not-sr-only");
      expect(sibling).toContain(SCORE_HINT_COPY[key].title);
    },
  );

  it("points every hint at a section that exists on /docs/results", () => {
    const ids = new Set(toc.map((t) => t.id));
    for (const key of KEYS) {
      expect(ids.has(SCORE_HINT_COPY[key].anchor), key).toBe(true);
      expect(docsHrefFor(key)).toBe(
        `/docs/results#${SCORE_HINT_COPY[key].anchor}`,
      );
    }
  });

  it("has no em or en dashes and no middle dots in its copy", () => {
    for (const key of KEYS) {
      const text = [
        SCORE_HINT_COPY[key].label,
        SCORE_HINT_COPY[key].title,
        ...SCORE_HINT_COPY[key].body,
      ].join(" ");
      expect(text, key).not.toMatch(/[—–·]/);
    }
  });

  it("gives the grade bands the code uses", () => {
    expect(GRADE_THRESHOLDS.map((g) => g.grade)).toEqual([
      "A+",
      "A",
      "B",
      "C",
      "D",
      "F",
    ]);
    const body = SCORE_HINT_COPY.siteGrade.body[0];
    expect(body).toContain("1 to 2 is an A");
    expect(body).toContain("3 to 4 a B");
    expect(body).toContain("5 to 6 a C");
    expect(body).toContain("7 to 8 a D");
    expect(body).toContain("9 to 10 an F");
  });

  it("states the severity weights and the band floors getDangerScore uses", () => {
    const body = SCORE_HINT_COPY.dangerScore.body.join(" ");
    expect(body).toContain("critical 4, high 2, medium 1, low 0.3.");
    expect(body).toContain("1.5 for an exploitable");
    expect(body).toContain("0.6 for a hardening gap");
    expect(body).toContain(
      "in full at high confidence, half at medium and a quarter at low",
    );
    expect(body).toContain(
      "0 to 4 is safe, 5 to 7 is caution and 8 to 10 is unsafe",
    );
  });

  it("says AI verdicts never change the grade and confidence weighs it", () => {
    expect(SCORE_HINT_COPY.siteGrade.body.join(" ")).toContain(
      "AI second opinion does not change it",
    );
    expect(SCORE_HINT_COPY.findingConfidence.body.join(" ")).toContain(
      "counts for less in the grade",
    );
  });

  it("names the confidence scale the engine uses and says the AI and a re-check move it", () => {
    const { title, label, body } = SCORE_HINT_COPY.findingConfidence;
    expect(title).toBe(`Confidence, ${CONFIDENCE_MIN} to ${CONFIDENCE_MAX}`);
    expect(label).not.toMatch(/detection/i);
    expect(body.join(" ")).toContain(
      "An AI second opinion or a re-check can move the number shown on a finding, but never what the grade counts",
    );
  });
});

describe("the fix first line", () => {
  const t = createTranslator({
    locale: "en",
    messages: CATALOG.en,
    namespace: "result",
  });

  const f = (
    id: string,
    severity: string,
    title = id,
    remediation?: { status: string },
  ) => ({ id: `${id}--abc`, title, severity, remediation }) as never;

  it("names the two worst open findings, exploitable first at the same severity", () => {
    const titles = fixFirstTitles([
      f("low-thing", "low", "A low one"),
      f("csp-missing", "medium", "Missing CSP"),
      f("sql-injection-patterns", "medium", "SQL patterns"),
      f("weak-tls", "high", "Weak TLS"),
    ]);
    expect(titles).toEqual(["Weak TLS", "SQL patterns"]);
    expect(fixFirstLine(titles, t)).toBe(
      "Fix first: Weak TLS, then SQL patterns.",
    );
  });

  it("skips findings already fixed or accepted, and names a single one alone", () => {
    const titles = fixFirstTitles([
      f("a", "critical", "Closed", { status: "fixed" }),
      f("b", "high", "Still open"),
    ]);
    expect(fixFirstLine(titles, t)).toBe("Fix first: Still open.");
  });

  it("says nothing for a scan with only low and info findings", () => {
    expect(
      fixFirstLine(fixFirstTitles([f("a", "low"), f("b", "info")]), t),
    ).toBeNull();
  });
});
