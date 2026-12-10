"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useToast } from "@/components/ui/use-toast";
import { API } from "@/lib/config/client-constants";
import type { Locale } from "@/lib/i18n/config";

/**
 * What a failed save reports. A code and not a sentence: the hook has no say
 * in what language the caller shows it in, and a message that came back from
 * the API is in English whatever the page is. Callers print it as
 * `t(error)` from the `language` namespace.
 */
export type SetLanguageError = "saveFailed";

/**
 * Save the reader's language and re-render in it.
 *
 * router.refresh() rather than a reload: the language is resolved server-side
 * per request (lib/i18n/request.ts), so re-rendering the route is enough, and
 * whatever the reader had open stays open. Shared by the switcher in the
 * header and the one on the profile so both behave the same.
 *
 * A save that worked says so with a toast, once the refreshed route is in:
 * the words come from the translator of the moment the toast is built, so it
 * is announced in the language that was just chosen and not the one that was
 * on screen when the choice was made.
 */
export function useSetLanguage() {
  const router = useRouter();
  const t = useTranslations("language");
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<SetLanguageError | null>(null);
  const announce = useRef(false);

  useEffect(() => {
    if (!announce.current || saving || pending) return;
    announce.current = false;
    toast({ variant: "success", title: t("changed") });
  }, [saving, pending, t, toast]);

  async function setLanguage(next: Locale) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(API.ACCOUNT_LANGUAGE, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: next }),
      });
      // The answer is judged by what came back, not by res.ok. A request that
      // middleware sends to the login page is a 200 full of HTML once fetch
      // has followed the redirect, which is exactly how this failed the first
      // time: the site stayed in English and nothing was reported.
      const body = (await res.json().catch(() => null)) as {
        locale?: string;
      } | null;
      if (!res.ok || body?.locale !== next) throw new Error("not saved");
      announce.current = true;
      startTransition(() => router.refresh());
    } catch {
      setError("saveFailed");
    } finally {
      setSaving(false);
    }
  }

  return { setLanguage, busy: saving || pending, error };
}
