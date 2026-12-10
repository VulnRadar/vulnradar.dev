/**
 * A dialog's footer stacks its actions full width on a phone, primary on top,
 * 44px tall; from sm up it is the right-aligned row. Done once in DialogFooter
 * and AlertDialogFooter so EditDialog, useConfirm and every dialog inherit it.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DialogFooter, modalFooterPhone } from "@/components/ui/dialog";
import { AlertDialogFooter } from "@/components/ui/alert-dialog";

function footerClass(markup: string): string {
  const raw = /class="([^"]*)"/.exec(markup)?.[1] ?? "";
  return raw.replaceAll("&amp;", "&").replaceAll("&gt;", ">");
}

describe("modal footers on phones", () => {
  it("DialogFooter puts the primary first, full width and 44px tall", () => {
    const cls = footerClass(renderToStaticMarkup(<DialogFooter />));
    expect(cls).toContain("flex-col-reverse");
    expect(cls).toContain("sm:flex-row");
    expect(cls).toContain("max-sm:[&>button]:w-full");
    expect(cls).toContain("max-sm:[&>button]:min-h-11");
  });

  it("AlertDialogFooter gets the same phone classes", () => {
    // AlertDialogFooter reads a context the Radix root provides; its default
    // (compact) tier renders without one.
    const cls = footerClass(renderToStaticMarkup(<AlertDialogFooter />));
    expect(cls).toContain("flex-col-reverse");
    expect(cls).toContain(modalFooterPhone);
  });

  it("leaves the desktop row alone", () => {
    expect(modalFooterPhone).not.toMatch(/(^|\s)(w-full|min-h-11)/);
    expect(
      modalFooterPhone.split(" ").every((c) => c.startsWith("max-sm:")),
    ).toBe(true);
  });
});
