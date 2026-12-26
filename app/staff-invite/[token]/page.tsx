"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Check, Loader2, X } from "lucide-react";
import { PasswordToggle } from "@/components/auth/password-toggle";
import { AuthLayout } from "@/components/auth/auth-layout";
import {
  AuthAlert,
  AuthHeading,
  AuthOutcome,
  authFieldClass,
  authFocusRing,
  PasswordStrengthMeter,
} from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  analyzePassword,
  checkPasswordRequirements,
  passwordRequirementsMet,
} from "@/lib/auth/password-strength";
import { passwordHint } from "@/components/auth/password-copy";
import { fromEnglish } from "@/lib/i18n/from-english";
import en from "@/lib/i18n/messages/en/staffInvite.json";
import {
  API,
  APP_NAME,
  PASSWORD_MIN_LENGTH,
  ROUTES,
} from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";

import { AUTH_HEADING_CLASS } from "@/components/auth/auth-shell";

/**
 * Acceptance page for a staff invite (AUDIT-012#authz-10).
 *
 * app/api/v3/admin/staff-invites/route.ts has always emailed a link to
 * /staff-invite/<token> (its origin now comes from secretLinkAppUrl(), which
 * reads only the process environment), and the accept endpoints behind it
 * (app/api/v3/auth/staff-invite/[token]/route.ts, GET to validate and POST to
 * accept) have always been implemented, but no page ever existed at that URL:
 * every invite an admin sent was a 404 and the only way to add staff was for
 * an admin to edit the role by hand. This is that page, and it is the accept
 * endpoints' only caller.
 *
 * Deliberately self-contained rather than split into components/auth/: the
 * whole flow is one fetch, one form and three terminal states, and the
 * password half only renders for an invitee who has no account yet.
 */

interface InviteDetails {
  email: string;
  role: string;
  roleLabel: string;
  /** True when this email already has an account that verified it, so
   *  accepting is a promotion and no password is collected. An account that
   *  lists the address without having verified it never reaches this page:
   *  the GET refuses the invite instead. */
  hasAccount: boolean;
}

export default function StaffInvitePage() {
  const t = useTranslations("staffInvite");
  const tAuth = useTranslations("auth");
  const tServer = useTranslations("staffInvite.server");
  const params = useParams();
  const token = typeof params.token === "string" ? params.token : "";

  const [invite, setInvite] = useState<InviteDetails | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [accepted, setAccepted] = useState<{ createdAccount: boolean } | null>(
    null,
  );

  // GET validates the token and returns the invited email and role, POST
  // accepts it. API.AUTH.STAFF_INVITE encodes the token itself.
  const acceptUrl = API.AUTH.STAFF_INVITE(token);

  useEffect(() => {
    if (!token) {
      // oxlint-disable-next-line react/set-state-in-effect -- terminal state for a route that cannot be reached without a token segment
      setLoadError(t("missingToken"));
      setLoading(false);
      return;
    }
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch(acceptUrl);
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setLoadError(
            data.error
              ? fromEnglish(en.server, tServer)(data.error)
              : t("invalid"),
          );
          return;
        }
        setInvite(data as InviteDetails);
      } catch {
        if (!cancelled) {
          setLoadError(t("unreachable"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [token, acceptUrl, t, tServer]);

  const needsPassword = !!invite && !invite.hasAccount;

  // The server checks the password against the invited email and the name
  // submitted with it, so the checklist here can run the full set rather than
  // omitting the two personal-info rules the way the reset-password screen
  // has to (that screen only holds a token).
  const passwordContext = { email: invite?.email, name: name.trim() };
  const analysis = analyzePassword(password);
  const weakHint =
    password && analysis.score < 3
      ? passwordHint(
          analysis.feedback.warnings[0] || analysis.feedback.suggestions[0],
          tAuth,
        )
      : undefined;
  const requirementsMet = passwordRequirementsMet(
    checkPasswordRequirements(password, passwordContext),
  );
  const confirmMatches = confirm.length > 0 && confirm === password;

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setSubmitError("");
      if (needsPassword) {
        if (password !== confirm) {
          setSubmitError(tAuth("passwordsDiffer"));
          return;
        }
        if (!requirementsMet) {
          setSubmitError(tAuth("requirementsUnmet"));
          return;
        }
      }
      setSubmitting(true);
      try {
        const res = await fetch(acceptUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            needsPassword ? { password, name: name.trim() } : {},
          ),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setSubmitError(
            data.error
              ? fromEnglish(en.server, tServer)(data.error)
              : t("acceptFailed"),
          );
          return;
        }
        setAccepted({ createdAccount: !!data.createdAccount });
      } catch {
        setSubmitError(tAuth("errOffline"));
      } finally {
        setSubmitting(false);
      }
    },
    [
      acceptUrl,
      confirm,
      name,
      needsPassword,
      password,
      requirementsMet,
      t,
      tAuth,
      tServer,
    ],
  );

  if (loading) {
    return (
      <AuthLayout>
        <div className="border-l-2 border-border pl-4" aria-busy="true">
          <div className="flex items-center gap-2.5">
            <Loader2
              className="h-4 w-4 animate-spin text-muted-foreground shrink-0"
              aria-hidden="true"
            />
            <h1 className={AUTH_HEADING_CLASS}>{t("oneMoment")}</h1>
          </div>
          <p className="text-sm text-muted-foreground mt-2" role="status">
            {t("checking")}
          </p>
        </div>
      </AuthLayout>
    );
  }

  if (accepted) {
    return (
      <AuthLayout>
        <AuthOutcome
          tone="positive"
          title={accepted.createdAccount ? t("created") : t("roleUpdated")}
          actions={
            <Button
              asChild
              size="lg"
              className={cn("h-11 w-full", authFocusRing)}
            >
              <Link href={ROUTES.LOGIN}>{tAuth("signIn")}</Link>
            </Button>
          }
          footnote={t("twoFactorNote", { app: APP_NAME })}
        >
          <p>
            {t("acceptedBody", {
              email: invite?.email ?? "",
              role: invite?.roleLabel ?? "",
            })}
          </p>
        </AuthOutcome>
      </AuthLayout>
    );
  }

  if (loadError || !invite) {
    return (
      <AuthLayout>
        <AuthOutcome
          tone="negative"
          title={t("unusable")}
          actions={
            <Button
              asChild
              size="lg"
              variant="outline"
              className={cn("h-11 w-full border-border/60", authFocusRing)}
            >
              <Link href={ROUTES.LOGIN}>{t("goToSignIn")}</Link>
            </Button>
          }
          footnote={t("expiryNote")}
        >
          <p>{loadError}</p>
        </AuthOutcome>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <AuthHeading
        title={t("acceptTitle")}
        description={
          <>
            {t.rich("invited", {
              app: APP_NAME,
              role: invite.roleLabel,
              email: invite.email,
              strong: (chunks) => (
                <span className="font-medium text-foreground">{chunks}</span>
              ),
            })}{" "}
            {needsPassword ? t("needsPassword") : t("hasAccount")}
          </>
        }
      />

      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        {needsPassword && (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="name">{tAuth("nameLabel")}</Label>
              <Input
                id="name"
                name="name"
                type="text"
                autoComplete="name"
                placeholder={t("namePlaceholder")}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
                className={authFieldClass}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="password">{tAuth("passwordLabel")}</Label>
              <div className="relative">
                <Input
                  id="password"
                  name="password"
                  type={showPass ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder={tAuth("reqLength", {
                    count: PASSWORD_MIN_LENGTH,
                  })}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  aria-describedby={password ? "password-strength" : undefined}
                  className={cn(authFieldClass, "pr-11")}
                />
                <PasswordToggle
                  shown={showPass}
                  onToggle={() => setShowPass(!showPass)}
                />
              </div>
              {password && (
                <PasswordStrengthMeter
                  id="password-strength"
                  password={password}
                  level={analysis.strength.level}
                  hint={weakHint}
                  context={passwordContext}
                />
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="confirm">{tAuth("retypeLabel")}</Label>
              <Input
                id="confirm"
                name="confirm"
                type={showPass ? "text" : "password"}
                autoComplete="new-password"
                placeholder={tAuth("retypePlaceholder")}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                aria-describedby="confirm-status"
                className={authFieldClass}
              />
              <p
                id="confirm-status"
                aria-live="polite"
                className={cn(
                  "text-xs flex items-center gap-1.5 min-h-4",
                  confirmMatches ? "text-primary" : "text-muted-foreground",
                )}
              >
                {confirm.length === 0 ? null : confirmMatches ? (
                  <>
                    <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                    {tAuth("confirmMatch")}
                  </>
                ) : (
                  <>
                    <X className="h-3 w-3 shrink-0" aria-hidden="true" />
                    {tAuth("confirmMismatch")}
                  </>
                )}
              </p>
            </div>
          </>
        )}

        {submitError && <AuthAlert>{submitError}</AuthAlert>}

        <Button
          type="submit"
          size="lg"
          disabled={
            submitting ||
            (needsPassword &&
              (!password ||
                !confirm ||
                password !== confirm ||
                !requirementsMet))
          }
          className={cn("h-11 w-full mt-1", authFocusRing)}
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {t("accepting")}
            </>
          ) : needsPassword ? (
            t("createAccount")
          ) : (
            t("accept")
          )}
        </Button>
      </form>
    </AuthLayout>
  );
}
