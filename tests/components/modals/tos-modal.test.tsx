/**
 * The terms modal: the "what changed" note is an InlineAlert in the warning
 * tone (it was a hand-rolled box with its own border and fill opacities), the
 * title is the panel-tier H2 rather than a font-bold heading, and the eyebrow
 * has no middle dot.
 */
import { describe, expect, it, vi } from "vitest";
import { markupIn } from "../auth/_intl";

vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: vi.fn(),
}));

import { TosModal } from "@/components/modals/tos-modal";

const render = (props: Partial<Parameters<typeof TosModal>[0]> = {}) =>
  markupIn("en", <TosModal onAccept={() => {}} {...props} />);

describe("TosModal", () => {
  it("shows the change summary as a warning InlineAlert", () => {
    const html = render({
      isUpdate: true,
      termsChangeSummary: "We now keep scan history for one year.",
    });
    expect(html).toContain("What changed");
    expect(html).toContain("We now keep scan history for one year.");
    expect(html).toContain("border-[hsl(var(--warning))]/30");
    // A standing notice on a dialog that just opened is not an interruption.
    expect(html).not.toMatch(/role="alert"/);
  });

  it("hides the note when there is no summary", () => {
    expect(render({ isUpdate: true })).not.toContain("What changed");
  });

  it("titles itself with the panel-tier H2", () => {
    const html = render();
    expect(html).toMatch(
      /<h2[^>]*class="text-base font-semibold tracking-tight text-foreground mt-2"/,
    );
    expect(html).not.toContain("font-bold");
  });

  it("writes the eyebrow without a middle dot", () => {
    const html = render({ isUpdate: true });
    expect(html).toContain("terms updated");
    expect(html).not.toMatch(/[\u00b7\u2014\u2013]/);
  });

  it("reads in German from the catalog, links and bold phrase included", () => {
    const html = markupIn(
      "de",
      <TosModal
        onAccept={() => {}}
        isUpdate
        termsUpdatedAt="2026-03-10T12:00:00Z"
      />,
    );
    for (const german of [
      "Bedingungen aktualisiert",
      "Wir haben die Bedingungen aktualisiert",
      "Aktualisiert am 10. März 2026",
      "0 von 5 bestätigt",
      "Nur autorisierte Nutzung",
      "gehören oder für die ich eine ausdrückliche schriftliche Erlaubnis",
      "Wenn du fortfährst, stimmst du den",
    ]) {
      expect(html).toContain(german);
    }
    // The links keep their targets whatever order the sentence puts them in.
    for (const href of [
      "/legal/terms",
      "/legal/privacy",
      "/legal/acceptable-use",
      "/legal/disclaimer",
    ]) {
      expect(html).toContain(`href="${href}"`);
    }
    for (const english of [
      "terms updated",
      "Authorized Use Only",
      "By continuing",
      "of 5 confirmed",
    ]) {
      expect(html).not.toContain(english);
    }
  });

  it("names the app in the sentences that mention it, in every language", () => {
    expect(markupIn("en", <TosModal onAccept={() => {}} />)).toContain(
      "I am using VulnRadar solely for",
    );
    expect(markupIn("de", <TosModal onAccept={() => {}} />)).toContain(
      "Ich nutze VulnRadar ausschließlich",
    );
  });
});
