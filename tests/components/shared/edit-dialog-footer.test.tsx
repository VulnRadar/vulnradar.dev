// @vitest-environment jsdom
/**
 * The mocked footer: Cancel on the left, Save as the primary action at the
 * dialog button size. The API underneath is untouched, so a dirty close still
 * asks first and KEEP_OPEN is still exported.
 */
import { describe, expect, it, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("./_intl")).englishIntl(await importOriginal()),
);

import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { EditDialog, KEEP_OPEN } from "@/components/shared/edit-dialog";

function open(props: { dirty?: boolean; onOpenChange?: (o: boolean) => void }) {
  return render(
    <EditDialog
      open
      onOpenChange={props.onOpenChange ?? (() => {})}
      title="Rename team"
      dirty={props.dirty}
      onSave={() => {}}
    >
      <label htmlFor="n">Name</label>
      <input id="n" defaultValue="Kettle Labs" />
    </EditDialog>,
  );
}

describe("EditDialog footer", () => {
  it("marks Save as the primary action and sizes both buttons as a dialog footer", () => {
    open({});
    const save = screen.getByRole("button", { name: "Save changes" });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(save.hasAttribute("data-primary-action")).toBe(true);
    expect(save.className).toContain("sm:h-9");
    expect(cancel.className).toContain("sm:h-9");
    expect(save.getAttribute("type")).toBe("submit");
  });

  it("still asks before discarding something that was typed", () => {
    const onOpenChange = vi.fn();
    open({ dirty: true, onOpenChange });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).not.toHaveBeenCalled();
    screen.getByRole("alertdialog", { name: "Discard your changes?" });
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes without a question when nothing changed", () => {
    const onOpenChange = vi.fn();
    open({ onOpenChange });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps KEEP_OPEN for a save that hands over to another step", () => {
    expect(typeof KEEP_OPEN).toBe("symbol");
  });
});
