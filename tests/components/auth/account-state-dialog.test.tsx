// @vitest-environment jsdom
/**
 * Account-state refusals at sign-in open a dialog instead of an alert above
 * the form: not verified, disabled, locked out, two-factor required. On a
 * phone the panel is a bottom sheet with full-width 44px actions and the
 * primary one on top; from sm up it is the centred dialog.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { IntlDe, authT, render } from "./_intl";
import {
  AccountStateDialog,
  accountStateCopy,
  type AccountState,
} from "@/components/auth/account-state-dialog";

const EMAIL = "alex@rivera.test";

function open(state: AccountState, props: Record<string, unknown> = {}) {
  const handlers = {
    onClose: vi.fn(),
    onUseDifferentAccount: vi.fn(),
    onResend: vi.fn(),
  };
  render(<AccountStateDialog state={state} {...handlers} {...props} />);
  return handlers;
}

describe("AccountStateDialog", () => {
  it("is closed with no state", () => {
    render(
      <AccountStateDialog
        state={null}
        onClose={() => {}}
        onUseDifferentAccount={() => {}}
      />,
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("explains an unverified address and offers the link again", () => {
    const { onResend } = open({ kind: "unverified", email: EMAIL });
    const dialog = screen.getByRole("alertdialog", {
      name: "Verify your email first",
    });
    expect(dialog.textContent).toContain(EMAIL);
    fireEvent.click(
      screen.getByRole("button", { name: "Send the link again" }),
    );
    expect(onResend).toHaveBeenCalledTimes(1);
    // The dialog stays up while the link is sent, so a failure has a place.
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });

  it("shows a failed resend inside the dialog", () => {
    open(
      { kind: "unverified", email: EMAIL },
      { resendError: "Wait a minute and try again." },
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "Wait a minute and try again.",
    );
  });

  it("holds the buttons while the link is sent", () => {
    open({ kind: "unverified", email: EMAIL }, { resending: true });
    expect(
      (screen.getByRole("button", { name: "Sending" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("names a disabled account and points at support", () => {
    open({ kind: "disabled", email: EMAIL });
    expect(
      screen.getByRole("alertdialog", { name: "This account is disabled" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Contact support" })
        .getAttribute("href"),
    ).toBe("/contact");
  });

  it("reads a disabled account without an address (provider sign-in)", () => {
    open({ kind: "disabled" });
    expect(screen.getByRole("alertdialog").textContent).not.toContain("@");
  });

  it("says how long is left when locked out", () => {
    open({ kind: "locked", email: EMAIL, retryAfterSeconds: 14 * 60 });
    const dialog = screen.getByRole("alertdialog", {
      name: "Too many attempts",
    });
    expect(dialog.textContent).toContain("try again in 14 minutes");
    expect(
      screen
        .getByRole("link", { name: "Reset my password" })
        .getAttribute("href"),
    ).toBe("/forgot-password");
  });

  it("does not invent a wait when the server gave none", () => {
    open({ kind: "locked", email: EMAIL });
    expect(screen.getByRole("alertdialog").textContent).toContain(
      "a few minutes",
    );
  });

  it("sends a user who must use two-factor to set it up", () => {
    open({ kind: "two-factor-required" });
    expect(
      screen.getByRole("alertdialog", {
        name: "Two-factor is required for this account",
      }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Set up two-factor" })
        .getAttribute("href"),
    ).toBe("/profile?tab=security");
  });

  it.each<AccountState>([
    { kind: "unverified", email: EMAIL },
    { kind: "disabled", email: EMAIL },
    { kind: "locked", email: EMAIL },
    { kind: "two-factor-required" },
  ])("$kind: the escape hatch is a button, never a link", (state) => {
    const { onUseDifferentAccount } = open(state);
    fireEvent.click(
      screen.getByRole("button", { name: "Use a different account" }),
    );
    expect(onUseDifferentAccount).toHaveBeenCalledTimes(1);
  });

  it.each<AccountState>([
    { kind: "unverified", email: EMAIL },
    { kind: "disabled", email: EMAIL },
    { kind: "locked", email: EMAIL },
    { kind: "two-factor-required" },
  ])(
    "$kind: primary action last in the DOM, stacked on top on a phone",
    (state) => {
      open(state);
      const footer = screen.getByRole("button", {
        name: "Use a different account",
      }).parentElement as HTMLElement;
      // flex-col-reverse turns "last in the DOM" into "first on screen" below sm.
      expect(footer.className).toContain("flex-col-reverse");
      const kids = [...footer.children];
      expect(kids[0].textContent).toBe("Use a different account");
      expect(kids[0].className).toContain("border-input");
      expect(kids.at(-1)?.className).toContain("bg-primary");
    },
  );

  it("is a bottom sheet with 44px full-width buttons on a phone", () => {
    open({ kind: "unverified", email: EMAIL });
    const panel = screen.getByRole("alertdialog");
    expect(panel.className).toContain("max-sm:fixed");
    expect(panel.className).toContain("max-sm:bottom-");
    expect(panel.className).toContain("max-sm:rounded-b-none");
    for (const name of ["Use a different account", "Send the link again"]) {
      const cls = screen.getByRole("button", { name }).className;
      expect(cls).toContain("h-11");
      expect(cls).toContain("w-full");
      expect(cls).toContain("sm:h-9");
    }
  });

  it("echoes the address exactly as typed", () => {
    const typed = "Alex+Test@Rivera.test";
    expect(
      render(
        <>
          {
            accountStateCopy(
              { kind: "unverified", email: typed },
              authT() as never,
            ).description
          }
        </>,
      ).container.textContent,
    ).toContain(typed);
  });

  it("reads from the catalog: German words, the same address", () => {
    render(
      <AccountStateDialog
        state={{ kind: "locked", email: EMAIL, retryAfterSeconds: 14 * 60 }}
        onClose={() => {}}
        onUseDifferentAccount={() => {}}
      />,
      { wrapper: IntlDe },
    );
    const dialog = screen.getByRole("alertdialog", {
      name: "Zu viele Versuche",
    });
    expect(dialog.textContent).toContain(EMAIL);
    expect(dialog.textContent).toContain("in 14 Minuten erneut versuchen");
    expect(
      screen.getByRole("link", { name: "Mein Passwort zurücksetzen" }),
    ).toBeTruthy();
  });
});
