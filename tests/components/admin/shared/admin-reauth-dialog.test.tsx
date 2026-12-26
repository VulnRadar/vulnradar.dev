/**
 * A refusal that says the mailed step-up has run out.
 *
 * An account with no password confirms a gated admin action with a code mailed
 * to it, and the server remembers that for ten minutes (lib/auth/reauth.ts).
 * When the ten minutes ran out, or the code never landed, it answers 403 with
 * `stepUp: true`. The dialogs used to keep EmailStepUp on "Confirmed" over that
 * refusal, so the only thing to click was a Confirm that failed the same way
 * until the dialog was closed and opened again. They now go back to asking for
 * a code, and hold Confirm until a new one is in.
 *
 * No DOM here: the dialogs are called as functions (see the users harness).
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("react", async (importOriginal) => {
  const { mockReact } = await import("../users/_hook-harness");
  return mockReact(await importOriginal<typeof import("react")>());
});

vi.mock("next-intl", async (original) =>
  (await import("../../../_helpers/intl-hooks")).intlHooks(await original()),
);

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { hasPassword: false }, isLoading: false }),
  clearAuthCache: () => {},
}));

vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ emailConfigured: true, loaded: true }),
}));

const { harness, find, findAll, textOf, ofType } =
  await import("../users/_hook-harness");
const { AdminReauthDialog } =
  await import("@/components/admin/shared/admin-reauth-dialog");
const { StaffSecondFactorDialog } =
  await import("@/components/admin/shared/staff-second-factor-dialog");
const { EmailStepUp } = await import("@/components/shared/email-step-up");
const { InlineAlert } = await import("@/components/shared/inline-alert");
const { Button } = await import("@/components/ui/button");

type ReauthProps = Parameters<typeof AdminReauthDialog>[0];
type SecondFactorProps = Parameters<typeof StaffSecondFactorDialog>[0];
type El = { type: unknown; props: Record<string, unknown> };

const STEP_UP_MESSAGE = "Confirm it is you with the code we email you.";

const confirmButton = (label: string) => (el: { type: unknown }) =>
  el.type === Button && textOf(el as never).includes(label);

function reauthDialog(onConfirm: ReauthProps["onConfirm"]) {
  const props: ReauthProps = {
    open: true,
    onOpenChange: vi.fn(),
    title: "Send staff invite",
    description: "This emails a link.",
    confirmLabel: "Send invite",
    hasPassword: false,
    onConfirm,
  };
  // AdminReauthDialog hands an account with no password to an inner dialog,
  // which holds the state; render that one.
  const outer = harness(AdminReauthDialog).render(props) as El;
  const inner = harness(outer.type as (p: unknown) => unknown);
  return { props, render: () => inner.render(outer.props) };
}

describe("AdminReauthDialog for an account with no password", () => {
  it("asks for a new code when the server says the step-up ran out", async () => {
    const d = reauthDialog(async () => ({
      ok: false,
      error: STEP_UP_MESSAGE,
      stepUp: true,
    }));
    let tree = d.render();
    const before = find(tree, ofType(EmailStepUp)) as unknown as {
      key: unknown;
      props: { onReady: () => void };
    };
    before.props.onReady();
    tree = d.render();
    expect(find(tree, confirmButton("Send invite")).props.disabled).toBe(false);

    await (
      find(tree, confirmButton("Send invite")).props
        .onClick as () => Promise<void>
    )();
    tree = d.render();

    // Not "Confirmed" over the refusal: EmailStepUp is mounted again, at
    // "Email me a code", and Confirm waits on it.
    const after = find(tree, ofType(EmailStepUp)) as unknown as {
      key: unknown;
    };
    expect(after.key).not.toBe(before.key);
    expect(find(tree, confirmButton("Send invite")).props.disabled).toBe(true);
    expect(
      findAll(tree, ofType(InlineAlert)).map((el) => textOf(el.props.children)),
    ).toContain(STEP_UP_MESSAGE);
  });

  it("keeps the confirmed step-up on any other refusal", async () => {
    const d = reauthDialog(async () => ({ ok: false, error: "No." }));
    let tree = d.render();
    const before = find(tree, ofType(EmailStepUp)) as unknown as {
      key: unknown;
      props: { onReady: () => void };
    };
    before.props.onReady();
    tree = d.render();
    await (
      find(tree, confirmButton("Send invite")).props
        .onClick as () => Promise<void>
    )();
    tree = d.render();
    const after = find(tree, ofType(EmailStepUp)) as unknown as {
      key: unknown;
    };
    expect(after.key).toBe(before.key);
    expect(find(tree, confirmButton("Send invite")).props.disabled).toBe(false);
  });
});

describe("StaffSecondFactorDialog for an account with no password", () => {
  function dialog(onConfirm: SecondFactorProps["onConfirm"]) {
    const props: SecondFactorProps = {
      open: true,
      onOpenChange: vi.fn(),
      title: "Apply update",
      description: "Installs the release.",
      confirmLabel: "Apply update",
      hasPassword: false,
      onConfirm,
    };
    const h = harness(StaffSecondFactorDialog);
    return { render: () => h.render(props) };
  }

  it("asks for a new first-factor code when the server says the step-up ran out", async () => {
    const d = dialog(async () => ({
      ok: false,
      error: STEP_UP_MESSAGE,
      stepUp: true,
    }));
    let tree = d.render();
    const stepUps = () =>
      findAll(tree, ofType(EmailStepUp)).filter(
        (el) => el.props.mode !== "second-factor",
      ) as unknown as { key: unknown; props: { onReady: () => void } }[];
    const before = stepUps()[0];
    before.props.onReady();
    tree = d.render();
    const totp = find(tree, (el) =>
      String(el.props.id ?? "").endsWith("-totp"),
    );
    (totp.props.onChange as (e: unknown) => void)({
      target: { value: "123456" },
    });
    tree = d.render();
    expect(find(tree, confirmButton("Apply update")).props.disabled).toBe(
      false,
    );

    await (
      find(tree, confirmButton("Apply update")).props
        .onClick as () => Promise<void>
    )();
    tree = d.render();

    expect(stepUps()[0].key).not.toBe(before.key);
    expect(find(tree, confirmButton("Apply update")).props.disabled).toBe(true);
  });
});
