/**
 * The terms modal: the "what changed" note is an InlineAlert in the warning
 * tone (it was a hand-rolled box with its own border and fill opacities), the
 * title is the panel-tier H2 rather than a font-bold heading, and the eyebrow
 * has no middle dot.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: vi.fn(),
}));

import { TosModal } from "@/components/modals/tos-modal";

const render = (props: Partial<Parameters<typeof TosModal>[0]> = {}) =>
  renderToStaticMarkup(<TosModal onAccept={() => {}} {...props} />);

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
});
