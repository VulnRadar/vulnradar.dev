"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { InlineAlert } from "@/components/shared/inline-alert";
import { API, APP_NAME } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import { authFieldClass, authFocusRing } from "@/components/auth/auth-shell";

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
  const [email, setEmail] = useState(initialEmail);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch(API.AUTH.FORGOT_PASSWORD, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          data.error ||
            "That request was refused. Wait a minute and send it again.",
        );
        return;
      }
      setSent(true);
    } catch {
      setError(
        "Could not reach the server. Check your connection, then retry.",
      );
    } finally {
      setLoading(false);
    }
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
        Google sign-in was removed
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
        Google sign-in was removed in {APP_NAME} 4.0. Enter the email you used
        with Google and we will send a link to set a password.
      </p>

      {sent ? (
        <InlineAlert tone="success" className="mt-4">
          If an account uses that address, the link to set a password is on its
          way. Your scans and settings are where you left them.
        </InlineAlert>
      ) : (
        <form
          onSubmit={handleSubmit}
          className="mt-4 flex flex-col gap-3"
          noValidate
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="google-removed-email">
              Email you used with Google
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
          {error && <InlineAlert>{error}</InlineAlert>}
          <Button
            type="submit"
            size="lg"
            disabled={loading || !email.trim()}
            className={cn("h-11 w-full", authFocusRing)}
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Sending the link
              </>
            ) : (
              "Email me a link to set a password"
            )}
          </Button>
        </form>
      )}
    </section>
  );
}
