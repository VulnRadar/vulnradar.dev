// @vitest-environment jsdom
/**
 * A refused second step says why. The route answers 401 when the pending
 * sign-in itself has run out and 400 when the code is wrong, and the form
 * used to print the server's sentence for both. It picks its own words now,
 * so a stale session must not read as a bad code: the person would keep
 * retyping a correct code against a session that is gone.
 */
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { render } from "./_intl";
import { submitForm } from "../../_helpers/dom";
import { getMessages } from "@/lib/i18n/messages";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: vi.fn(),
}));

import { Login2FAForm } from "@/components/auth/login-2fa-form";

const en = (await getMessages("en")).auth as Record<string, string>;

async function failWith(status: number): Promise<void> {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: false,
      status,
      json: async () => ({ error: "The server's own English" }),
    })),
  );
  const { container } = render(
    <Login2FAForm redirectTo="/dashboard" userId={7} method="app" />,
  );
  submitForm(container.querySelector("form") as HTMLFormElement);
}

describe("Login2FAForm refusal", () => {
  it("says the sign-in session expired on a 401", async () => {
    await failWith(401);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toBe(en.errSession);
  });

  it("says the code was not accepted on a 400, never the server's text", async () => {
    await failWith(400);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    const text = screen.getByRole("alert").textContent ?? "";
    expect(text).toContain("That code was not accepted");
    expect(text).not.toContain("server's own English");
  });
});
