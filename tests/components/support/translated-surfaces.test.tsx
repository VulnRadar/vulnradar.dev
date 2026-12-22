// @vitest-environment jsdom
/**
 * The contact page and the support surfaces read their words from the
 * `support` catalog: rendered in German, the German sentence is on screen and
 * the English one is not.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { IntlDe } from "./_intl";

const auth = vi.hoisted(() => ({ me: null as { userId: number } | null }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/contact",
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: auth.me, isLoading: false }),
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

const { default: ContactPage } = await import("@/app/contact/page");
const { default: ContactError } = await import("@/app/contact/error");
const { SupportTickets } = await import("@/components/support/support-tickets");
const { ShareTicketFields } =
  await import("@/components/support/share-ticket-dialog");
const { TranslatableMessage } =
  await import("@/components/support/translatable-message");

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const ticket = {
  id: 7,
  subject: "Scan stuck",
  category: "scanning",
  status: "awaiting_user",
  created_at: "2026-01-01T00:00:00.000Z",
  last_message_at: new Date().toISOString(),
  message_count: 3,
  shared: false,
  shared_owner_name: null,
};

beforeEach(() => {
  auth.me = { userId: 1 };
  window.history.pushState(null, "", "/contact");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 401 })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the contact page in German", () => {
  it("reads the title, the intro, the picker and the notes from the catalog", () => {
    render(
      <IntlDe>
        <ContactPage />
      </IntlDe>,
    );
    expect(screen.getByRole("heading", { name: "Kontakt" })).toBeTruthy();
    expect(screen.getByText("Worum geht es?")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Fehlerbericht/ })).toBeTruthy();
    expect(screen.getByText("Sicherheitsmeldungen")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Die Dokumentation" }),
    ).toBeTruthy();
    expect(screen.queryByText("What is this about?")).toBeNull();
    expect(screen.queryByText("Security reports")).toBeNull();
  });

  it("translates the form, its limits and the category note", () => {
    render(
      <IntlDe>
        <ContactPage />
      </IntlDe>,
    );
    fireEvent.click(screen.getByRole("radio", { name: /Sicherheitsproblem/ }));
    expect(screen.getByLabelText("Betreff")).toBeTruthy();
    expect(screen.getByLabelText("Nachricht")).toBeTruthy();
    expect(screen.getByText("0 von 5.000 Zeichen")).toBeTruthy();
    expect(
      screen.getAllByText(/innerhalb von 48 Stunden/).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: "Nachricht senden" }),
    ).toBeTruthy();
    expect(screen.queryByText("Send message")).toBeNull();
  });

  it("translates the signed-out ticket prompt and the route error", () => {
    auth.me = null;
    render(
      <IntlDe>
        <ContactPage />
      </IntlDe>,
    );
    fireEvent.click(screen.getByRole("radio", { name: /Support-Ticket/ }));
    expect(screen.getByRole("link", { name: "Melde dich an" })).toBeTruthy();
    cleanup();

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <IntlDe>
        <ContactError error={new Error("boom")} reset={() => {}} />
      </IntlDe>,
    );
    expect(screen.getByText("Diese Seite ließ sich nicht laden")).toBeTruthy();
  });
});

describe("the support page in German", () => {
  it("reads the header, tabs, row, rail and limits from the catalog", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ tickets: [ticket] })),
    );
    render(
      <IntlDe>
        <SupportTickets />
      </IntlDe>,
    );
    expect(await screen.findByText("Scan stuck")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Support" })).toBeTruthy();
    expect(
      screen.getByRole("tab", { name: /Gelöst und geschlossen/ }),
    ).toBeTruthy();
    expect(screen.getByText("Wartet auf deine Antwort")).toBeTruthy();
    expect(screen.getByText("3 Nachrichten")).toBeTruthy();
    expect(screen.getByText("Weitere Wege zu uns")).toBeTruthy();
    expect(screen.getByText("1 von 20")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Neues Ticket" })).toBeTruthy();
    expect(screen.queryByText("Other ways to reach us")).toBeNull();
    expect(screen.queryByText("Awaiting your reply")).toBeNull();
  });

  it("translates an empty tab and a failed load", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ tickets: [] })),
    );
    render(
      <IntlDe>
        <SupportTickets />
      </IntlDe>,
    );
    expect(await screen.findByText("Keine offenen Tickets")).toBeTruthy();
    cleanup();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    render(
      <IntlDe>
        <SupportTickets />
      </IntlDe>,
    );
    expect(
      await screen.findByText("Deine Tickets ließen sich nicht laden"),
    ).toBeTruthy();
  });

  it("translates a thread: status line, buttons, composer and the close prompt", async () => {
    window.history.pushState(null, "", "/support?ticket=7");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).endsWith("/support-tickets")
          ? json({ tickets: [ticket] })
          : json({
              ticket: {
                id: 7,
                subject: "Scan stuck",
                category: "scanning",
                status: "awaiting_user",
                createdAt: "2026-01-01T00:00:00.000Z",
              },
              messages: [
                {
                  id: 1,
                  isStaff: true,
                  body: "Looking into it",
                  createdAt: "2026-01-02T10:00:00.000Z",
                  authorName: null,
                  mine: false,
                },
              ],
              viewerIsStaff: false,
              viewerIsOwner: true,
            }),
      ),
    );
    render(
      <IntlDe>
        <SupportTickets />
      </IntlDe>,
    );
    expect(await screen.findByText("Scan stuck")).toBeTruthy();
    expect(screen.getByText("Ticket Nr. 7")).toBeTruthy();
    expect(screen.getByText(/^Support, \d+\. Jan\. 2026/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Antwort senden" })).toBeTruthy();
    expect(screen.getByLabelText("Antwort")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Als gelöst markieren" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ticket schließen" }));
    expect(await screen.findByText("Dieses Ticket schließen?")).toBeTruthy();
  });
});

describe("the share list and a translatable message in German", () => {
  it("names its buttons and sections in German", () => {
    render(
      <IntlDe>
        <ShareTicketFields
          lists={{
            shares: [{ userId: 1, email: "a@example.com", name: null }],
            eligible: [{ userId: 2, email: "b@example.com", name: null }],
          }}
          added={new Set()}
          removed={new Set()}
          onToggleAdd={() => {}}
          onToggleRemove={() => {}}
        />
      </IntlDe>,
    );
    expect(screen.getByText("Können dieses Ticket sehen")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "a@example.com entfernen" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "b@example.com hinzufügen" }),
    ).toBeTruthy();
  });

  it("offers the translate control in German, with the language it was written in", () => {
    render(
      <IntlDe>
        <TranslatableMessage
          ticketId={1}
          messageId={1}
          body="Hola"
          bodyLocale="es"
        />
      </IntlDe>,
    );
    expect(
      screen.getByRole("button", { name: /Aus .* übersetzen/ }),
    ).toBeTruthy();
  });
});
