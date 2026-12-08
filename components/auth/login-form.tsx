"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowLeft, Loader2, Mail } from "lucide-react";
import { API, ROUTES } from "@/lib/config/client-constants";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import { cn } from "@/lib/ui/utils";
import { transitions } from "@/lib/ui/animations";
import {
  AuthAlert,
  authFieldClass,
  authFocusRing,
  authPillClass,
} from "@/components/auth/auth-shell";
import { OAuthButtons } from "@/components/auth/oauth-buttons";
import { PasswordToggle } from "@/components/auth/password-toggle";
import { withRedirect } from "@/components/auth/redirect-target";
import { refreshAuthCache } from "@/components/providers/auth-provider";
import { useStaffOidcConfigured } from "@/lib/hooks/use-staff-oidc";

interface LoginFormProps {
  redirectTo: string;
  initialError?: string;
  onRequires2FA: (userId: number, method: string, maskedEmail?: string) => void;
}

export function LoginForm({
  redirectTo,
  initialError,
  onRequires2FA,
}: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(initialError || "");
  const [loading, setLoading] = useState(false);
  const [unverifiedEmail, setUnverifiedEmail] = useState(false);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);
  const staffOidcConfigured = useStaffOidcConfigured();

  async function handleResendVerification() {
    setResendingVerification(true);
    setResendSuccess(false);
    try {
      const res = await fetch(API.AUTH.RESEND_VERIFICATION, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      // ApiResponse.success (lib/api/api-utils.ts) is a bare NextResponse.json
      // of the payload: there is no `success` field on the body. Testing for
      // one made the 200 branch false while `!res.ok` was also false, so
      // neither branch ran and the button did nothing at all: no confirmation,
      // no error, on a screen whose only purpose is to get the user unstuck.
      // signup-success.tsx and verify-email-expired.tsx test res.ok alone,
      // which is the correct read of this envelope.
      if (res.ok) {
        setResendSuccess(true);
        setError("");
      } else {
        setError(
          data.error ||
            "That verification email could not be sent. Wait a minute and try again.",
        );
      }
    } catch {
      setError(
        "That verification email could not be sent. Check your connection and try again.",
      );
    } finally {
      setResendingVerification(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setUnverifiedEmail(false);
    setResendSuccess(false);
    setLoading(true);

    try {
      const res = await fetch(API.AUTH.LOGIN, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json();

      if (!res.ok) {
        if (data.unverified) {
          setUnverifiedEmail(true);
        }
        setError(data.error || "That email and password did not match.");
        setLoading(false);
        return;
      }

      if (data.requires2FA) {
        onRequires2FA(
          data.userId,
          data.twoFactorMethod || "app",
          data.maskedEmail,
        );
        setLoading(false);
        return;
      }

      refreshAuthCache();
      // Checked here as well as on the page: this is the line that navigates,
      // straight after a password was accepted.
      router.push(safeRedirect(redirectTo, ROUTES.DASHBOARD));
      router.refresh();
    } catch {
      setError(
        "Could not reach the server. Check your connection, then retry.",
      );
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          // "username", not "email": it marks the field password managers
          // pair with the password, which is what a sign-in identifier is,
          // whether or not it happens to be an email address.
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="name@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          className={authFieldClass}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <Label htmlFor="password">Password</Label>
          <Link
            href="/forgot-password"
            className={cn(
              // -my-1.5 py-1.5: a standalone utility link, not one inside a
              // sentence, so WCAG 2.2's 24px minimum applies to it. It was
              // 16px, beside a 44px password field, and it is the link people
              // reach for on a phone precisely when they are already annoyed.
              // The negative margin keeps it on the label's baseline.
              "-my-1.5 rounded py-1.5 text-xs text-muted-foreground hover:text-primary",
              transitions.colors,
              authFocusRing,
            )}
          >
            Forgot password?
          </Link>
        </div>
        <div className="relative">
          <Input
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className={cn(authFieldClass, "pr-11")}
          />
          <PasswordToggle
            shown={showPassword}
            onToggle={() => setShowPassword(!showPassword)}
          />
        </div>
      </div>

      {error && (
        <AuthAlert
          action={
            unverifiedEmail && !resendSuccess ? (
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={resendingVerification}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded text-sm font-medium text-foreground",
                  "hover:text-primary disabled:opacity-60",
                  transitions.colors,
                  authFocusRing,
                )}
              >
                {resendingVerification ? (
                  <>
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                    Sending
                  </>
                ) : (
                  <>
                    <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                    Send the verification email again
                  </>
                )}
              </button>
            ) : null
          }
        >
          {error}
        </AuthAlert>
      )}

      {resendSuccess && (
        <AuthAlert tone="info">
          Verification email sent. Open the link in it, then sign in.
        </AuthAlert>
      )}

      <Button
        type="submit"
        size="lg"
        disabled={loading}
        className={cn("h-11 w-full mt-1", authFocusRing)}
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Signing in
          </>
        ) : (
          "Sign in"
        )}
      </Button>

      <OAuthButtons
        actionLabel="Sign in"
        intent="login"
        redirectTo={redirectTo}
      />

      {staffOidcConfigured && (
        <p className="text-center">
          <a
            href={API.AUTH.STAFF_OIDC_START}
            className={cn(
              "inline-block py-1.5 text-xs text-muted-foreground rounded hover:text-foreground hover:underline underline-offset-4",
              authFocusRing,
            )}
          >
            Staff sign-in with SSO
          </a>
        </p>
      )}

      <p className="text-sm text-muted-foreground mt-2">
        No account yet?{" "}
        <Link
          href={withRedirect(ROUTES.SIGNUP, redirectTo)}
          className={cn(
            "py-1.5 text-primary font-medium rounded hover:underline underline-offset-4",
            authFocusRing,
          )}
        >
          Create one
        </Link>
      </p>

      <Link href="/" className={authPillClass}>
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Back to landing
      </Link>
    </form>
  );
}
