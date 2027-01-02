// @vitest-environment jsdom
/**
 * The confidence line on a finding and the reasons behind it.
 *
 * Label thresholds come from lib/scanner/confidence.ts, so the scores below
 * are built from CONFIDENCE_THRESHOLDS and not typed as 80 or 60. The reasons
 * are text a site's own response can reach, so one containing markup must show
 * as characters.
 */
import type { ComponentProps, ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import {
  ConfidenceChip,
  ConfidenceLine,
  ConfidenceReasons,
} from "@/components/scanner/confidence-reasons";
import type { Locale } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import { CONFIDENCE_THRESHOLDS } from "@/lib/scanner/confidence";
import type { ConfidenceFactor, Vulnerability } from "@/lib/scanner/types";

const HIGH = CONFIDENCE_THRESHOLDS.high + 10;
const MEDIUM = CONFIDENCE_THRESHOLDS.medium + 5;
const LOW = CONFIDENCE_THRESHOLDS.medium - 20;

const MESSAGES = {
  en: await getMessages("en"),
  fr: await getMessages("fr"),
};

function mount(ui: ReactElement, locale: Locale = "en") {
  return render(
    <NextIntlClientProvider
      {...({
        locale,
        messages: MESSAGES[locale as "en" | "fr"],
        timeZone: "UTC",
      } as unknown as ComponentProps<typeof NextIntlClientProvider>)}
    >
      {ui}
    </NextIntlClientProvider>,
  );
}

type Finding = Pick<Vulnerability, "confidence" | "confidenceFactors">;

const evidence = (
  effect: number,
  reason = "Seen directly in the response headers.",
): ConfidenceFactor => ({
  source: "evidence",
  effect,
  reason,
});

describe("ConfidenceLine", () => {
  it.each([
    [HIGH, "High confidence"],
    [MEDIUM, "Medium confidence"],
    [LOW, "Low confidence"],
  ])("says the label and the score for %i", (score, label) => {
    const { container } = mount(
      <ConfidenceLine
        finding={{
          confidence: score,
          confidenceFactors: [evidence(score)],
        }}
      />,
    );
    expect(container.textContent).toContain(`${label}, ${score}`);
    expect(container.textContent).not.toContain("% detection confidence");
  });

  it("puts the label on the engine's side of each threshold", () => {
    const at = (n: number) =>
      mount(<ConfidenceLine finding={{ confidence: n }} />).container
        .textContent;
    expect(at(CONFIDENCE_THRESHOLDS.high)).toContain("High confidence");
    expect(at(CONFIDENCE_THRESHOLDS.high - 1)).toContain("Medium confidence");
    expect(at(CONFIDENCE_THRESHOLDS.medium)).toContain("Medium confidence");
    expect(at(CONFIDENCE_THRESHOLDS.medium - 1)).toContain("Low confidence");
  });

  it("opens from an (i) at least 24px square", () => {
    const { getByRole } = mount(
      <ConfidenceLine finding={{ confidence: HIGH }} />,
    );
    const button = getByRole("button", { name: "Why this confidence?" });
    expect(button.className).toContain("h-6");
    expect(button.className).toContain("w-6");
  });

  it("follows the reader's language", () => {
    const { container } = mount(
      <ConfidenceLine finding={{ confidence: LOW }} />,
      "fr",
    );
    expect(container.textContent).toContain(`Confiance faible, ${LOW}`);
    expect(container.textContent).not.toContain("Low confidence");
  });
});

describe("ConfidenceReasons", () => {
  it("lists each reason with what it added or took off", () => {
    const finding: Finding = {
      confidence: HIGH - 24 + 3,
      confidenceFactors: [
        evidence(HIGH),
        {
          source: "history",
          effect: -24,
          reason:
            "People marked 40% of this check's findings as false positives across 31 sites.",
        },
        { source: "recheck", effect: 3, reason: "A re-check found it again." },
      ],
    };
    const { container } = mount(<ConfidenceReasons finding={finding} />);
    const text = container.textContent ?? "";
    expect(text).toContain("Seen directly in the response headers.");
    expect(text).toContain("across 31 sites.-24");
    expect(text).toContain("found it again.+3");
    // The evidence factor is the base, so it prints no number of its own.
    expect(text).not.toContain(`headers.${HIGH}`);
  });

  it("adds the reader's own false-positive mark as a reason, at render time", () => {
    const { container } = mount(
      <ConfidenceReasons
        finding={{
          confidence: HIGH,
          confidenceFactors: [evidence(HIGH)],
          suppressed: true,
        }}
      />,
    );
    const text = container.textContent ?? "";
    expect(text).toContain("You marked this a false positive");
    // It has no effect on the number, so it prints none.
    expect(text).not.toMatch(/false positive[^]*?[+-]\d/);
  });

  it("shows no mark for a finding the reader has not marked, or when one is stored already", () => {
    const plain = mount(
      <ConfidenceReasons
        finding={{ confidence: HIGH, confidenceFactors: [evidence(HIGH)] }}
      />,
    );
    expect(plain.container.textContent).not.toContain("You marked this");
    const stored = mount(
      <ConfidenceReasons
        finding={{
          confidence: HIGH,
          confidenceFactors: [
            evidence(HIGH),
            { source: "you", effect: 0, reason: "You marked it." },
          ],
          suppressed: true,
        }}
      />,
    );
    expect(stored.container.textContent?.match(/You marked/g)?.length).toBe(1);
  });

  it("prints a reason that holds markup as characters", () => {
    const { container } = mount(
      <ConfidenceReasons
        finding={{
          confidence: HIGH,
          confidenceFactors: [
            evidence(
              HIGH,
              "Matched <b>bold</b> and <img src=x onerror=alert(1)>",
            ),
          ],
        }}
      />,
    );
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<b>bold</b>");
  });

  it("says how much the finding counts, from the evidence only", () => {
    const grade = (confidence: number, factors: ConfidenceFactor[]) =>
      mount(
        <ConfidenceReasons
          finding={{ confidence, confidenceFactors: factors }}
        />,
      ).container.textContent;
    expect(grade(HIGH, [evidence(HIGH)])).toContain(
      "Counts fully toward the risk score, and can break a grade rule.",
    );
    expect(grade(MEDIUM, [evidence(MEDIUM)])).toContain(
      "Counts half toward the risk score and never breaks a grade rule.",
    );
    expect(grade(LOW, [evidence(LOW)])).toContain(
      "Counts a quarter and never decides the verdict or the grade.",
    );
    // An AI verdict lowers what is shown and never what the grade counts.
    expect(
      grade(MEDIUM, [
        evidence(HIGH),
        { source: "ai", effect: MEDIUM - HIGH, reason: "The AI doubts it." },
      ]),
    ).toContain(
      "Counts fully toward the risk score, and can break a grade rule.",
    );
  });

  it("shows the score alone for a scan from before 4.0", () => {
    const { container } = mount(
      <>
        <ConfidenceLine finding={{ confidence: HIGH }} />
        <ConfidenceReasons finding={{ confidence: HIGH }} />
      </>,
    );
    expect(container.textContent).toContain(`High confidence, ${HIGH}`);
    expect(container.textContent).toContain(
      "No breakdown for scans before 4.0.",
    );
  });

  it("links to the docs section that explains grading", () => {
    const { container } = mount(
      <ConfidenceReasons
        finding={{ confidence: HIGH, confidenceFactors: [evidence(HIGH)] }}
      />,
    );
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toMatch(/\/docs\/results#confidence$/);
  });
});

describe("ConfidenceChip", () => {
  it("names the two labels a list row can show", () => {
    expect(mount(<ConfidenceChip label="medium" />).container.textContent).toBe(
      "Medium confidence",
    );
    expect(mount(<ConfidenceChip label="low" />).container.textContent).toBe(
      "Low confidence",
    );
  });
});
