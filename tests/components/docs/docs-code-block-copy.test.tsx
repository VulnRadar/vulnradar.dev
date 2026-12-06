/**
 * The docs copy button announces itself (ux-a11y-4). A copy swaps an icon and
 * a word, which a screen reader does not read because focus never moved, so a
 * polite status region beside the button says what was copied. The button's
 * own name stays "Copy ...": a name that flips to "Copied ..." is announced
 * again as a new control.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CopyButton } from "@/components/docs/docs-code-block";

describe("CopyButton", () => {
  const html = renderToStaticMarkup(
    <CopyButton text="npm run build" label="build snippet" />,
  );

  it("keeps a static accessible name", () => {
    expect(html).toContain('aria-label="Copy build snippet"');
    expect(html).not.toContain("Copied build snippet");
  });

  it("renders its announcement region beside the button, not inside it", () => {
    expect(html).toMatch(
      /<\/button><span role="status"[^>]*aria-live="polite"/,
    );
  });
});
