/**
 * "Allow one more trial": the dialog sends the trimmed reason, closes on a
 * grant, and on a refusal hands EditDialog the server's sentence while the
 * reason that was typed stays in the field.
 *
 * No DOM here, so the dialog is called as a function (see _hook-harness.ts)
 * and its handlers are driven directly.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("next-intl", async (original) =>
  (await import("../../../_helpers/intl-hooks")).intlHooks(await original()),
);

vi.mock("react", async (importOriginal) => {
  const { mockReact } = await import("./_hook-harness");
  return mockReact(await importOriginal<typeof import("react")>());
});

const { harness, find, ofType } = await import("./_hook-harness");
const { ExtraTrialDialog, requestExtraTrial } =
  await import("@/components/admin/users/billing-card");
const { EditDialog } = await import("@/components/shared/edit-dialog");
const { API } = await import("@/lib/config/client-constants");

type Props = Parameters<typeof ExtraTrialDialog>[0];

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const answer = (status: number, body: unknown) =>
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );

function setup() {
  const props: Props = { userId: 3, onClose: vi.fn(), onGranted: vi.fn() };
  const dialog = harness(ExtraTrialDialog);
  const edit = () => find(dialog.render(props), ofType(EditDialog));
  // The field is a child component of the dialog; its setter is the dialog's.
  const field = () =>
    find(edit().props.children, (el) => "setReason" in el.props);
  return { props, edit, field };
}

describe("ExtraTrialDialog", () => {
  it("holds Save until a reason is typed, and says what the grant does", () => {
    const { edit, field } = setup();
    expect(edit().props.canSave).toBe(false);
    expect(edit().props.description).toBe(
      "They can start one more free trial of any plan. This can be granted once per person.",
    );
    (field().props.setReason as (v: string) => void)("   ");
    expect(edit().props.canSave).toBe(false);
    (field().props.setReason as (v: string) => void)("Card was declined");
    expect(edit().props.canSave).toBe(true);
    expect(edit().props.dirty).toBe(true);
  });

  it("sends the trimmed reason and reports the grant", async () => {
    answer(200, { success: true });
    const { props, edit, field } = setup();
    (field().props.setReason as (v: string) => void)("  Card was declined ");
    const outcome = await (edit().props.onSave as () => Promise<unknown>)();
    expect(outcome).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      API.ADMIN_TRIAL_EXTRA,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ userId: 3, reason: "Card was declined" }),
      }),
    );
    expect(props.onGranted).toHaveBeenCalledWith("Card was declined");
  });

  it("keeps the reason and shows the refusal when the save fails", async () => {
    answer(409, {
      error:
        "This person was already allowed one more trial. It can be granted once.",
    });
    const { props, edit, field } = setup();
    (field().props.setReason as (v: string) => void)("Card was declined");
    const outcome = await (edit().props.onSave as () => Promise<unknown>)();
    expect(outcome).toBe(
      "This person was already allowed one more trial. It can be granted once.",
    );
    expect(props.onGranted).not.toHaveBeenCalled();
    expect(field().props.reason).toBe("Card was declined");
  });
});

describe("requestExtraTrial", () => {
  it("falls back to a sentence when the error body is unreadable", async () => {
    fetchMock.mockResolvedValue(new Response("<html>", { status: 502 }));
    expect(await requestExtraTrial(3, "why")).toBe(
      "The extra trial could not be allowed.",
    );
  });
});
