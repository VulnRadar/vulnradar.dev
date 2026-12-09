import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  autoStartTour,
  hintMayShow,
  termsGateOpen,
  tourMayShow,
  tourWanted,
} from "@/components/shared/tour/tour-gating";

/**
 * When the product tour may start. The terms gate was always one of the
 * things it waits for; the backup-code reminder is the other. Both are modals
 * mounted in the root layout that inert the page, and the tour draws above
 * them (z-90 and z-100 against z-50), so a tour that started anyway pointed at
 * controls a dialog had made unreachable.
 */

const OLD = "2026-01-01T00:00:00.000Z";
const NEW = "2026-06-01T00:00:00.000Z";

function account(
  over: Partial<Parameters<typeof tourWanted>[0] & object> = {},
) {
  return {
    userId: 7,
    tosAcceptedAt: NEW,
    termsUpdatedAt: OLD,
    backupCodesInvalid: false,
    onboardingCompleted: false,
    ...over,
  };
}

describe("termsGateOpen", () => {
  it("is open for an account that has never accepted", () => {
    expect(termsGateOpen({ tosAcceptedAt: null, termsUpdatedAt: OLD })).toBe(
      true,
    );
  });

  it("is open when the terms changed after the account accepted", () => {
    expect(termsGateOpen({ tosAcceptedAt: OLD, termsUpdatedAt: NEW })).toBe(
      true,
    );
  });

  it("is shut once the account accepted the current terms", () => {
    expect(termsGateOpen({ tosAcceptedAt: NEW, termsUpdatedAt: OLD })).toBe(
      false,
    );
  });

  it("is shut when the deployment has no terms date to compare", () => {
    expect(termsGateOpen({ tosAcceptedAt: OLD, termsUpdatedAt: null })).toBe(
      false,
    );
  });
});

describe("tourWanted", () => {
  it("is wanted for a signed-in account that has not seen the tour", () => {
    expect(tourWanted(account(), false)).toBe(true);
  });

  it("is wanted for an account that has, when this tab has one half finished", () => {
    expect(tourWanted(account({ onboardingCompleted: true }), true)).toBe(true);
  });

  it("is not wanted when the tour is done and nothing is half finished", () => {
    expect(tourWanted(account({ onboardingCompleted: true }), false)).toBe(
      false,
    );
  });

  it("is not wanted when signed out, even with a stale half-finished tour", () => {
    expect(tourWanted(null, true)).toBe(false);
    expect(tourWanted(undefined, true)).toBe(false);
    expect(tourWanted(account({ userId: 0 }), true)).toBe(false);
  });

  it("waits while the terms gate is up", () => {
    expect(tourWanted(account({ tosAcceptedAt: null }), false)).toBe(false);
    expect(
      tourWanted(account({ tosAcceptedAt: OLD, termsUpdatedAt: NEW }), true),
    ).toBe(false);
  });

  it("waits while the backup codes need rotating, and not for that alone", () => {
    expect(tourWanted(account({ backupCodesInvalid: true }), false)).toBe(
      false,
    );
    // A restarted tour (onboarding_completed reset, or a session left in this
    // tab) is held back by it too.
    expect(
      tourWanted(
        account({ backupCodesInvalid: true, onboardingCompleted: true }),
        true,
      ),
    ).toBe(false);
    // Rotating the codes flips the flag and lets it through.
    expect(tourWanted(account({ backupCodesInvalid: false }), false)).toBe(
      true,
    );
  });
});

function signedIn(over: Record<string, unknown> = {}) {
  return {
    ...account(),
    uiState: { tours: {}, tourHints: {}, checklistDismissed: false },
    ...over,
  };
}

describe("autoStartTour", () => {
  it("starts the dashboard tour on the dashboard when onboarding is not completed", () => {
    expect(autoStartTour(signedIn(), "/dashboard", "", false)?.id).toBe(
      "dashboard",
    );
  });

  it("starts nothing once onboarding is completed", () => {
    expect(
      autoStartTour(
        signedIn({ onboardingCompleted: true }),
        "/dashboard",
        "",
        false,
      ),
    ).toBeNull();
  });

  it("waits for the dashboard rather than starting on another page", () => {
    for (const path of ["/history", "/profile", "/compare", "/teams"]) {
      expect(autoStartTour(signedIn(), path, "", false)).toBeNull();
    }
  });

  it("starts no tour but the dashboard's, whatever the page", () => {
    const paths: [string, string][] = [
      ["/history", ""],
      ["/compare", ""],
      ["/profile", "?tab=developer&dtab=webhooks"],
      ["/teams", ""],
      ["/admin", ""],
    ];
    for (const [path, search] of paths) {
      expect(autoStartTour(signedIn(), path, search, true)).toBeNull();
    }
  });

  it("does not restart a dashboard tour the account already finished", () => {
    const done = signedIn({
      uiState: {
        tours: { dashboard: "done" },
        tourHints: {},
        checklistDismissed: false,
      },
    });
    expect(autoStartTour(done, "/dashboard", "", false)).toBeNull();
  });

  it("waits behind the terms gate and the backup-code reminder", () => {
    expect(
      autoStartTour(signedIn({ tosAcceptedAt: null }), "/dashboard", "", false),
    ).toBeNull();
    expect(
      autoStartTour(
        signedIn({ backupCodesInvalid: true }),
        "/dashboard",
        "",
        false,
      ),
    ).toBeNull();
    expect(autoStartTour(null, "/dashboard", "", false)).toBeNull();
  });
});

describe("tourMayShow", () => {
  it("is the same gate the tour waits on", () => {
    expect(tourMayShow(account())).toBe(true);
    expect(tourMayShow(account({ tosAcceptedAt: null }))).toBe(false);
    expect(tourMayShow(account({ backupCodesInvalid: true }))).toBe(false);
    expect(tourMayShow(null)).toBe(false);
  });
});

describe("hintMayShow", () => {
  it("is owed on a page with a tour the account has not answered", () => {
    expect(
      hintMayShow(signedIn({ onboardingCompleted: true }), "/history", false),
    ).toBe(true);
  });

  it("is not owed once answered, or once the tour is done", () => {
    const answered = signedIn({
      onboardingCompleted: true,
      uiState: {
        tours: {},
        tourHints: { history: true, "scan-result": true },
        checklistDismissed: false,
      },
    });
    expect(hintMayShow(answered, "/history", false)).toBe(false);
    const done = signedIn({
      onboardingCompleted: true,
      uiState: {
        tours: { compare: "done" },
        tourHints: {},
        checklistDismissed: false,
      },
    });
    expect(hintMayShow(done, "/compare", false)).toBe(false);
  });

  it("is not owed on the dashboard while its tour is about to start itself", () => {
    const first = signedIn({
      uiState: {
        tours: {},
        tourHints: { "scan-result": true },
        checklistDismissed: false,
      },
    });
    expect(hintMayShow(first, "/dashboard", false)).toBe(false);
  });

  it("is not owed on a page with no tour, or for a tour the account cannot see", () => {
    expect(hintMayShow(signedIn(), "/pricing", false)).toBe(false);
    expect(
      hintMayShow(signedIn({ onboardingCompleted: true }), "/admin", false),
    ).toBe(false);
    expect(
      hintMayShow(signedIn({ onboardingCompleted: true }), "/admin", true),
    ).toBe(true);
  });

  it("is not owed behind a blocking modal", () => {
    expect(
      hintMayShow(
        signedIn({ onboardingCompleted: true, backupCodesInvalid: true }),
        "/history",
        false,
      ),
    ).toBe(false);
  });

  it("matches the profile's developer tours by path, since the query is not read", () => {
    expect(
      hintMayShow(signedIn({ onboardingCompleted: true }), "/profile", false),
    ).toBe(true);
  });
});

describe("TourMount asks tourWanted", () => {
  it("decides from the shared gate and loads through the lazy hook", () => {
    const src = fs.readFileSync(
      path.resolve(
        __dirname,
        "../../../../components/shared/tour/tour-mount.tsx",
      ),
      "utf8",
    );
    expect(src).toContain("tourWanted(me, resumable)");
    expect(src).toContain("hintMayShow(me, pathname");
    expect(src).toContain("<LazyMount");
    // It used to carry its own copy of the terms comparison.
    expect(src).not.toContain("function termsGateOpen");
  });
});
