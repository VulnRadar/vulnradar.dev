/**
 * One German rendering per auth surface. The English suites prove the screens
 * still say what they said; these prove the words come from the `auth`
 * catalog, since a component that kept a literal would print it in English
 * beside German neighbours. Each surface asserts a German string it can only
 * have got from lib/i18n/messages/de/auth.json, and that its English is gone.
 */
import { describe, expect, it, vi } from "vitest";
import { markupIn } from "./_intl";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: vi.fn(),
}));
vi.mock("@/lib/hooks/use-oauth-providers", () => ({
  useOAuthProviders: () => ({ github: true, discord: true }),
}));
vi.mock("@/lib/hooks/use-staff-oidc", () => ({
  useStaffOidcConfigured: () => true,
}));

import { LoginForm } from "@/components/auth/login-form";
import { Login2FAForm } from "@/components/auth/login-2fa-form";
import { SignupForm } from "@/components/auth/signup-form";
import { SignupSuccess } from "@/components/auth/signup-success";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { ForgotPasswordSuccess } from "@/components/auth/forgot-password-success";
import { GoogleRemovedNotice } from "@/components/auth/google-removed-notice";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { ResetPasswordInvalid } from "@/components/auth/reset-password-invalid";
import { ResetPasswordSuccess } from "@/components/auth/reset-password-success";
import { VerifyEmailLoading } from "@/components/auth/verify-email-loading";
import { VerifyEmailSuccess } from "@/components/auth/verify-email-success";
import { VerifyEmailAlready } from "@/components/auth/verify-email-already";
import { VerifyEmailError } from "@/components/auth/verify-email-error";
import { VerifyEmailExpired } from "@/components/auth/verify-email-expired";
import {
  AuthFooter,
  AuthLayout,
  AuthWordmark,
} from "@/components/auth/auth-layout";
import { AuthSplitLayout } from "@/components/auth/auth-split-layout";
import { AuthSteps, PasswordStrengthMeter } from "@/components/auth/auth-shell";
import {
  LoginFormSkeleton,
  ResetFormSkeleton,
  SignupFormSkeleton,
} from "@/components/auth/auth-form-skeleton";
import {
  UnsubscribePrefsSkeleton,
  UnsubscribeSkeleton,
} from "@/components/auth/unsubscribe-skeleton";
import { OAuthButtons } from "@/components/auth/oauth-buttons";
import { PasswordToggle } from "@/components/auth/password-toggle";

/** Renders in German; every German needle present, every English one gone. */
function inGerman(ui: React.ReactElement, german: string[], english: string[]) {
  const html = markupIn("de", ui);
  for (const needle of german) expect(html).toContain(needle);
  for (const needle of english) expect(html).not.toContain(needle);
}

describe("auth surfaces in German", () => {
  it("sign-in form", () => {
    inGerman(
      <LoginForm redirectTo="/dashboard" onRequires2FA={() => {}} />,
      [
        "Passwort vergessen?",
        "Noch kein Konto?",
        "Zurück zur Startseite",
        "Team-Anmeldung per SSO",
        "Mit GitHub anmelden",
        "oder",
      ],
      [
        "Forgot password?",
        "No account yet",
        "Back to landing",
        "Staff sign-in",
      ],
    );
  });

  it("two-factor step", () => {
    inGerman(
      <Login2FAForm redirectTo="/dashboard" userId={1} method="app" />,
      [
        "6-stelliger Code",
        "Authenticator verloren?",
        "Diesen Schritt auf diesem Gerät 30 Tage lang",
      ],
      ["6-digit code", "Lost your authenticator", "Skip this step"],
    );
    inGerman(
      <Login2FAForm redirectTo="/dashboard" userId={1} method="email" />,
      ["Neuen Code senden"],
      ["Send a new code"],
    );
  });

  it("sign-up form and its confirmation", () => {
    inGerman(
      <SignupForm onSuccess={() => {}} />,
      [
        "Dein Name",
        "Passwort wiederholen",
        "Du hast schon ein Konto?",
        "Mit Discord registrieren",
      ],
      [
        "Your name",
        "Retype password",
        "Already have an account",
        "Sign up with",
      ],
    );
    inGerman(
      <SignupSuccess email="ada@example.com" />,
      [
        "Sieh in deine E-Mails",
        "ada@example.com",
        "Erneut senden",
        "Bestätigungslinks funktionieren einmal",
      ],
      ["Check your email", "Send it again", "Verification links work"],
    );
  });

  it("forgot-password form, its confirmation and the Google notice", () => {
    inGerman(
      <ForgotPasswordForm onSuccess={() => {}} />,
      [
        "E-Mail-Adresse des Kontos",
        "Link zum Zurücksetzen senden",
        "Zurück zur Anmeldung",
      ],
      ["Email on the account", "Send reset link", "Back to sign in"],
    );
    inGerman(
      <ForgotPasswordSuccess email="ada@example.com" />,
      [
        "Link zum Zurücksetzen gesendet",
        "Der Link funktioniert einmal und läuft in",
      ],
      ["Reset link sent", "expires in"],
    );
    inGerman(
      <GoogleRemovedNotice />,
      ["Die Anmeldung mit Google wurde entfernt", "in VulnRadar 4.0 entfernt"],
      ["Google sign-in was removed"],
    );
  });

  it("reset-password screens", () => {
    inGerman(
      <ResetPasswordForm token="t" onSuccess={() => {}} />,
      [
        "Neues Passwort",
        "Neues Passwort wiederholen",
        "Neues Passwort speichern",
      ],
      ["New password", "Save new password"],
    );
    inGerman(
      <ResetPasswordInvalid />,
      ["Diesem Link zum Zurücksetzen fehlt das Token", "Neuen Link anfordern"],
      ["missing its token", "Request a new link"],
    );
    inGerman(
      <ResetPasswordSuccess />,
      ["Passwort geändert", "Mit dem neuen Passwort anmelden"],
      ["Password changed", "Sign in with the new password"],
    );
  });

  it("the five verify-email outcomes", () => {
    inGerman(<VerifyEmailLoading />, ["Wird bestätigt"], ["Verifying"]);
    inGerman(
      <VerifyEmailSuccess />,
      ["E-Mail bestätigt", "Zum Dashboard"],
      ["Email verified", "Go to the dashboard"],
    );
    inGerman(
      <VerifyEmailSuccess changedTo="new@example.com" />,
      ["Deine E-Mail-Adresse lautet jetzt new@example.com."],
      ["is now"],
    );
    inGerman(
      <VerifyEmailAlready />,
      ["Bereits bestätigt"],
      ["Already verified"],
    );
    inGerman(
      <VerifyEmailError reason="address-taken" />,
      [
        "Dieser Link hat nichts bestätigt",
        "gehört jetzt zu einem anderen Konto",
      ],
      ["did not verify anything", "now belongs to another account"],
    );
    inGerman(
      <VerifyEmailExpired />,
      ["Dieser Link ist abgelaufen", "Neuen Link senden"],
      ["That link expired", "Send a new link"],
    );
  });

  it("the shells, footer and placeholders", () => {
    inGerman(
      <AuthFooter />,
      [
        "Nutzungsbedingungen",
        "Datenschutz",
        "Kontakt",
        'aria-label="Fußbereich"',
      ],
      [">Terms<", ">Privacy<", ">Contact<", 'aria-label="Footer"'],
    );
    inGerman(<AuthWordmark />, ["-Logo"], [" logo"]);
    inGerman(
      <AuthLayout>
        <p>x</p>
      </AuthLayout>,
      ["Datenschutz"],
      ["Privacy"],
    );
    inGerman(
      <AuthSplitLayout>
        <p>x</p>
      </AuthSplitLayout>,
      ["URL einfügen.", "API-Schlüssel", "Zeitpläne und Webhooks", "vorhanden"],
      ["Paste a URL", "API keys", "Schedules and webhooks", "present"],
    );
    inGerman(
      <AuthSteps current={1} total={2} />,
      ["Schritt 1 von 2"],
      ["Step 1 of 2"],
    );
    inGerman(
      <LoginFormSkeleton />,
      ["Anmeldeformular wird geladen"],
      ["Loading the sign-in form"],
    );
    inGerman(
      <SignupFormSkeleton />,
      ["Registrierungsformular wird geladen"],
      ["Loading the sign-up form"],
    );
    inGerman(
      <ResetFormSkeleton />,
      ["Formular zum Zurücksetzen wird geladen"],
      ["Loading the reset form"],
    );
    inGerman(
      <UnsubscribeSkeleton />,
      ["E-Mail-Einstellungen"],
      ["Email preferences"],
    );
    inGerman(
      <UnsubscribePrefsSkeleton />,
      ["E-Mail-Einstellungen werden geladen"],
      ["Loading email preferences"],
    );
    inGerman(
      <OAuthButtons intent="login" />,
      ["Mit Discord anmelden"],
      ["Sign in with"],
    );
    inGerman(
      <PasswordToggle shown={false} onToggle={() => {}} />,
      ['aria-label="Passwort anzeigen"'],
      ["Show password"],
    );
  });

  it("the strength meter words the strength and every requirement", () => {
    inGerman(
      <PasswordStrengthMeter id="s" password="abc" level={0} />,
      [
        "Stärke:",
        "Zu schwach",
        "Ein Großbuchstabe",
        "Ein Sonderzeichen",
        "Enthält nicht deine E-Mail-Adresse",
      ],
      ["Strength:", "Too Weak", "An uppercase letter", "A special character"],
    );
  });

  it("keeps an English strength word for a surface that supplies its own", () => {
    const html = markupIn(
      "de",
      <PasswordStrengthMeter
        id="s"
        password="abc"
        level={0}
        label="Too Weak"
      />,
    );
    expect(html).toContain("Too Weak");
    expect(html).toContain("An uppercase letter");
  });
});
