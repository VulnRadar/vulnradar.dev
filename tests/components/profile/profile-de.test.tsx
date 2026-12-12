/**
 * Every profile surface that moved onto the catalog, rendered in German
 * through a real provider: the words on the page are the ones lib/i18n ships
 * for "de", and the English sentence they replaced is nowhere in the markup.
 * A tab that read a literal again would print English here and fail.
 *
 * No DOM (vitest runs `node`): renderToStaticMarkup, with the Radix dialog
 * stood in by a pass-through so a dialog's body is in the markup.
 */
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { BillingInfo, ProfileTabProps } from "@/components/profile/types";

vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Dialog: Pass,
    DialogBody: Pass,
    DialogClose: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});
vi.mock("@/components/ui/modal-shell", () => ({
  ModalShell: () => null,
}));
vi.mock("@/components/shared/route-error", () => ({
  RouteError: ({
    title,
    description,
  }: {
    title: string;
    description: string;
  }) => (
    <section>
      <h1>{title}</h1>
      <p>{description}</p>
    </section>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
}));
vi.mock("@/app/actions/stripe", () => ({
  createBillingPortalSession: vi.fn(),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: () => {},
  clearAuthCache: () => {},
  useAuth: () => ({ me: null, isStaff: false }),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({
    featureEmailNotifications: true,
    emailConfigured: true,
    featureTeams: true,
  }),
}));
vi.mock("@/lib/hooks/use-oauth-providers", () => ({
  useOAuthProviders: () => ({ github: true }),
}));

const { ProfileDataSkeleton } =
  await import("@/components/profile/profile-skeleton");
const { AiSettingsTabSkeleton } =
  await import("@/components/profile/tabs/ai-settings-tab-skeleton");
const { default: ProfileError } = await import("@/app/profile/error");
const { ProfileNotificationsTab } =
  await import("@/components/profile/tabs/profile-notifications-tab");
const { ProfilePrivacyTab } =
  await import("@/components/profile/tabs/profile-privacy-tab");
const { ProfileDataTab } =
  await import("@/components/profile/tabs/profile-data-tab");
const { ProfileBillingTab } =
  await import("@/components/profile/tabs/profile-billing-tab");
const { BillingVerificationModal } =
  await import("@/components/profile/modals/billing-verification-modal");
const { ProfileSocialTab } =
  await import("@/components/profile/tabs/profile-social-tab");
const { ProfileSecurityTab, TwoFactorNudge, PasswordDialog } =
  await import("@/components/profile/tabs/profile-security-tab");
const { AiProviderSummary, AiProviderDialog } =
  await import("@/components/profile/tabs/profile-ai-settings-tab");
const { ProviderReauthDialog } =
  await import("@/components/profile/tabs/provider-reauth-dialog");
const { ProfileDetailsDialog } =
  await import("@/components/profile/tabs/profile-general-tab");
const { DEFAULT_PREFERENCES } = await import("@/lib/notifications/columns");

const de = CATALOG.de.profile as unknown as Record<
  string,
  Record<string, unknown>
>;
const en = CATALOG.en.profile as unknown as Record<
  string,
  Record<string, unknown>
>;

/** What React prints for a catalog string once it is text in the markup. */
function asHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");
}

function german(node: ReactNode): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="de" messages={CATALOG.de} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
}

/** The catalog sentence at `section.key`, in German and in English. */
function pair(section: string, key: string): [string, string] {
  return [de[section][key] as string, en[section][key] as string];
}

function expectGerman(html: string, section: string, keys: string[]) {
  for (const key of keys) {
    const [inGerman, inEnglish] = pair(section, key);
    expect(html, `${section}.${key}`).toContain(asHtml(inGerman));
    // A key whose German holds the English word ("3D Secure", Passwort next to
    // Password) proves nothing by its absence.
    if (!inGerman.includes(inEnglish)) {
      expect(html, `${section}.${key} in English`).not.toContain(
        asHtml(inEnglish),
      );
    }
  }
}

const tabProps = (over: Partial<ProfileTabProps> = {}) =>
  ({
    user: {
      userId: 7,
      email: "ada@example.com",
      name: "Ada",
      hasPassword: true,
      totpEnabled: false,
      twoFactorMethod: null,
    },
    loading: false,
    error: null,
    success: null,
    setError: () => {},
    setSuccess: () => {},
    onTabChange: () => {},
    pendingChanges: {},
    setPendingChanges: () => {},
    ...over,
  }) as unknown as ProfileTabProps;

describe("the profile in German", () => {
  it("loading states and the error boundary", () => {
    expectGerman(german(<ProfileDataSkeleton />), "loading", ["account"]);
    expectGerman(german(<AiSettingsTabSkeleton />), "loading", ["ai"]);
    expectGerman(
      german(<ProfileError error={new Error("x")} reset={() => {}} />),
      "errorBoundary",
      ["title", "description"],
    );
  });

  it("notifications", () => {
    const html = german(
      <ProfileNotificationsTab
        {...tabProps({
          preloadedNotifPrefs: { ...DEFAULT_PREFERENCES },
          preloadedDigestEmailEnabled: true,
        })}
      />,
    );
    expectGerman(html, "notifications", ["intro", "alwaysOn"]);
    const columns = de.notifications.columns as Record<
      string,
      { label: string }
    >;
    expect(html).toContain(asHtml(columns.email_new_login.label));
    expect(html).not.toContain("New sign-ins");
  });

  it("privacy", () => {
    const html = german(
      <ProfilePrivacyTab
        {...tabProps({
          preloadedScansPrivateByDefault: true,
          preloadedSharePubliclyListedByDefault: false,
        })}
      />,
    );
    expectGerman(html, "privacy", [
      "defaultsTitle",
      "defaultsDescription",
      "scansTitle",
      "listTitle",
      "unlistedNow",
    ]);
  });

  it("data", () => {
    const html = german(
      <ProfileDataTab
        {...tabProps({
          preloadedDataReqInfo: { hasData: false, canDownloadNew: true },
        })}
      />,
    );
    expectGerman(html, "data", [
      "exportTitle",
      "exportDescription",
      "firstExportTitle",
      "downloadNow",
      "deleteTitle",
      "deleteRowTitle",
    ]);
  });

  it("billing", () => {
    const info = {
      billingEnabled: true,
      plan: "free",
      subscriptionStatus: null,
      stripeCustomerId: null,
      subscription: null,
      giftedSubscription: null,
      usage: {
        used: 4,
        limit: 25,
        remaining: 21,
        resetsAt: "2026-11-12T00:00:00.000Z",
        unlimited: false,
      },
      limits: {
        free: 5,
        core_supporter: 25,
        pro_supporter: 100,
        elite_supporter: -1,
      },
      aiUsage: {
        used: 100,
        limit: 1000,
        resetsAt: "2026-11-11T05:00:00.000Z",
        windowHours: 5,
        unlimited: false,
        usingOwnAi: false,
        creditBalance: 0,
      },
      githubReviewUsage: {
        used: 10,
        limit: 100,
        resetsAt: "2026-11-11T05:00:00.000Z",
        windowHours: 5,
        unlimited: false,
        usingOwnAi: false,
        creditBalance: 0,
      },
      browserbaseUsage: {
        usedSeconds: 60,
        limitMinutes: 30,
        resetsAt: "2026-12-01T00:00:00.000Z",
        unlimited: false,
        creditBalanceSeconds: 0,
      },
    } as unknown as BillingInfo;
    const html = german(
      <ProfileBillingTab {...tabProps({ preloadedBillingInfo: info })} />,
    );
    expectGerman(html, "billing", [
      "planTitle",
      "planDescription",
      "availablePlans",
      "viewAllPlans",
      "dailyTitle",
      "aiTitle",
      "githubTitle",
      "browserTitle",
    ]);
  });

  it("the billing verification dialog", () => {
    const html = german(
      <BillingVerificationModal
        open
        onOpenChange={() => {}}
        email="ada@example.com"
        onVerified={() => {}}
      />,
    );
    expectGerman(html, "billingVerify", ["title", "description", "sendingTo"]);
  });

  it("social", () => {
    const html = german(<ProfileSocialTab {...tabProps({ user: null })} />);
    expectGerman(html, "social", [
      "discordSubtitle",
      "discordLinkTitle",
      "discordSignInBlurb",
      "communityTitle",
      "communityBlurb",
    ]);
  });

  it("the provider confirmation dialog", () => {
    const html = german(
      <ProviderReauthDialog
        label="GitHub"
        startUrl="/x"
        hasPassword
        onClose={() => {}}
      />,
    );
    expect(html).toContain(asHtml(de.reauth.currentPassword as string));
    expect(html).toContain(asHtml(de.reauth.continue as string));
  });

  it("security", () => {
    const nudge = german(<TwoFactorNudge enabled={false} />);
    expectGerman(nudge, "security", ["nudgeTitle", "nudgeBody"]);

    const dialog = german(
      <PasswordDialog hasPassword onClose={() => {}} onSaved={() => {}} />,
    );
    expectGerman(dialog, "security", [
      "changePasswordTitle",
      "passwordDialogDescription",
      "currentPassword",
      "newPassword",
    ]);

    const tab = german(<ProfileSecurityTab {...tabProps()} />);
    expectGerman(tab, "security", [
      "summaryPasswordOnly",
      "rowSet",
      "twoFactorTitle",
      "sessionsTitle",
    ]);
  });

  it("ai", () => {
    const config = {
      useVulnradarAi: true,
      aiDisabled: false,
      provider: null,
      modelId: null,
      apiKeyLast4: null,
      baseUrl: null,
    };
    const summary = german(
      <AiProviderSummary
        config={config}
        onEdit={() => {}}
        onReset={() => {}}
        resetting={false}
      />,
    );
    expect(summary).toContain(asHtml(de.ai.setUpProvider as string));

    const dialog = german(
      <AiProviderDialog
        config={config}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    expectGerman(dialog, "ai", [
      "dialogTitleSetUp",
      "dialogDescription",
      "chooseProvider",
    ]);
  });

  it("general", () => {
    const html = german(
      <ProfileDetailsDialog
        user={{ name: "Ada", email: "ada@example.com", hasPassword: true }}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    expectGerman(html, "general", [
      "dialogTitle",
      "dialogDescription",
      "displayName",
      "emailAddress",
    ]);
  });
});
