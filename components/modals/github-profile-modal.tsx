"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Checkbox } from "@/components/ui/checkbox";
import { FaGithub } from "react-icons/fa";
import { Check, Loader2, Image as ImageIcon, User } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { API } from "@/lib/config/client-constants";
import {
  clearGithubLinkMarker,
  githubLinkJustStarted,
} from "./github-link-marker";

/** Still stripped from the URL because a redirect or an old link can carry
 *  them. Never read: see the comment in GithubProfileModal. */
const OWNED_PARAMS = ["github_connected", "github_username", "github_avatar"];

function withoutOwnedParams(): string {
  const url = new URL(window.location.href);
  for (const name of OWNED_PARAMS) url.searchParams.delete(name);
  return url.pathname + url.search;
}

/**
 * GitHub's counterpart to DiscordProfileModal -- same shape (sync avatar +
 * display name after connecting), no email option: app/api/v3/auth/oauth/
 * [provider]/callback/route.ts deliberately never puts an email address in
 * a redirect URL (browser history, server logs, Referer headers), same
 * reasoning Discord's connect flow already follows.
 */
export function GithubProfileModal() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations("modals");

  // Mounted on every page, so its query string is reachable from any link. It
  // used to take the name and avatar from there, which made a crafted URL a
  // one-click rewrite of the victim's profile. The flag only says "go and
  // look": what is offered and what is saved both come from the stored row.
  //
  // The users row records no time for a GitHub link, so "connected just now"
  // is the marker the Link button leaves in this tab (see github-link-marker).
  // That also keeps this shut after a repo-access grant, which shares the flag
  // and has nothing to sync.
  const githubConnected = searchParams.get("github_connected") === "true";

  const [githubUsername, setGithubUsername] = useState<string | null>(null);
  const [githubAvatar, setGithubAvatar] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [syncAvatar, setSyncAvatar] = useState(true);
  const [syncName, setSyncName] = useState(true);

  const hasAnySelection = syncAvatar || syncName;

  useEffect(() => {
    if (!githubConnected || !githubLinkJustStarted()) return;
    let cancelled = false;
    fetch(`${API.ACCOUNT_GITHUB}?include=linked-profile`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const profile = d?.linkedProfile;
        if (cancelled || typeof profile?.name !== "string") return;
        setGithubUsername(profile.name);
        setGithubAvatar(
          typeof profile.avatarUrl === "string" ? profile.avatarUrl : null,
        );
        setOpen(true);
      })
      .catch(() => {
        // Optional prompt: without the profile there is nothing to offer.
      });
    return () => {
      cancelled = true;
    };
  }, [githubConnected]);

  const handleClose = () => {
    setOpen(false);
    clearGithubLinkMarker();
    router.replace(withoutOwnedParams());
  };

  const handleSync = async () => {
    if (!hasAnySelection) {
      handleClose();
      return;
    }

    setLoading(true);
    setError("");

    try {
      const res = await fetch(API.ACCOUNT_GITHUB, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ syncAvatar, syncName }),
      });

      if (!res.ok) {
        setError(t("syncFailed"));
        return;
      }

      // router.replace() is a React transition that has not committed when a
      // synchronous window.location.reload() runs on the same stack, so the
      // browser reloaded a URL still carrying the query parameters that open
      // this dialog. The sync succeeded and the "select what to sync" prompt
      // came straight back, forever; the only way out was Skip. Stripping the
      // parameters here and navigating to the cleaned URL does the reload and
      // the cleanup in one step, with nothing left to race.
      setOpen(false);
      clearGithubLinkMarker();
      window.location.replace(withoutOwnedParams());
    } catch {
      setError(t("syncFailed"));
    } finally {
      setLoading(false);
    }
  };

  if (!open || !githubUsername) {
    return null;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        // Escape and the backdrop go through here too; while the save is in
        // flight they must not close what the disabled buttons cannot.
        if (!isOpen && !loading) handleClose();
      }}
    >
      {/* The three-band shell, so the actions stay in a pinned footer: with
          the header, the 80px avatar and the sync rows, a short viewport used
          to push "Sync selected" / "Skip for now" past the height cap. */}
      <DialogContent variant="shell" size="sm">
        {/* The house card header. This was a full-bleed brand gradient with
            three absolutely positioned decorative white circles: nothing else
            in the product has a gradient header or a decorative blob, and the
            illustration doctrine is "the actual mechanism, rendered as itself".
            The brand colour stays on the glyph plate, one element.

            The title and the line under it are the Radix primitives, not a
            bare h2 and p: a DialogContent with no DialogTitle has no
            accessible name at all, which Radix logs as an error and a screen
            reader announces as an unnamed dialog. */}
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#24292e]">
              <FaGithub className="h-5 w-5 text-white" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <DialogTitle>
                {t("syncConnected", { provider: "GitHub" })}
              </DialogTitle>
              <DialogDescription>{t("syncLinked")}</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogBody className="overscroll-contain">
          <div className="flex justify-center">
            <div className="relative">
              <Avatar className="h-20 w-20 ring-2 ring-border">
                <AvatarImage
                  src={githubAvatar || undefined}
                  alt={githubUsername}
                />
                <AvatarFallback className="bg-[#24292e] text-white text-xl font-semibold">
                  {githubUsername?.charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div className="absolute -bottom-1 -right-1 h-6 w-6 rounded-full bg-[hsl(var(--success))] flex items-center justify-center ring-2 ring-background">
                <Check
                  className="h-3.5 w-3.5 text-[hsl(var(--success-foreground))]"
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>

          <div className="text-center mt-4 mb-5">
            <p className="text-lg font-semibold text-foreground">
              {githubUsername}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("syncSelect", { provider: "GitHub" })}
            </p>
          </div>

          {/* Sync options */}
          <div className="space-y-2">
            {/* Avatar option */}
            {githubAvatar && (
              <label
                className={cn(
                  "flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-all",
                  syncAvatar
                    ? "border-[#24292e] bg-[#24292e]/5"
                    : "border-border hover:border-muted-foreground/30 hover:bg-muted/30",
                )}
              >
                <Checkbox
                  checked={syncAvatar}
                  onCheckedChange={(checked) => setSyncAvatar(checked === true)}
                  aria-label={t("syncAvatarAria", { provider: "GitHub" })}
                  className="data-[state=checked]:bg-[#24292e] data-[state=checked]:border-[#24292e]"
                />
                <ImageIcon
                  className="h-4 w-4 text-muted-foreground shrink-0"
                  aria-hidden="true"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    {t("syncAvatarTitle")}
                  </p>
                  {/* Our own caption, so it wraps rather than clips: this row
                      already spends its width on a checkbox, an icon and an
                      avatar. */}
                  <p className="text-xs text-muted-foreground">
                    {t("syncAvatarCaption", { provider: "GitHub" })}
                  </p>
                </div>
                <Avatar className="h-8 w-8 shrink-0">
                  <AvatarImage src={githubAvatar} alt="" />
                </Avatar>
              </label>
            )}

            {/* Name option */}
            <label
              className={cn(
                "flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-all",
                syncName
                  ? "border-[#24292e] bg-[#24292e]/5"
                  : "border-border hover:border-muted-foreground/30 hover:bg-muted/30",
              )}
            >
              <Checkbox
                checked={syncName}
                onCheckedChange={(checked) => setSyncName(checked === true)}
                aria-label={t("syncNameAria", { provider: "GitHub" })}
                className="data-[state=checked]:bg-[#24292e] data-[state=checked]:border-[#24292e]"
              />
              <User
                className="h-4 w-4 text-muted-foreground shrink-0"
                aria-hidden="true"
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {t("syncNameTitle")}
                </p>
                <p className="text-xs text-muted-foreground truncate">
                  {githubUsername}
                </p>
              </div>
            </label>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg bg-destructive/10 border border-destructive/20 px-4 py-3 mt-4"
            >
              <p className="text-sm text-destructive">{error}</p>
            </div>
          )}
        </DialogBody>

        {/* The spinner and the tick were `absolute left-4` inside a full-width
            button. The footer band sizes its buttons to their content, so an
            absolutely positioned mark would sit on top of the label: they are
            inline now. */}
        <DialogFooter>
          <Button
            variant="ghost"
            onClick={handleClose}
            disabled={loading}
            className="text-muted-foreground hover:text-foreground"
          >
            {t("syncSkipForNow")}
          </Button>
          <Button
            onClick={handleSync}
            disabled={loading}
            className="gap-2 bg-[#24292e] hover:bg-[#2b3137] text-white font-medium"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t("syncSyncing")}
              </>
            ) : hasAnySelection ? (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                {t("syncSelected")}
              </>
            ) : (
              t("syncSkip")
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
