// @vitest-environment jsdom
/**
 * Shared components, rendered in German: the words come from the catalog.
 *
 * One block per surface. Each asserts a German string taken from the catalog
 * (so a renamed key fails here) and that the English one is gone, which is
 * what a component that still wrote its own literal would fail.
 */
import "../../_helpers/dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { markupIn, In, word } from "./_intl";

const pathname = vi.hoisted(() => ({ value: "/dashboard" }));
const auth = vi.hoisted(() => ({
  value: { me: null as unknown, isStaff: false },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.value,
  useRouter: () => ({ push: () => {}, back: () => {} }),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => auth.value,
  clearAuthCache: () => {},
  refreshAuthCache: () => {},
}));
vi.mock("@/components/shared/themed-logo", () => ({
  ThemedLogo: ({ alt }: { alt: string }) => <svg aria-label={alt} />,
}));
vi.mock("@/components/shared/auth-cache-client", () => ({
  hasCachedSignIn: () => false,
}));
vi.mock("@/lib/ui/stale-chunk", () => ({
  reloadOnceForStaleChunk: () => false,
}));
vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/components/shared/public-page-shell", () => ({
  PublicPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({
    featureTeams: true,
    featureApiKeys: true,
    featureWebhooks: true,
    featureScheduledScans: true,
    featureDomainVerification: true,
  }),
}));
vi.mock("@/lib/config/client-constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/client-constants")>()),
  BILLING_ENABLED: true,
  TURNSTILE_ENABLED: true,
}));

const de = (key: string) => word("common", key, "de");
const en = (key: string) => word("common", key, "en");
const deErrors = (key: string) => word("errors", key, "de");
const enErrors = (key: string) => word("errors", key, "en");

afterEach(cleanup);

describe("dialogs and alerts", () => {
  it("ConfirmDialog names Close and Cancel in German", async () => {
    const { ConfirmDialog } =
      await import("@/components/shared/confirm-dialog");
    render(
      <In locale="de">
        <ConfirmDialog
          open
          title="Titel"
          description="Beschreibung"
          confirmLabel="Löschen"
          onConfirm={() => {}}
          onCancel={() => {}}
        />
      </In>,
    );
    expect(screen.getByRole("button", { name: de("close") })).toBeTruthy();
    expect(screen.getByRole("button", { name: de("cancel") })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("ConfirmDialog keeps the caller's own cancel label", async () => {
    const { ConfirmDialog } =
      await import("@/components/shared/confirm-dialog");
    render(
      <In locale="de">
        <ConfirmDialog
          open
          title="Titel"
          description="Beschreibung"
          confirmLabel="Löschen"
          cancelLabel="Behalten"
          onConfirm={() => {}}
          onCancel={() => {}}
        />
      </In>,
    );
    expect(screen.getByRole("button", { name: "Behalten" })).toBeTruthy();
  });

  it("InlineAlert's dismiss button is named in German", async () => {
    const { InlineAlert } = await import("@/components/shared/inline-alert");
    const html = markupIn(
      <InlineAlert onDismiss={() => {}}>Text</InlineAlert>,
      "de",
    );
    expect(html).toContain(`aria-label="${de("dismiss")}"`);
    expect(html).not.toContain('aria-label="Dismiss"');
  });

  it("EditDialog says Cancel and Save changes in German", async () => {
    const { EditDialog } = await import("@/components/shared/edit-dialog");
    render(
      <In locale="de">
        <EditDialog
          open
          onOpenChange={() => {}}
          title="Umbenennen"
          onSave={() => {}}
        >
          <input aria-label="Name" />
        </EditDialog>
      </In>,
    );
    expect(screen.getByRole("button", { name: de("cancel") })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: de("saveChanges") }),
    ).toBeTruthy();
    expect(screen.queryByText("Save changes")).toBeNull();
  });

  it("SaveConfirmationModal is German from the heading to the footer", async () => {
    const { SaveConfirmationModal } =
      await import("@/components/shared/save-confirmation-modal");
    render(
      <In locale="de">
        <SaveConfirmationModal
          isOpen
          onClose={() => {}}
          onConfirm={async () => {}}
          title="Plan ändern"
          changes={[
            { field: "plan", label: "Plan", oldValue: "free", newValue: "" },
            { field: "ok", label: "Aktiv", oldValue: true, newValue: false },
          ]}
        />
      </In>,
    );
    expect(screen.getByText(de("saveConfirmChanges"))).toBeTruthy();
    expect(screen.getByText(de("saveConfirmEmpty"))).toBeTruthy();
    expect(screen.getByText(de("saveConfirmYes"))).toBeTruthy();
    expect(screen.getByText(de("saveConfirmNo"))).toBeTruthy();
    expect(
      screen.getByRole("button", { name: de("saveChanges") }),
    ).toBeTruthy();
    expect(screen.queryByText("Changes to Apply")).toBeNull();
  });

  it("FloatingSaveBar counts changes with the German plural", async () => {
    const { FloatingSaveBar } =
      await import("@/components/shared/floating-save-bar");
    const html = markupIn(
      <FloatingSaveBar count={2} onDiscard={() => {}} onSave={() => {}} />,
      "de",
    );
    expect(html).toContain("2 ungespeicherte Änderungen");
    expect(html).toContain(`>${de("discard")}<`);
    expect(html).toContain(`>${de("saveChanges")}<`);
    expect(html).not.toContain("unsaved");
  });
});

describe("small pieces", () => {
  it("StillLoading, the sign-in link and the finding count", async () => {
    const { StillLoading } = await import("@/components/shared/still-loading");
    const { SignInLink } = await import("@/components/shared/sign-in-link");
    const { ResponseReadout } =
      await import("@/components/shared/response-readout");
    render(
      <In locale="de">
        <StillLoading afterMs={0} />
      </In>,
    );
    expect(await screen.findByText(de("stillLoading"))).toBeTruthy();
    expect(markupIn(<SignInLink href="/login" />, "de")).toContain(
      `>${de("signIn")}<`,
    );
    const readout = markupIn(
      <ResponseReadout
        host="example.com"
        leadCheckId="headers"
        rows={[
          { header: "HSTS", state: "fail", detail: "fehlt", severity: "high" },
        ]}
      />,
      "de",
    );
    expect(readout).toContain("1 Fund");
    expect(readout).not.toContain("finding");
  });

  it("Callout labels each variant in German", async () => {
    const { Callout } = await import("@/components/shared/callout");
    expect(markupIn(<Callout variant="warning">x</Callout>, "de")).toContain(
      `>${de("calloutWarning")}<`,
    );
    expect(markupIn(<Callout>x</Callout>, "de")).toContain(
      `>${de("calloutNote")}<`,
    );
    expect(
      markupIn(<Callout title="Eigener Titel">x</Callout>, "de"),
    ).toContain("Eigener Titel");
  });

  it("the copy announcements and the copyable heading", async () => {
    const { CopiedAnnouncement } =
      await import("@/components/shared/copy-feedback");
    const { CopyableHeading } =
      await import("@/components/shared/copyable-heading");
    expect(markupIn(<CopiedAnnouncement copied noun="Link" />, "de")).toContain(
      "Link kopiert",
    );
    const heading = markupIn(
      <CopyableHeading value="example.com" noun="URL" />,
      "de",
    );
    expect(heading).toContain("URL kopieren");
    expect(heading).not.toContain("copy URL");
  });

  it("the actions menu and the overflow sheet fall back to German names", async () => {
    const { PageActionsMenu } =
      await import("@/components/shared/page-actions-menu");
    const { Trash2 } = await import("lucide-react");
    const html = markupIn(
      <PageActionsMenu
        items={[
          { key: "x", label: "Löschen", icon: Trash2, onSelect: () => {} },
        ]}
      />,
      "de",
    );
    expect(html).toContain(`aria-label="${de("actions")}"`);
  });

  it("the team picker's trigger and its dialog", async () => {
    const { TeamAssignSelect, TeamAssignDialog } =
      await import("@/components/shared/team-assign-select");
    const trigger = markupIn(
      <TeamAssignSelect
        teams={[{ id: 3, name: "Platform" } as never]}
        value={null}
        label="Team für Alerts"
        onChange={() => null}
      />,
      "de",
    );
    expect(trigger).toContain(de("teamNotShared"));
    render(
      <In locale="de">
        <TeamAssignDialog
          teams={[{ id: 3, name: "Platform" } as never]}
          value={null}
          label="Team"
          onChange={() => null}
          onClose={() => {}}
        />
      </In>,
    );
    expect(screen.getByText(de("teamShareTitle"))).toBeTruthy();
    expect(screen.getByText(de("teamUnassigned"))).toBeTruthy();
  });

  it("the backup-codes notice", async () => {
    auth.value = {
      me: { userId: 1, backupCodesInvalid: true },
      isStaff: false,
    };
    const { BackupCodesModal } =
      await import("@/components/shared/backup-codes-modal");
    render(
      <In locale="de">
        <BackupCodesModal />
      </In>,
    );
    expect(screen.getByText(de("backupTitle"))).toBeTruthy();
    expect(screen.getByText(de("backupLater"))).toBeTruthy();
    expect(screen.queryByText("Remind me later")).toBeNull();
  });
});

describe("site notifications", () => {
  const notice = {
    id: 1,
    cookie_id: "n1",
    title: "Wartung",
    message: "Heute Nacht.",
    type: "banner" as const,
    variant: "info" as const,
    is_dismissible: true,
    dismiss_duration_hours: 1,
    action_url: "/changelog",
    action_label: null,
    action_external: false,
    action_url_2: null,
    action_label_2: null,
    action_external_2: false,
  };

  it("names the dismiss controls and the default link label", async () => {
    const { SiteBanner, SiteToast } =
      await import("@/components/shared/site-notifications");
    const banner = markupIn(
      <SiteBanner notification={notice as never} />,
      "de",
    );
    expect(banner).toContain(`aria-label="${de("dismissNotification")}"`);
    expect(banner).toContain(de("learnMore"));
    expect(banner).not.toContain("Learn more");
    const toast = markupIn(
      <SiteToast notification={notice as never} onDismiss={() => {}} />,
      "de",
    );
    expect(toast).toContain(`aria-label="${de("dismissToast")}"`);
  });
});

describe("the step-up and limit surfaces", () => {
  it("EmailStepUpView words each phase in German", async () => {
    const { EmailStepUpView } =
      await import("@/components/shared/email-step-up");
    const base = {
      idPrefix: "t",
      code: "",
      maskedEmail: "a***@example.com",
      busy: false,
      error: null,
      onSend: () => {},
      onCodeChange: () => {},
      onConfirm: () => {},
      onSignInAgain: () => {},
    };
    const start = markupIn(<EmailStepUpView {...base} phase="start" />, "de");
    expect(start).toContain(de("stepUpIntroNoPassword"));
    expect(start).toContain(de("stepUpSend"));
    const sent = markupIn(<EmailStepUpView {...base} phase="sent" />, "de");
    expect(sent).toContain("Er gilt 10 Minuten.");
    expect(sent).toContain(de("stepUpCodeLabel"));
    const done = markupIn(<EmailStepUpView {...base} phase="done" />, "de");
    expect(done).toContain("Du hast 10 Minuten Zeit");
    expect(done).not.toContain("Confirmed");
  });

  it("LimitNotice tells the wait and the quota in German", async () => {
    const { LimitNotice } = await import("@/components/shared/limit-notice");
    const quota = markupIn(
      <LimitNotice
        error={{
          code: "DAILY_LIMIT",
          used: 5,
          limit: 5,
          retryAfter: 2 * 3600 + 12 * 60,
        }}
      />,
      "de",
    );
    expect(quota).toContain(de("limitQuotaTitle"));
    expect(quota).toContain("2 Stunden 12 Minuten");
    expect(quota).toContain("5 von 5 verbraucht.");
    expect(quota).not.toContain("allowance");
    const fast = markupIn(
      <LimitNotice error={{ code: "RATE_LIMITED", retryAfter: 45 }} />,
      "de",
    );
    expect(fast).toContain("Warte 45 Sekunden");
  });

  it("LimitNotice joins names the way German does", async () => {
    const { LimitNotice } = await import("@/components/shared/limit-notice");
    const html = markupIn(
      <LimitNotice
        error={{ code: "FORBIDDEN" }}
        grantedBy={["Ada", "Grace", "Linus"]}
      />,
      "de",
    );
    expect(html).toContain("Ada, Grace und Linus");
  });
});

describe("the command palette", () => {
  it("opens in German", async () => {
    const { CommandPalette } =
      await import("@/components/shared/command-palette");
    auth.value = { me: { userId: 1 }, isStaff: true };
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = () => {};
    class Observer {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", Observer);
    render(
      <In locale="de">
        <CommandPalette defaultOpen />
      </In>,
    );
    expect(
      await screen.findByPlaceholderText(de("palettePlaceholder")),
    ).toBeTruthy();
    expect(screen.getByText(de("paletteEntryHistory"))).toBeTruthy();
    expect(screen.getByText(de("paletteFooter"))).toBeTruthy();
    expect(screen.queryByText("Jump to...")).toBeNull();
    expect(screen.queryByText("Pages, settings and docs")).toBeNull();
    Element.prototype.scrollIntoView = original;
    vi.unstubAllGlobals();
  });
});

describe("failure pages", () => {
  it("the 404 view", async () => {
    const { NotFoundView } = await import("@/components/shared/not-found-view");
    const html = markupIn(<NotFoundView />, "de");
    expect(html).toContain(deErrors("notFoundTitle"));
    expect(html).toContain(deErrors("notFoundBody"));
    expect(html).toContain(deErrors("goBack"));
    expect(html).toContain(deErrors("documentation"));
    expect(html).not.toContain(enErrors("notFoundTitle"));
    expect(html).toContain(`aria-label="VulnRadar-Logo"`);
  });

  it("the 500 page, with and without an error ID", async () => {
    const { default: ErrorPage } = await import("@/app/error");
    const logged = markupIn(
      <ErrorPage
        error={Object.assign(new Error("boom"), { digest: "abc123" })}
        reset={() => {}}
      />,
      "de",
    );
    expect(logged).toContain(deErrors("serverErrorTitle"));
    expect(logged).toContain(deErrors("serverErrorLogged"));
    expect(logged).toContain(deErrors("stillBroken"));
    expect(logged).toContain(`aria-label="${deErrors("copyErrorId")}"`);
    expect(logged).toContain(de("tryAgain"));
    expect(logged).not.toContain("Something broke");
    const bare = markupIn(
      <ErrorPage error={new Error("boom")} reset={() => {}} />,
      "de",
    );
    expect(bare).toContain(deErrors("serverErrorUnlogged"));
  });

  it("the route error, in both chromes", async () => {
    const { RouteError } = await import("@/components/shared/route-error");
    const error = Object.assign(new Error("boom"), { digest: "d1" });
    const app = markupIn(
      <RouteError
        area="Test"
        title="Titel"
        description="Text"
        error={error}
        reset={() => {}}
      />,
      "de",
    );
    expect(app).toContain(de("tryAgain"));
    expect(app).toContain(deErrors("backToScanner"));
    expect(app).toContain("Ref: d1");
    const pub = markupIn(
      <RouteError
        area="Test"
        chrome="public"
        title="Titel"
        description="Text"
        error={error}
        reset={() => {}}
      />,
      "de",
    );
    expect(pub).toContain(deErrors("backToHome"));
  });

  it("the maintenance screen", async () => {
    const { MaintenanceScreen } =
      await import("@/components/shared/maintenance-screen");
    const html = markupIn(<MaintenanceScreen message="Bald zurück." />, "de");
    expect(html).toContain(deErrors("maintenanceTitle"));
    expect(html).toContain("Bald zurück.");
    expect(html).toContain(deErrors("staffSignIn"));
    expect(html).not.toContain("Down for maintenance");
  });

  it("the 404 head title", async () => {
    vi.doMock("next-intl/server", async () => {
      const { createTranslator } = await import("next-intl");
      const { CATALOG } = await import("@/lib/i18n/messages/catalog");
      return {
        getTranslations: async (namespace: string) =>
          createTranslator({
            locale: "de",
            messages: CATALOG.de,
            namespace: namespace as "errors",
          }),
      };
    });
    vi.resetModules();
    const { generateMetadata } = await import("@/app/not-found");
    const meta = await generateMetadata();
    expect(meta.title).toBe(deErrors("notFoundMetaTitle"));
    expect(meta.robots).toEqual({ index: false, follow: false });
    vi.doUnmock("next-intl/server");
  });
});

describe("the page tours", () => {
  it("the callout, the progress bar and the profile list read German", async () => {
    const { TourCallout } =
      await import("@/components/shared/tour/tour-callout");
    const { ProfileTours } =
      await import("@/components/shared/tour/profile-tours");
    const noop = () => {};
    const callout = markupIn(
      <TourCallout
        rect={{ top: 100, left: 100, width: 200, height: 40 }}
        viewport={{ width: 1024, height: 768 }}
        placement="bottom"
        position={2}
        total={4}
        tourTitle="Verlauf"
        title="Titel"
        body="Text"
        stepKey="history:1"
        canGoBack
        isLast={false}
        onBack={noop}
        onAdvance={noop}
        onEnd={noop}
      />,
      "de",
    );
    expect(callout).toContain("2 von 4");
    expect(callout).toContain(">Zurück<");
    expect(callout).toContain(">Tour beenden<");
    expect(callout).toContain(">Weiter<");
    expect(callout).toContain('aria-label="Fortschritt der Tour"');
    expect(callout).toContain("Schritt 2 von 4. Titel. Text");

    auth.value = {
      me: { userId: 1, uiState: { tours: { history: "done" }, tourHints: {} } },
      isStaff: false,
    };
    const list = markupIn(<ProfileTours />, "de");
    expect(list).toContain("Verlauf");
    expect(list).toContain("Abgeschlossen");
    expect(list).toContain("Nicht gestartet");
    expect(list).toContain("Tour „Verlauf“ wiederholen");
  });

  it("every step of every tour has German copy", async () => {
    const { TOURS } = await import("@/lib/tour/steps");
    for (const tour of TOURS) {
      const tree = (await import("@/lib/i18n/messages/catalog")).CATALOG.de
        .tour as unknown as {
        title: Record<string, string>;
        step: Record<string, Record<string, { title: string; body: string }>>;
      };
      expect(tree.title[tour.id], tour.id).toBeTruthy();
      for (const step of tour.steps) {
        const copy = tree.step[tour.id][step.anchor];
        expect(copy?.title, `${tour.id}/${step.anchor}`).toBeTruthy();
        expect(copy?.body, `${tour.id}/${step.anchor}`).toBeTruthy();
      }
    }
  });
});

describe("English stays what it was", () => {
  it("reads the same sentences for an English reader", async () => {
    const { StillLoading } = await import("@/components/shared/still-loading");
    render(
      <In>
        <StillLoading afterMs={0} />
      </In>,
    );
    expect(await screen.findByText(en("stillLoading"))).toBeTruthy();
    expect(en("stillLoading")).toBe(
      "Still loading. This is taking longer than usual.",
    );
  });
});
