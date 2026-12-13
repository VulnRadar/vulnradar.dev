"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowLeft, Check, Loader2, X } from "lucide-react";
import { API, PASSWORD_MIN_LENGTH } from "@/lib/config/client-constants";
import {
  analyzePassword,
  checkPasswordRequirements,
  passwordRequirementsMet,
} from "@/lib/auth/password-strength";
import { cn } from "@/lib/ui/utils";
import { failureText } from "@/components/auth/auth-api-error";
import { passwordHint } from "@/components/auth/password-copy";
import { transitions } from "@/lib/ui/animations";
import {
  AuthAlert,
  authFieldClass,
  authCtaClass,
  authFocusRing,
  authPillClass,
  PasswordStrengthMeter,
} from "@/components/auth/auth-shell";
import { PasswordToggle } from "@/components/auth/password-toggle";

// This page only has the reset token, not the target account's email or
// name, so those two personal-info checks can't run client-side. The
// checklist hides them here; the server still enforces the full set once
// the token resolves to a user row.
const RESET_OMIT_REQUIREMENT_IDS = ["no-email", "no-name"];

interface ResetPasswordFormProps {
  token: string;
  onSuccess: () => void;
}

export function ResetPasswordForm({
  token,
  onSuccess,
}: ResetPasswordFormProps) {
  const t = useTranslations("auth");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const analysis = analyzePassword(password);
  const strength = analysis.strength;
  const weakHint =
    password && analysis.score < 3
      ? passwordHint(
          analysis.feedback.warnings[0] || analysis.feedback.suggestions[0],
          t,
        )
      : undefined;
  const requirements = checkPasswordRequirements(password);
  const requirementsMet = passwordRequirementsMet(requirements);
  const confirmMatches = confirm.length > 0 && confirm === password;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password !== confirm) {
      setError(t("passwordsDiffer"));
      return;
    }
    if (!requirementsMet) {
      setError(t("requirementsUnmet"));
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(API.AUTH.RESET_PASSWORD, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      if (!res.ok) {
        // A 400 is a password the server refused or a link that has run out:
        // the form cannot tell which, so the message names both.
        setError(failureText(t, res.status, "resetRejected"));
        return;
      }
      onSuccess();
    } catch {
      setError(t("errOffline"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      data-skeleton-section="form"
      className="flex flex-col gap-4"
      noValidate
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password">{t("resetNewLabel")}</Label>
        <div className="relative">
          <Input
            id="password"
            name="password"
            type={showPass ? "text" : "password"}
            autoComplete="new-password"
            placeholder={t("reqLength", { count: PASSWORD_MIN_LENGTH })}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoFocus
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
            level={strength.level}
            hint={weakHint}
            omitIds={RESET_OMIT_REQUIREMENT_IDS}
          />
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="confirm">{t("resetConfirmLabel")}</Label>
        <Input
          id="confirm"
          name="confirm"
          type={showPass ? "text" : "password"}
          autoComplete="new-password"
          placeholder={t("retypePlaceholder")}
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
              {t("confirmMatch")}
            </>
          ) : (
            <>
              <X className="h-3 w-3 shrink-0" aria-hidden="true" />
              {t("confirmMismatch")}
            </>
          )}
        </p>
      </div>

      {error && (
        <AuthAlert
          action={
            <Link
              href="/forgot-password"
              className={cn(
                "-my-1.5 inline-block rounded py-1.5 text-sm font-medium text-foreground hover:text-primary",
                transitions.colors,
                authFocusRing,
              )}
            >
              {t("resetFreshLink")}
            </Link>
          }
        >
          {error}
        </AuthAlert>
      )}

      <Button
        type="submit"
        size="lg"
        disabled={
          loading ||
          !password ||
          !confirm ||
          password !== confirm ||
          !requirementsMet
        }
        className={cn(authCtaClass, "mt-1", authFocusRing)}
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t("resetSaving")}
          </>
        ) : (
          t("resetSave")
        )}
      </Button>

      {/* This screen had no way back other than an inline sentence link.
          Same bordered-pill exit as forgot-password, the step before it. */}
      <Link href="/login" className={cn(authPillClass, "mt-1")}>
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        {t("backToSignIn")}
      </Link>
    </form>
  );
}
