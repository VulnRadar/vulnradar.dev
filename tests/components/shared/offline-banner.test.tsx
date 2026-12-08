/**
 * The offline banner is an InlineAlert in the warning tone, announced
 * politely. It was a hand-rolled box with its own border and fill opacities,
 * one of about twenty-five that rendered the product's feedback in five
 * shades.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

let online = false;
vi.mock("@/lib/hooks/use-online", () => ({ useOnline: () => online }));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) =>
    key === "title" ? "You are offline." : "Changes will not save.",
}));

import { OfflineBanner } from "@/components/shared/offline-banner";

describe("OfflineBanner", () => {
  it("renders nothing while online", () => {
    online = true;
    expect(renderToStaticMarkup(<OfflineBanner />)).toBe("");
  });

  it("is a polite warning alert while offline", () => {
    online = false;
    const html = renderToStaticMarkup(<OfflineBanner />);
    expect(html).toContain('role="status"');
    expect(html).not.toContain('role="alert"');
    expect(html).toContain("border-[hsl(var(--warning))]/30");
    expect(html).toContain("You are offline.");
    expect(html).toContain("Changes will not save.");
  });

  it("keeps its position above the cookie notice", () => {
    online = false;
    expect(renderToStaticMarkup(<OfflineBanner />)).toContain(
      "bottom-[calc(1rem+var(--vr-cookie-h,0px))]",
    );
  });
});
