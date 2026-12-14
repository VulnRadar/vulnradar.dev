"use client";

import { useState, useEffect, useRef, Suspense, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { AuthLayout } from "@/components/auth/auth-layout";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { Loader2 } from "lucide-react";
import { API, APP_NAME } from "@/lib/config/client-constants";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import {
  UnsubscribePrefsSkeleton,
  UnsubscribeSkeleton,
} from "@/components/auth/unsubscribe-skeleton";
// The table lives in components/auth so the placeholder can count the same
// rows this renders. See components/auth/unsubscribe-prefs.ts.
import {
  PREF_GROUPS,
  type EmailPrefs,
  type PrefKey,
} from "@/components/auth/unsubscribe-prefs";

// PREF_GROUPS labels its groups in English and has no id to key on, so the
// words come from here. tests/app/unsubscribe/unsubscribe-page-i18n.test.ts
// fails when a group is added without an entry.
const GROUP_WORDS: Record<string, string> = {
  Scanning: "groupScanning",
  "API & Integrations": "groupIntegrations",
  Account: "groupAccount",
  Product: "groupProduct",
};

function UnsubscribeContent() {
  const t = useTranslations("unsubscribe");
  const who = (chunks: ReactNode) => (
    <span className="font-medium text-foreground break-all">{chunks}</span>
  );
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const [loading, setLoading] = useState(true);
  const [invalid, setInvalid] = useState(false);
  const [email, setEmail] = useState("");
  const [prefs, setPrefs] = useState<EmailPrefs | null>(null);
  const [referralsOn, setReferralsOn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [unsubscribedAll, setUnsubscribedAll] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Last set of preferences the server actually acknowledged. Toggles are
  // optimistic, so on a failed save we roll back to this rather than leaving a
  // switch showing a state that was never stored.
  const serverPrefsRef = useRef<EmailPrefs | null>(null);

  useEffect(() => {
    if (!token) {
      // oxlint-disable-next-line react/set-state-in-effect -- reads the URL's token param (an external system) to decide initial state before fetch-on-mount below
      setInvalid(true);
      setLoading(false);
      return;
    }
    fetch(`${API.ACCOUNT_UNSUBSCRIBE}?token=${encodeURIComponent(token)}`)
      .then(async (res) => {
        if (!res.ok) {
          setInvalid(true);
          return;
        }
        const data = (await res.json()) as {
          email: string;
          prefs: EmailPrefs;
          referralsOn?: boolean;
        };
        setEmail(data.email);
        setReferralsOn(data.referralsOn === true);
        setPrefs(data.prefs);
        serverPrefsRef.current = data.prefs;
      })
      .catch(() => setInvalid(true))
      .finally(() => setLoading(false));
  }, [token]);

  function savePrefs(updated: EmailPrefs) {
    if (!token) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(
          `${API.ACCOUNT_UNSUBSCRIBE}?token=${encodeURIComponent(token)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prefs: updated }),
          },
        );
        // A non-2xx means the preference was never stored. Showing "Saved."
        // anyway tells someone their unsubscribe took effect while the mail
        // keeps arriving, which on this screen is a compliance problem and not
        // just a UI one. Roll the switch back and say what happened instead,
        // in the reader's language: the API's own sentence is English.
        if (!res.ok) {
          if (serverPrefsRef.current) setPrefs(serverPrefsRef.current);
          setSavedAt(null);
          setSaveError(t("saveFailed"));
          return;
        }
        serverPrefsRef.current = updated;
        setSaveError(null);
        setSavedAt(Date.now());
      } catch {
        if (serverPrefsRef.current) setPrefs(serverPrefsRef.current);
        setSavedAt(null);
        setSaveError(t("saveUnreachable"));
      } finally {
        setSaving(false);
      }
    }, 300);
  }

  function handleToggle(key: PrefKey, value: boolean) {
    if (!prefs) return;
    const updated = { ...prefs, [key]: value };
    setPrefs(updated);
    setSaving(true); // disable all switches immediately
    savePrefs(updated);
  }

  async function handleUnsubscribeAll() {
    if (!token) return;
    setSaving(true);
    try {
      const res = await fetch(
        `${API.ACCOUNT_UNSUBSCRIBE}?token=${encodeURIComponent(token)}&action=unsubscribe_all`,
        { method: "POST" },
      );
      if (res.ok) {
        const data = (await res.json()) as { prefs: EmailPrefs };
        setPrefs(data.prefs);
        serverPrefsRef.current = data.prefs;
        setSaveError(null);
        setUnsubscribedAll(true);
        return;
      }
      setSaveError(t("allFailed"));
    } catch {
      setSaveError(t("allUnreachable"));
    } finally {
      setSaving(false);
    }
  }

  if (invalid) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
            {t("invalidTitle")}
          </h1>
          <p className="text-sm text-muted-foreground mt-1.5 leading-relaxed">
            {t("invalidBody")}
          </p>
        </div>
        <Button asChild variant="outline" className="border-border/50">
          <Link href="/profile?tab=notifications">{t("goToProfile")}</Link>
        </Button>
      </div>
    );
  }

  if (unsubscribedAll) {
    return (
      // role="status": this replaces the preferences, including the button
      // that had focus, so it is announced rather than left for the reader
      // to go looking for.
      <div className="space-y-4" role="status">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-[hsl(var(--success))]">
            {t("doneTitle")}
          </h1>
          <p className="text-sm text-muted-foreground mt-1.5">
            {t.rich("doneBody", { email, who })}
          </p>
        </div>
        <p className="text-xs text-muted-foreground/60">
          {t.rich("reenable", {
            link: (chunks) => (
              <Link
                href="/profile?tab=notifications"
                className={cn(
                  "-my-1.5 inline-block rounded-sm py-1.5 text-primary hover:underline",
                  focus.ring,
                )}
              >
                {chunks}
              </Link>
            ),
          })}
        </p>
      </div>
    );
  }

  return (
    <div
      className="space-y-8"
      style={{ animation: "fade-in 0.2s ease-out both" }}
    >
      {/* Which screen this is never waited on the token: only the address it
          is managing did. So the heading stays put and the subtitle alone
          holds a placeholder, instead of the whole view being replaced by a
          skeleton and then replaced again. */}
      <div data-skeleton-section="heading">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
          {t("title")}
        </h1>
        {loading ? (
          <SkeletonBlock width={224} height={20} className="mt-1.5" />
        ) : (
          <p className="text-sm text-muted-foreground mt-1.5">
            {t.rich("managing", { email, who })}
          </p>
        )}
      </div>

      {loading ? (
        <UnsubscribePrefsSkeleton />
      ) : (
        <>
          <div data-skeleton-section="groups" className="space-y-6">
            {PREF_GROUPS.map((group) => (
              <div key={group.label}>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                  {t(GROUP_WORDS[group.label])}
                </p>
                <div className="divide-y divide-border/40 rounded-lg border border-border/50 overflow-hidden">
                  {group.rows
                    .filter(
                      ({ key }) => key !== "email_referrals" || referralsOn,
                    )
                    .map(({ key }) => (
                      // The Switch itself is a 24px-tall target with the row's
                      // padding outside its hit area, which is well under the 44px
                      // touch minimum. The whole row is the target now, and the
                      // Switch stops swallowing pointer events so the two cannot
                      // both fire; it stays focusable, so Tab plus Space still works.
                      // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the Switch inside is the keyboard control; the row only widens the pointer target
                      <div
                        key={key}
                        onClick={() => {
                          if (!saving)
                            handleToggle(key, !(prefs?.[key] ?? true));
                        }}
                        className="flex items-start justify-between gap-4 px-4 py-3.5 bg-card/30 cursor-pointer transition-colors hover:bg-card/60"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-foreground">
                            {t(`prefs.${key}.label`)}
                          </p>
                          <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                            {t(`prefs.${key}.description`, { app: APP_NAME })}
                          </p>
                        </div>
                        <Switch
                          checked={prefs?.[key] ?? true}
                          onCheckedChange={(val) => handleToggle(key, val)}
                          disabled={saving}
                          aria-label={t(`prefs.${key}.label`)}
                          className="shrink-0 mt-0.5 pointer-events-none"
                        />
                      </div>
                    ))}
                </div>
              </div>
            ))}
          </div>

          <div
            data-skeleton-section="footer"
            className="flex items-start justify-between gap-4 pt-2"
          >
            {/* Check `saving` first: otherwise, once savedAt is set on the first
            save, the "Saving..." indicator never shows again on later saves. */}
            <div role="status" aria-live="polite">
              {saving ? (
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground/60">
                  <Loader2
                    className="h-3 w-3 animate-spin"
                    aria-hidden="true"
                  />
                  <span>{t("saving")}</span>
                </div>
              ) : saveError ? (
                <p className="text-xs text-destructive">{saveError}</p>
              ) : savedAt ? (
                <p className="text-xs text-[hsl(var(--success))]">
                  {t("saved")}
                </p>
              ) : null}
            </div>

            {/* Was a ~16px, 60%-opacity text target. It is the destructive action
            on this screen, so it gets a real 44px button. */}
            <button
              type="button"
              onClick={handleUnsubscribeAll}
              disabled={saving}
              className="shrink-0 inline-flex h-11 items-center rounded-md px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("unsubscribeAll")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default function UnsubscribePage() {
  return (
    // The preference rows are a list, not a form, and AuthLayout's "wide"
    // variant exists for exactly this screen: at max-w-sm the rows were
    // crushed with roughly 1050px empty on either side at 1440px.
    <AuthLayout width="wide">
      <Suspense fallback={<UnsubscribeSkeleton />}>
        <UnsubscribeContent />
      </Suspense>
    </AuthLayout>
  );
}
