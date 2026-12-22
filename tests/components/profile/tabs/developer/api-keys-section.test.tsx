// @vitest-environment jsdom
/**
 * The Developer section is API keys only (ledger 6k13, profile-api-keys*.html):
 * compact key cards that show the prefix and never the key, Create key in a
 * dialog, and a new key shown once in a dialog that wraps it rather than
 * growing to fit it (ledger 6k14).
 */
import "../../../../_helpers/dom";
import type { ComponentProps } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../../shared/_intl")).englishIntl(await importOriginal()),
);

import { renderToStaticMarkup } from "react-dom/server";
import {
  cleanup,
  fireEvent,
  render as mountPlain,
  screen,
  waitFor,
} from "@testing-library/react";
import { readFileSync } from "node:fs";
import { ApiKeysSection } from "@/components/profile/tabs/developer/api-keys-section";
import type { ApiKey } from "@/components/profile/types";
import { Intl } from "./_intl";

type Props = ComponentProps<typeof ApiKeysSection>;

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;
const RAW = "vr_live_" + "a".repeat(64);

function key(overrides: Record<string, unknown> = {}): ApiKey {
  return {
    id: 1,
    key_prefix: "vr_live_aaaaaaaa",
    name: "CI",
    daily_limit: 100,
    created_at: "2026-11-01T00:00:00Z",
    last_used_at: null,
    revoked_at: null,
    usage_today: 3,
    scopes: ["scan:read"],
    ...overrides,
  } as unknown as ApiKey;
}

function props(overrides: Partial<Props> = {}): Props {
  return {
    apiKeys: [],
    maxActiveKeys: 3,
    newKeyName: "",
    onNewKeyNameChange: () => undefined,
    newKeyScopes: ["scan:read"],
    onToggleScope: () => undefined,
    generatingKey: false,
    onGenerateKey: async () => null,
    newlyCreatedKey: null,
    showKey: true,
    onToggleShowKey: () => undefined,
    copiedKey: false,
    onCopyKey: () => undefined,
    onDismissNewKey: () => undefined,
    keyActionPending: null,
    onRequestConfirm: () => undefined,
    formatDate: (d) => d ?? "",
    ...overrides,
  };
}

function render(overrides: Partial<Props> = {}): string {
  return renderToStaticMarkup(
    <Intl>
      <ApiKeysSection {...props(overrides)} />
    </Intl>,
  );
}

function mount(ui: React.ReactElement) {
  return mountPlain(<Intl>{ui}</Intl>);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  // The scope checkboxes measure themselves; jsdom has nothing to measure.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ApiKeysSection when the keys did not load (bug-ui-user-5)", () => {
  it("says so with a Retry instead of the empty state, and offers no create", () => {
    const html = render({ loadFailed: true, onRetryLoad: () => undefined });
    expect(html).toContain("Your API keys could not be loaded");
    expect(html).toContain("They have not been revoked.");
    expect(html).toContain(">Retry</button>");
    expect(html).not.toContain("No API keys yet");
    expect(html).not.toContain("Create key");
  });

  it("does not hide keys it did load behind the error", () => {
    const html = render({ apiKeys: [key()] });
    expect(html).not.toContain("could not be loaded");
    expect(html).toContain("Create key");
  });
});

describe("the key card", () => {
  it("shows the prefix, masked, and never the key", () => {
    const html = render({ apiKeys: [key()] });
    expect(html).toContain("vr_live_aaaaaaaa...");
    expect(html).not.toContain(RAW);
    expect(html).toContain("3 of 100");
    expect(html).toContain("Requests today");
  });

  it("shows how long a key with an expiry has left", () => {
    const html = render({
      apiKeys: [
        key({ expires_at: new Date(NOW + 12.5 * DAY_MS).toISOString() }),
      ],
    });
    expect(html).toContain(", expires in 12 days");
    expect(html).toContain("We email you a week before it stops working.");
  });

  it("says a key without an expiry never expires", () => {
    expect(render({ apiKeys: [key({ expires_at: null })] })).toContain(
      ", never expires",
    );
  });

  it("warns on a key about to expire and on one that has", () => {
    const soon = render({
      apiKeys: [key({ expires_at: new Date(NOW + 3 * DAY_MS).toISOString() })],
    });
    expect(soon).toContain("Rotate it, then update your CI secret.");
    const gone = render({
      apiKeys: [key({ expires_at: new Date(NOW - DAY_MS).toISOString() })],
    });
    expect(gone).toContain("Calls with it are refused.");
  });

  it("warns once a key is near its daily budget", () => {
    expect(render({ apiKeys: [key({ usage_today: 95 })] })).toContain(
      "95 of 100 requests today.",
    );
    expect(render({ apiKeys: [key({ usage_today: 10 })] })).not.toContain(
      "requests today.",
    );
  });

  it("asks before Rotate and Revoke, naming the key", () => {
    const onRequestConfirm = vi.fn();
    mount(
      <ApiKeysSection {...props({ apiKeys: [key()], onRequestConfirm })} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Rotate the key named CI" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Revoke the key named CI" }),
    );
    expect(onRequestConfirm.mock.calls).toEqual([
      [{ kind: "rotate-key", id: 1, label: "CI" }],
      [{ kind: "revoke-key", id: 1, label: "CI" }],
    ]);
  });
});

describe("Create key", () => {
  it("opens a dialog with the name, the lifetime and the scopes", () => {
    mount(
      <ApiKeysSection
        {...props({
          apiKeys: [key()],
          newKeyLifetime: 90,
          onNewKeyLifetimeChange: () => undefined,
        })}
      />,
    );
    expect(screen.queryByLabelText("Name for the new API key")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    expect(screen.getByLabelText("Name for the new API key")).toBeTruthy();
    expect(screen.getByLabelText("Expires after")).toBeTruthy();
    for (const label of ["30 days", "90 days", "1 year", "Never"]) {
      expect(screen.getByRole("option", { name: label })).toBeTruthy();
    }
    expect(screen.getByText("What this key can do")).toBeTruthy();
  });

  it("keeps the dialog open with the reason when the create is refused", async () => {
    const onGenerateKey = vi.fn(async () => "Failed to generate key.");
    mount(<ApiKeysSection {...props({ apiKeys: [key()], onGenerateKey })} />);
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      Array.from(dialog.querySelectorAll("button")).find(
        (b) => b.textContent === "Create key",
      )!,
    );
    expect(await screen.findByText("Failed to generate key.")).toBeTruthy();
    expect(onGenerateKey).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Name for the new API key")).toBeTruthy();
  });

  it("closes once the key is made", async () => {
    mount(<ApiKeysSection {...props({ apiKeys: [key()] })} />);
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      Array.from(dialog.querySelectorAll("button")).find(
        (b) => b.textContent === "Create key",
      )!,
    );
    await waitFor(() =>
      expect(screen.queryByLabelText("Name for the new API key")).toBeNull(),
    );
  });

  it("holds Create while no scope is picked", () => {
    mount(
      <ApiKeysSection {...props({ apiKeys: [key()], newKeyScopes: [] })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    expect(
      screen.getByText("Pick at least one thing the key can do."),
    ).toBeTruthy();
  });
});

describe("the new key, shown once (ledger 6k14)", () => {
  it("is in a dialog, wrapped inside a full-width box, with a full-width Copy", () => {
    mount(<ApiKeysSection {...props({ newlyCreatedKey: RAW })} />);
    const dialog = screen.getByRole("dialog", { name: "Copy this key now" });
    const box = Array.from(dialog.querySelectorAll("code")).find(
      (c) => c.textContent === RAW,
    )!;
    expect(box.className).toContain("wrap-anywhere");
    expect(box.className).toContain("w-full");
    const copy = screen.getByRole("button", { name: "Copy key" });
    expect(copy.className).toContain("w-full");
    expect(copy.hasAttribute("data-primary-action")).toBe(true);
    expect(
      screen.getByText(/Closing this hides the key for good/),
    ).toBeTruthy();
  });

  it("closes through I copied it", () => {
    const onDismissNewKey = vi.fn();
    mount(
      <ApiKeysSection {...props({ newlyCreatedKey: RAW, onDismissNewKey })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "I copied it" }));
    expect(onDismissNewKey).toHaveBeenCalledTimes(1);
  });

  it("does not close on a click outside it, which would lose the key", async () => {
    const onDismissNewKey = vi.fn();
    mount(
      <ApiKeysSection {...props({ newlyCreatedKey: RAW, onDismissNewKey })} />,
    );
    screen.getByRole("dialog", { name: "Copy this key now" });
    // Radix arms its outside-click listener on the next tick after opening.
    await new Promise((r) => setTimeout(r, 10));
    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    fireEvent.click(document.body);
    expect(onDismissNewKey).not.toHaveBeenCalled();
  });
});

describe("Use it in CI", () => {
  const html = render({ apiKeys: [key()] });

  it("opens on the GitHub Action snippet reading the named secret", () => {
    expect(html).toContain("Use it in CI");
    expect(html).toContain("/.github/actions/scan-gate@v");
    expect(html).toContain("secrets.VULNRADAR_TOKEN");
    expect(html).toMatch(/>VULNRADAR_TOKEN<\/code>/);
  });

  it("offers GitLab and curl beside it", () => {
    expect(html).toContain(">GitLab</button>");
    expect(html).toContain(">curl</button>");
  });

  it("links to the CI docs", () => {
    expect(html).toContain('href="/docs/ci"');
    expect(html).toContain('href="/docs/ci#sarif"');
  });

  it("never puts a key into a snippet", () => {
    expect(html).not.toContain("a".repeat(64));
  });

  it("says domain verification lives on Attack Surface now", () => {
    expect(html).toContain('href="/attack-surface"');
    expect(html).toContain("Domain verification moved to");
  });

  it("names both API versions, v4 for new code", () => {
    expect(html).toContain("API v3 and v4.");
    expect(html).toContain("/api/v4");
  });
});

describe("the source", () => {
  it("renders no domain section here any more", () => {
    const src = readFileSync(
      "components/profile/tabs/profile-developer-tab.tsx",
      "utf8",
    );
    expect(src).not.toContain("DomainsSection");
    expect(src).not.toContain("WebhooksSection");
    expect(src).not.toContain("SchedulesSection");
  });
});
