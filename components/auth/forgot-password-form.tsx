"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowLeft, Loader2 } from "lucide-react";
import { API } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import {
  failureText,
  type AuthTranslator,
} from "@/components/auth/auth-api-error";
import {
  AuthAlert,
  authFieldClass,
  authCtaClass,
  authFocusRing,
  authPillClass,
} from "@/components/auth/auth-shell";

interface ForgotPasswordFormProps {
  onSuccess: (email: string) => void;
}

export type ResetLinkResult =
  { ok: true; email: string } | { ok: false; error: string };

/**
 * Ask for a reset link. The one place the forgot-password request and its two
 * failure messages are written: the forgot-password page and the Google-removed
 * notice on /login both send it. `t` is the `auth` translator of whoever asks.
 */
export async function requestResetLink(
  email: string,
  t: AuthTranslator,
): Promise<ResetLinkResult> {
  const normalized = email.trim().toLowerCase();
  try {
    const res = await fetch(API.AUTH.FORGOT_PASSWORD, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: normalized }),
    });
    if (!res.ok) {
      // Always a sentence, so an empty body never leaves the form silent.
      return { ok: false, error: failureText(t, res.status, "forgotRefused") };
    }
    return { ok: true, email: normalized };
  } catch {
    return {
      ok: false,
      error: t("errOffline"),
    };
  }
}

export function ForgotPasswordForm({ onSuccess }: ForgotPasswordFormProps) {
  const t = useTranslations("auth");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const result = await requestResetLink(email, t);
    setLoading(false);
    if (result.ok) onSuccess(result.email);
    else setError(result.error);
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">{t("forgotEmailLabel")}</Label>
        <Input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="name@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
          className={authFieldClass}
        />
      </div>

      {error && <AuthAlert>{error}</AuthAlert>}

      <Button
        type="submit"
        size="lg"
        disabled={loading || !email.trim()}
        className={cn(authCtaClass, "mt-1", authFocusRing)}
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t("forgotSending")}
          </>
        ) : (
          t("forgotSubmit")
        )}
      </Button>

      <Link href="/login" className={cn(authPillClass, "mt-1")}>
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        {t("backToSignIn")}
      </Link>
    </form>
  );
}
