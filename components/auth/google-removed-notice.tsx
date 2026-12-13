"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestResetLink } from "@/components/auth/forgot-password-form";
import { APP_NAME } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import {
  AuthAlert,
  authFieldClass,
  authCtaClass,
  authFocusRing,
} from "@/components/auth/auth-shell";

/** The `?notice=` value the old Google callback and the notice email land on. */
export const GOOGLE_REMOVED_NOTICE = "google_removed";

/**
 * What /login shows someone who used to sign in with Google, which 4.0
 * removed. An account that only ever had Google has no password, so the way
 * back in is the ordinary reset link: this posts to the same forgot-password
 * route, and says the same thing whether or not the address has an account.
 */
export function GoogleRemovedNotice({
  initialEmail = "",
}: {
  initialEmail?: string;
}) {
  const t = useTranslations("auth");
  const [email, setEmail] = useState(initialEmail);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const result = await requestResetLink(email, t);
    setLoading(false);
    if (result.ok) setSent(true);
    else setError(result.error);
  }

  return (
    <section
      aria-labelledby="google-removed-heading"
      className="rounded-lg border border-border bg-card p-4 sm:p-5"
    >
      <h2
        id="google-removed-heading"
        className="text-base font-semibold tracking-tight text-foreground"
      >
        {t("googleTitle")}
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
        {t("googleBody", { app: APP_NAME })}
      </p>

      {sent ? (
        <AuthAlert tone="info">{t("googleSent")}</AuthAlert>
      ) : (
        <form
          onSubmit={handleSubmit}
          className="mt-4 flex flex-col gap-3"
          noValidate
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="google-removed-email">
              {t("googleEmailLabel")}
            </Label>
            <Input
              id="google-removed-email"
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
              className={authFieldClass}
            />
          </div>
          {error && <AuthAlert>{error}</AuthAlert>}
          <Button
            type="submit"
            size="lg"
            disabled={loading || !email.trim()}
            className={cn(authCtaClass, authFocusRing)}
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t("forgotSending")}
              </>
            ) : (
              t("googleSubmit")
            )}
          </Button>
        </form>
      )}
    </section>
  );
}
