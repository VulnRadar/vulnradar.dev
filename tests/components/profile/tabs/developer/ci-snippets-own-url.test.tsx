// @vitest-environment jsdom
/**
 * The scan action and the GitLab template talk to the hosted service unless
 * told otherwise. On any other instance the copied snippet has to name that
 * instance, or the key is sent to a server that never issued it.
 */
import "../../../../_helpers/dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../../shared/_intl")).englishIntl(await importOriginal()),
);
vi.mock("@/lib/config/client-constants", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  APP_URL: "https://scanner.example.org",
}));

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ApiKeysSection } from "@/components/profile/tabs/developer/api-keys-section";
import type { ApiKey } from "@/components/profile/types";
import { Intl } from "./_intl";

// The CI card is offered once there is a key to use in it.
const KEY = {
  id: 1,
  key_prefix: "vr_live_aaaaaaaa",
  name: "CI",
  daily_limit: 100,
  created_at: "2026-11-01T00:00:00Z",
  last_used_at: null,
  revoked_at: null,
  usage_today: 3,
  scopes: ["scan:read"],
} as unknown as ApiKey;

beforeEach(() => {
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
  vi.unstubAllGlobals();
});

it("points the GitHub and GitLab snippets at this instance", () => {
  const { container } = render(
    <Intl>
      <ApiKeysSection
        apiKeys={[KEY]}
        maxActiveKeys={3}
        newKeyName=""
        onNewKeyNameChange={() => undefined}
        newKeyScopes={["scan:read"]}
        onToggleScope={() => undefined}
        generatingKey={false}
        onGenerateKey={async () => null}
        newlyCreatedKey={null}
        showKey
        onToggleShowKey={() => undefined}
        copiedKey={false}
        onCopyKey={() => undefined}
        onDismissNewKey={() => undefined}
        keyActionPending={null}
        onRequestConfirm={() => undefined}
        formatDate={(d) => d ?? ""}
      />
    </Intl>,
  );
  expect(container.textContent).toContain(
    "api-base-url: https://scanner.example.org/api/v",
  );

  fireEvent.mouseDown(screen.getByText("GitLab"), { button: 0 });
  expect(container.textContent).toContain(
    'VR_API_BASE: "https://scanner.example.org/api/v',
  );
});
