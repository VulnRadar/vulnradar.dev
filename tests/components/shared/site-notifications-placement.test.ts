/**
 * Site notices in their two kinds. The toast kind sits bottom right on desktop
 * above the Ask AI launcher and above the tab bar on a phone, from the same
 * numbers the in-app toasts use (lib/ui/overlay-offsets.ts); the banner kind
 * keeps every field staff can set (text, two links, dismissible).
 */
import { describe, expect, it } from "vitest";

import fs from "node:fs";
import path from "node:path";
import {
  CHAT_LAUNCHER,
  TAB_BAR_HEIGHT,
  TOAST_GAP,
  toastViewportMetrics,
} from "@/lib/ui/overlay-offsets";

const SRC = fs.readFileSync(
  path.resolve(__dirname, "../../../components/shared/site-notifications.tsx"),
  "utf8",
);

describe("site notification toast placement", () => {
  it("is placed from overlay-offsets, not from literal pixel offsets", () => {
    expect(SRC).toContain('from "@/lib/ui/overlay-offsets"');
    expect(SRC).toContain("metrics.launcherClearance");
    expect(SRC).toContain("LAUNCHER_BOTTOM_VAR");
  });

  it("clears the tab bar on a phone and the launcher on desktop", () => {
    // The phone offset is the published tab bar height (zero where there is no
    // bar, as on public pages) plus the stack gap, and the gap is the shared
    // 12px written as 0.75rem.
    expect(TOAST_GAP).toBe(12);
    expect(SRC).toContain(
      "max-sm:bottom-[calc(var(--vr-tab-bar-h,0px)+0.75rem+env(safe-area-inset-bottom,0px)+var(--vr-cookie-h,0px))]",
    );
    expect(TAB_BAR_HEIGHT).toBe(64);
    expect(toastViewportMetrics.launcherClearance).toBeGreaterThanOrEqual(
      CHAT_LAUNCHER.size,
    );
    expect(SRC).toContain("sm:bottom-(--vr-toast-bottom-desktop)");
  });

  it("closes itself with a time-left bar and still has a close control", () => {
    expect(SRC).toContain("toast-countdown");
    expect(SRC).toContain('aria-label={t("dismissToast")}');
  });
});

describe("site notification fields", () => {
  it("keeps both action links, their labels, external flags and the safe href", () => {
    for (const field of [
      "action_url",
      "action_label",
      "action_external",
      "action_url_2",
      "action_label_2",
      "action_external_2",
    ]) {
      expect(SRC).toContain(`notification.${field}`);
    }
    expect(SRC).toContain("safeHref(url)");
    expect(SRC).toContain("is_dismissible");
    expect(SRC).toContain("dismiss_duration_hours");
  });
});
