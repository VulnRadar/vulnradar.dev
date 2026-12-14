// @vitest-environment jsdom
/**
 * The shared primitives carry their own labels (Close, Dismiss, Show fewer,
 * the pagination words), and they sit on every translated page, so a reader
 * in German must not meet English in them.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { setIntlLocale } from "../../_helpers/intl-hooks";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { ModalShell } from "@/components/ui/modal-shell";
import { PaginationControl } from "@/components/ui/pagination-control";
import {
  Toast,
  ToastClose,
  ToastProvider,
  ToastViewport,
} from "@/components/ui/toast";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

afterEach(() => setIntlLocale("en"));

describe("shared primitives in German", () => {
  it("closes a dialog, a sheet and a modal shell with a German label", () => {
    setIntlLocale("de");
    render(
      <>
        <Dialog open>
          <DialogContent>
            <DialogTitle>Titel</DialogTitle>
          </DialogContent>
        </Dialog>
        <Sheet open>
          <SheetContent>
            <SheetTitle>Titel</SheetTitle>
          </SheetContent>
        </Sheet>
        <ModalShell open onClose={() => {}} title="Titel">
          <p>Inhalt</p>
        </ModalShell>
      </>,
    );
    expect(screen.getAllByText("Schließen")).toHaveLength(2);
    expect(screen.getByLabelText("Schließen")).toBeTruthy();
    expect(screen.queryByText("Close")).toBeNull();
  });

  it("dismisses a toast with a German label", () => {
    setIntlLocale("de");
    render(
      <ToastProvider>
        <Toast open>
          <ToastClose />
        </Toast>
        <ToastViewport />
      </ToastProvider>,
    );
    expect(screen.getByLabelText("Hinweis ausblenden")).toBeTruthy();
  });

  it("labels the pagination in German", () => {
    setIntlLocale("de");
    render(
      <PaginationControl
        currentPage={2}
        totalPages={5}
        onPageChange={() => {}}
        pageSize={10}
        onPageSizeChange={() => {}}
        totalItems={50}
      />,
    );
    expect(
      screen.getByRole("navigation", { name: "Seitennavigation" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Nächste Seite" })).toBeTruthy();
    expect(screen.getAllByText("11 bis 20 von 50").length).toBeGreaterThan(0);
  });
});
