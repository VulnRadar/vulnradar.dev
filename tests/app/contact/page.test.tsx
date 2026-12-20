// @vitest-environment jsdom
/**
 * /contact: two columns (the question on the left, the form that answers it on
 * the right), every category it has always had, the Support Ticket category
 * opening the new-ticket dialog, and the old /contact?ticket= links sending a
 * signed-in visitor on to the thread on /support.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { CATEGORIES } from "@/components/contact/contact-types";
import { SECURITY_ACK_HOURS } from "@/lib/security/response-times";

const replace = vi.fn();
const push = vi.fn();
let signedIn = true;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push, refresh: vi.fn() }),
  usePathname: () => "/contact",
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    me: signedIn ? { userId: 1, email: "alex@rivera.test" } : null,
    isLoading: false,
  }),
}));
vi.mock("@/components/shared/public-page-shell", () => ({
  PublicPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/components/shared/turnstile-widget", () => ({
  TurnstileWidget: () => null,
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ contactMessageMaxLength: 5000 }),
}));

const { Intl } = await import("../../_helpers/intl");
const { default: ContactPage } = await import("@/app/contact/page");

beforeEach(() => {
  signedIn = true;
  replace.mockClear();
  push.mockClear();
  window.history.pushState(null, "", "/contact");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 401 })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the two-column contact page", () => {
  it("puts the category list and the form side by side from md up", () => {
    const { container } = render(
      <Intl>
        <ContactPage />
      </Intl>,
    );
    const grid = container.querySelector(
      ".md\\:grid-cols-\\[340px_minmax\\(0\\,1fr\\)\\]",
    );
    expect(grid).not.toBeNull();
    expect(grid?.className).toContain("grid-cols-1");
    expect(grid?.className).not.toMatch(/style=/);
  });

  it("offers every category it had before, as radios and in the phone select", () => {
    render(
      <Intl>
        <ContactPage />
      </Intl>,
    );
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual(
      CATEGORIES.map((c) => `${c.label}${c.desc}`),
    );
    for (const label of [
      "Apply for Staff",
      "Bug Report",
      "Security Issue",
      "Billing Issue",
      "Feature Request",
      "General Help",
      "Enterprise",
      "Feedback",
      "Support Ticket",
    ]) {
      expect(screen.getByRole("option", { name: label })).toBeTruthy();
    }
  });

  it("keeps the docs and changelog prose and the support address", () => {
    render(
      <Intl>
        <ContactPage />
      </Intl>,
    );
    expect(screen.getByRole("link", { name: "The docs" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "the changelog" })).toBeTruthy();
    expect(
      screen.getAllByRole("link", { name: /support/i }).length,
    ).toBeGreaterThan(0);
  });

  it("opens the form for the chosen category on the right", () => {
    render(
      <Intl>
        <ContactPage />
      </Intl>,
    );
    // Opens on Bug Report, so the right column is a form, not an empty box.
    expect(
      screen
        .getByRole("radio", { name: /Bug Report/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.getByLabelText("Message")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Apply for Staff/ }));
    expect(screen.getByLabelText("Role")).toBeTruthy();
    expect(screen.getByLabelText("Discord Username")).toBeTruthy();
    expect(screen.getByLabelText("Availability")).toBeTruthy();
    expect(
      screen.getByText(/Staff roles are voluntary and unpaid/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Security Issue/ }));
    expect(screen.getByLabelText("Subject")).toBeTruthy();
    expect(screen.getByText(/Security reports jump the queue/)).toBeTruthy();
  });

  it("ends with the three notes, the acknowledgement time from code", () => {
    render(
      <Intl>
        <ContactPage />
      </Intl>,
    );
    expect(screen.getByText("Security reports")).toBeTruthy();
    expect(
      screen.getByText(new RegExp(`inside ${SECURITY_ACK_HOURS} hours`)),
    ).toBeTruthy();
    expect(screen.getByText("Already a user?")).toBeTruthy();
    expect(screen.getByText("Elsewhere")).toBeTruthy();
  });

  it("opens the new-ticket dialog from Support Ticket when signed in", async () => {
    render(
      <Intl>
        <ContactPage />
      </Intl>,
    );
    fireEvent.click(screen.getByRole("radio", { name: /Support Ticket/ }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Your tickets", hidden: true }),
    ).toBeTruthy();
  });

  it("asks a signed-out visitor to sign in instead", () => {
    signedIn = false;
    render(
      <Intl>
        <ContactPage />
      </Intl>,
    );
    fireEvent.click(screen.getByRole("radio", { name: /Support Ticket/ }));
    expect(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href"),
    ).toBe("/login");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("old ticket links", () => {
  it("sends a signed-in visitor with ?ticket= to the thread, replacing the entry", async () => {
    window.history.pushState(null, "", "/contact?ticket=482");
    render(
      <Intl>
        <ContactPage />
      </Intl>,
    );
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/support?ticket=482"),
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("leaves a signed-out visitor on the contact page, at the sign-in prompt", async () => {
    signedIn = false;
    window.history.pushState(null, "", "/contact?ticket=482");
    render(
      <Intl>
        <ContactPage />
      </Intl>,
    );
    expect(await screen.findByRole("link", { name: "Sign in" })).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it("does nothing for a plain /contact", () => {
    render(
      <Intl>
        <ContactPage />
      </Intl>,
    );
    expect(replace).not.toHaveBeenCalled();
  });
});
