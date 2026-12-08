import type { ComponentProps } from "react";
import { createRef } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiKeysSection } from "@/components/profile/tabs/developer/api-keys-section";
import type { ApiKey } from "@/components/profile/types";

type Props = ComponentProps<typeof ApiKeysSection>;

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;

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

function render(overrides: Partial<Props> = {}): string {
  const props: Props = {
    apiKeys: [],
    maxActiveKeys: 3,
    newKeyName: "",
    onNewKeyNameChange: () => undefined,
    newKeyScopes: ["scan:read"],
    onToggleScope: () => undefined,
    generatingKey: false,
    onGenerateKey: () => undefined,
    newlyCreatedKey: null,
    showKey: false,
    onToggleShowKey: () => undefined,
    copiedKey: false,
    onCopyKey: () => undefined,
    onDismissNewKey: () => undefined,
    newKeyPanelRef: createRef<HTMLDivElement>(),
    keyActionPending: null,
    onRequestConfirm: () => undefined,
    formatDate: (d) => d ?? "",
    ...overrides,
  };
  return renderToStaticMarkup(<ApiKeysSection {...props} />);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("ApiKeysSection when the keys did not load (bug-ui-user-5)", () => {
  it("says so with a Retry instead of the empty state, and offers no create", () => {
    const html = render({ loadFailed: true, onRetryLoad: () => undefined });
    expect(html).toContain("Your API keys could not be loaded");
    expect(html).toContain("They have not been revoked.");
    expect(html).toContain(">Retry</button>");
    expect(html).not.toContain("Make your first key");
    expect(html).not.toContain("Create key");
  });

  it("does not hide keys it did load behind the error", () => {
    const html = render({ apiKeys: [key()] });
    expect(html).not.toContain("could not be loaded");
    expect(html).toContain("Create key");
  });
});

describe("ApiKeysSection key lifetime (ux-flows-11)", () => {
  it("shows how long a key with an expiry has left", () => {
    const html = render({
      apiKeys: [
        key({ expires_at: new Date(NOW + 12.5 * DAY_MS).toISOString() }),
      ],
    });
    expect(html).toContain(", expires in 12 days");
  });

  it("says nothing about expiry for a key that never expires", () => {
    expect(render({ apiKeys: [key({ expires_at: null })] })).not.toContain(
      "expires",
    );
  });

  it("offers the lifetimes only once the shell holds the choice", () => {
    expect(render()).not.toContain("new-key-lifetime");
    const html = render({
      newKeyLifetime: 90,
      onNewKeyLifetimeChange: () => undefined,
    });
    expect(html).toContain('id="new-key-lifetime"');
    for (const label of ["30 days", "90 days", "1 year", "Never"]) {
      expect(html).toContain(`>${label}</option>`);
    }
    expect(html).toContain("We email you a week before it stops working.");
  });
});

describe("ApiKeysSection new-key panel CI step (ux-flows-11)", () => {
  const html = render({ newlyCreatedKey: "vr_live_" + "a".repeat(64) });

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
    expect(html).not.toContain("/docs/cli#ci");
    expect(html).not.toContain("/docs/api#ci-cd");
  });

  it("never puts the key itself into a snippet", () => {
    expect(html).not.toContain("a".repeat(64));
  });
});
