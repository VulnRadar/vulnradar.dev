"use client";

import React, { useState, useRef } from "react";
import { InfoHint } from "@/components/shared/info-hint";
import { LanguageSelect } from "@/components/shared/language-select";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { Pencil, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  API,
  APP_REPO,
  ROUTES,
  MAX_AVATAR_UPLOAD_BYTES,
} from "@/lib/config/client-constants";
import { refreshAuthCache } from "@/components/providers/auth-provider";
import { ProfileTours } from "@/components/shared/tour/profile-tours";
import { GettingStartedSwitch } from "@/components/dashboard/getting-started";
import type { ProfileTabProps, ProfileUser } from "../types";
import { useConfirm } from "@/components/shared/use-confirm";
import { EditDialog } from "@/components/shared/edit-dialog";
import { EmailStepUp, stepUpCanSave } from "@/components/shared/email-step-up";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { InlineAlert } from "@/components/shared/inline-alert";
import { focus } from "@/lib/ui/animations";
import {
  SettingRow,
  SettingsPanel,
  SettingsSection,
} from "@/components/profile/settings-layout";

interface ProfileGeneralTabProps extends ProfileTabProps {
  onAvatarCrop?: (croppedDataUrl: string) => void;
  onSetCropDialog?: (open: boolean, imageSrc: string | null) => void;
}

type DetailsUser = Pick<ProfileUser, "name" | "email" | "hasPassword">;

/**
 * What ProfileDetailsDialog holds while it is open. The current password is
 * here, in the dialog's own state, and nowhere else: it used to sit in the
 * page-wide pendingChanges, where the inline Cancel left it behind.
 */
export interface ProfileDetailsDraft {
  name: string;
  email: string;
  currentPassword: string;
  /**
   * An account with no password confirmed the email change with a mailed
   * code (EmailStepUp). The server holds the proof in a cookie; this only
   * decides when Save can be pressed.
   */
  stepUpDone: boolean;
}

export function profileDetailsDraftFrom(
  user: DetailsUser,
): ProfileDetailsDraft {
  return {
    name: user.name || "",
    email: user.email || "",
    currentPassword: "",
    stepUpDone: false,
  };
}

function nameChanged(draft: ProfileDetailsDraft, user: DetailsUser) {
  return draft.name !== (user.name || "");
}

function emailChanged(draft: ProfileDetailsDraft, user: DetailsUser) {
  return draft.email !== user.email;
}

/**
 * PATCH /auth/update refuses an address change without the current password.
 * An OAuth-only account has none to re-enter and confirms with a mailed code
 * instead (profileDetailsNeedsStepUp).
 */
export function profileDetailsNeedsPassword(
  draft: ProfileDetailsDraft,
  user: DetailsUser,
): boolean {
  return emailChanged(draft, user) && user.hasPassword !== false;
}

/**
 * The password-less half of the same rule: the route accepts that account's
 * email change only after the mailed step-up (lib/auth/reauth.ts).
 */
export function profileDetailsNeedsStepUp(
  draft: ProfileDetailsDraft,
  user: DetailsUser,
): boolean {
  return emailChanged(draft, user) && user.hasPassword === false;
}

/**
 * Putting the address back hides the password field and the step-up, so it
 * forgets the password and the confirmation too: changing it again starts the
 * step-up from its first screen, and Save has to wait for that one.
 */
export function withDetailsEmail(
  draft: ProfileDetailsDraft,
  email: string,
  user: DetailsUser,
): ProfileDetailsDraft {
  return {
    ...draft,
    email,
    currentPassword: email === user.email ? "" : draft.currentPassword,
    stepUpDone: email === user.email ? false : draft.stepUpDone,
  };
}

export function profileDetailsDirty(
  draft: ProfileDetailsDraft,
  user: DetailsUser,
): boolean {
  return nameChanged(draft, user) || emailChanged(draft, user);
}

export function profileDetailsCanSave(
  draft: ProfileDetailsDraft,
  user: DetailsUser,
  emailConfigured = true,
): boolean {
  if (!profileDetailsDirty(draft, user)) return false;
  if (emailChanged(draft, user) && draft.email.trim() === "") return false;
  if (profileDetailsNeedsPassword(draft, user) && draft.currentPassword === "")
    return false;
  if (
    profileDetailsNeedsStepUp(draft, user) &&
    !stepUpCanSave(emailConfigured, draft.stepUpDone)
  )
    return false;
  return true;
}

export type ProfileDetailsSaveResult =
  | { ok: true; message: string; pendingEmail?: string }
  | { ok: false; error: string };

async function patchProfile(
  body: Record<string, string>,
  fallback: string,
): Promise<
  { ok: true; data: Record<string, unknown> } | { ok: false; error: string }
> {
  try {
    const res = await fetch(API.AUTH.UPDATE, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    if (res.ok) return { ok: true, data };
    return {
      ok: false,
      error:
        typeof data.error === "string" && data.error ? data.error : fallback,
    };
  } catch {
    return { ok: false, error: fallback };
  }
}

/**
 * The dialog's Save. The name goes first, on its own, because it needs no
 * password and a refused email must not take a good rename down with it;
 * when that happens the message says the name went through, since the
 * dialog stays open showing both fields as typed.
 *
 * The password is sent exactly as typed, never trimmed (a password is
 * whatever its owner set, spaces included), and only in the request body.
 */
export async function saveProfileDetails(
  draft: ProfileDetailsDraft,
  user: DetailsUser,
  onUserPatch?: (patch: Partial<ProfileUser>) => void,
): Promise<ProfileDetailsSaveResult> {
  let nameSaved = false;
  if (nameChanged(draft, user)) {
    const result = await patchProfile(
      { name: draft.name },
      "Failed to update your name.",
    );
    if (!result.ok) return result;
    onUserPatch?.({ name: result.data.name as string | null });
    nameSaved = true;
  }

  let emailSaved = false;
  let pendingEmail: string | null = null;
  if (emailChanged(draft, user)) {
    const result = await patchProfile(
      { email: draft.email, currentPassword: draft.currentPassword },
      "Failed to update your email.",
    );
    if (!result.ok) {
      if (nameSaved) refreshAuthCache();
      return {
        ok: false,
        error: nameSaved
          ? `Your name was saved. The email address was not: ${result.error}`
          : result.error,
      };
    }
    // The route holds a new address as pending and answers with the one the
    // account still uses, so the tile keeps showing that one until the link
    // mailed to the new address is opened.
    if (typeof result.data.email === "string") {
      onUserPatch?.({ email: result.data.email });
    }
    if (typeof result.data.pendingEmail === "string") {
      pendingEmail = result.data.pendingEmail;
    } else {
      emailSaved = true;
    }
  }

  // name and email are part of MeResponse, so the nav and every other page
  // reading useAuth() need telling, not just this page's own copy.
  refreshAuthCache();
  if (pendingEmail) {
    // The route answers this the same whether or not another account holds
    // the address, so there is no taken-address case to show here.
    const finish = `We sent a confirmation link to ${pendingEmail}. Your email changes once you open it.`;
    return {
      ok: true,
      message: nameSaved ? `Your name was updated. ${finish}` : finish,
      pendingEmail,
    };
  }
  return {
    ok: true,
    message:
      nameSaved && emailSaved
        ? "Your name and email address were updated."
        : emailSaved
          ? "Your email address was updated."
          : "Your name was updated.",
  };
}

export function ProfileDetailsFields({
  draft,
  user,
  onChange,
  emailConfigured = true,
}: {
  draft: ProfileDetailsDraft;
  user: DetailsUser;
  onChange: (next: ProfileDetailsDraft) => void;
  /** False when the server cannot send mail (see EmailStepUp). */
  emailConfigured?: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="profile-details-name">Display name</Label>
        <Input
          id="profile-details-name"
          value={draft.name}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
          placeholder="Your display name"
          autoComplete="name"
          autoFocus
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="profile-details-email">Email address</Label>
        <Input
          id="profile-details-email"
          type="email"
          value={draft.email}
          onChange={(e) =>
            onChange(withDetailsEmail(draft, e.target.value, user))
          }
          placeholder="Your email address"
          autoComplete="email"
          required
        />
        {emailChanged(draft, user) && (
          <p className="text-xs text-muted-foreground">
            We email a link to the new address. Until you open it, you keep
            signing in and getting mail at {user.email}.
          </p>
        )}
      </div>
      {/* The address is the account's recovery route, so changing it is a
          sensitive change and the API requires the current password for one.
          Shown only while the address is actually being changed, and only for
          an account that has a password to re-enter, matching the condition
          the route applies. */}
      {profileDetailsNeedsPassword(draft, user) && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="profile-details-password">Current password</Label>
          <Input
            id="profile-details-password"
            type="password"
            value={draft.currentPassword}
            onChange={(e) =>
              onChange({ ...draft, currentPassword: e.target.value })
            }
            placeholder="Confirm it is you"
            autoComplete="current-password"
          />
          <p className="text-xs text-muted-foreground">
            Required to change the address your account recovers through.
          </p>
        </div>
      )}
      {profileDetailsNeedsStepUp(draft, user) && (
        <EmailStepUp
          idPrefix="profile-details-step-up"
          emailConfigured={emailConfigured}
          onReady={() => onChange({ ...draft, stepUpDone: true })}
        />
      )}
    </div>
  );
}

/**
 * Mounted only while open, so every opening starts from the saved account and
 * a typed password is gone with the dialog the moment it closes.
 */
export function ProfileDetailsDialog({
  user,
  onClose,
  onUserPatch,
  onSaved,
}: {
  user: DetailsUser;
  onClose: () => void;
  onUserPatch?: (patch: Partial<ProfileUser>) => void;
  /** `pendingEmail` is the address typed, while its link is unopened. */
  onSaved: (message: string, pendingEmail?: string) => void;
}) {
  const [draft, setDraft] = useState(() => profileDetailsDraftFrom(user));
  const { emailConfigured } = useClientConfig();
  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Edit personal details"
      description="Your display name and the email address you sign in and recover your account with."
      dirty={profileDetailsDirty(draft, user)}
      canSave={profileDetailsCanSave(draft, user, emailConfigured)}
      onSave={async () => {
        const result = await saveProfileDetails(draft, user, onUserPatch);
        if (!result.ok) return result.error;
        onSaved(result.message, result.pendingEmail);
        return null;
      }}
    >
      <ProfileDetailsFields
        draft={draft}
        user={user}
        onChange={setDraft}
        emailConfigured={emailConfigured}
      />
    </EditDialog>
  );
}

export function ProfileGeneralTab({
  user,
  setError,
  setSuccess,
  onTabChange,
  onUserPatch,
  onAvatarCrop,
  onSetCropDialog,
}: ProfileGeneralTabProps) {
  const t = useTranslations("language");
  const tCommon = useTranslations("common");
  const { confirm, confirmDialog } = useConfirm();
  const [editingDetails, setEditingDetails] = useState(false);
  // The address typed in the dialog, until its link is opened. Only this
  // page's own memory: the account does not report a waiting address, so
  // after a reload the confirmation email is what is left to say so.
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  function handleAvatarFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Please select an image file.");
      return;
    }
    if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
      setError(
        `Image must be under ${Math.floor(MAX_AVATAR_UPLOAD_BYTES / (1024 * 1024))}MB.`,
      );
      return;
    }
    setError(null);
    const isGif = file.type === "image/gif";
    if (isGif) {
      const reader = new FileReader();
      reader.onload = () => onAvatarCrop?.(reader.result as string);
      reader.readAsDataURL(file);
    } else {
      const reader = new FileReader();
      reader.onload = () => onSetCropDialog?.(true, reader.result as string);
      reader.readAsDataURL(file);
    }
    if (avatarInputRef.current) avatarInputRef.current.value = "";
  }

  async function handleRemoveAvatar() {
    setUploadingAvatar(true);
    setError(null);
    try {
      const res = await fetch(API.AUTH.UPDATE, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avatarUrl: "" }),
      });
      const data = await res.json();
      if (res.ok) {
        // avatarUrl is part of MeResponse -- the app-wide useAuth() cache
        // (nav avatar, etc.) needs telling too, not just this tab's own
        // display, same fix as handleCroppedAvatar in app/profile/page.tsx.
        refreshAuthCache();
        setSuccess("Profile picture removed.");
      } else {
        // Same fallback string as handleCroppedAvatar: a non-2xx body
        // without an `error` key otherwise left this silently doing
        // nothing, and a failed removal looked identical to a successful
        // one that just didn't repaint yet.
        setError(data.error || "Failed to remove profile picture.");
      }
    } catch {
      setError("Failed to remove profile picture.");
    } finally {
      setUploadingAvatar(false);
    }
  }

  const maxMb = Math.floor(MAX_AVATAR_UPLOAD_BYTES / (1024 * 1024));
  const initial =
    user?.name?.charAt(0)?.toUpperCase() ||
    user?.email?.charAt(0)?.toUpperCase() ||
    "?";
  const linkButton = `font-medium text-primary underline-offset-4 hover:underline rounded-sm ${focus.ring}`;

  return (
    <div className="flex flex-col gap-8">
      <SettingsSection
        title="Personal information"
        description="Manage your profile picture, name, and email"
        skeletonName="personal"
      >
        <SettingsPanel>
          <div className="flex items-start gap-4 px-4 py-4 sm:px-[18px]">
            <div className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-muted/40">
              {user?.avatarUrl ? (
                <Image
                  src={user.avatarUrl}
                  alt="Profile"
                  width={56}
                  height={56}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-lg font-semibold text-muted-foreground">
                  {initial}
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <Label
                htmlFor="avatar-upload"
                className="text-sm font-semibold text-foreground"
              >
                Profile picture
              </Label>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                JPG, PNG, or GIF. Max {maxMb}MB.
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 max-sm:h-11"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={uploadingAvatar}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  {uploadingAvatar ? "Uploading..." : "Upload"}
                </Button>
                {user?.avatarUrl && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive max-sm:h-11"
                    data-qa="remove-avatar"
                    onClick={() =>
                      confirm({
                        title: "Remove your profile picture?",
                        description:
                          "Your picture goes back to the default initials. We do not keep a copy, so putting it back means uploading the file again.",
                        confirmLabel: "Remove picture",
                        danger: true,
                        onConfirm: handleRemoveAvatar,
                      })
                    }
                    disabled={uploadingAvatar}
                  >
                    Remove picture
                  </Button>
                )}
              </div>
            </div>
            <input
              ref={avatarInputRef}
              id="avatar-upload"
              type="file"
              accept="image/*"
              onChange={handleAvatarFileSelect}
              className="hidden"
            />
          </div>

          {user?.badges && user.badges.length > 0 && (
            <div className="px-4 py-3.5 sm:px-[18px]">
              <p className="mb-1.5 text-[13px] text-muted-foreground">Badges</p>
              <div className="flex flex-wrap gap-1.5">
                {user.badges.map((badge) => (
                  <span
                    key={badge.id}
                    className="rounded-md border px-1.5 py-0.5 text-xs font-medium"
                    style={{
                      backgroundColor: `${badge.color}15`,
                      borderColor: `${badge.color}40`,
                      color: badge.color || undefined,
                    }}
                    title={badge.description || undefined}
                  >
                    {badge.display_name}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Read-only here. Edit opens ProfileDetailsDialog, which saves the
              name and email itself rather than through the save bar. */}
          <SettingRow
            title={
              <span className="text-[13px] font-normal text-muted-foreground">
                Display name
              </span>
            }
            description={
              <span className="block truncate text-sm font-semibold text-foreground">
                {user?.name || (
                  <span className="font-normal italic text-muted-foreground">
                    Not set
                  </span>
                )}
              </span>
            }
          />
          <SettingRow
            title={
              <span className="text-[13px] font-normal text-muted-foreground">
                Email address
              </span>
            }
            description={
              <span className="block break-all font-mono text-[13.5px] font-semibold text-foreground">
                {user?.email}
              </span>
            }
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 max-sm:h-11"
              data-qa="edit-details"
              data-primary-action
              onClick={() => setEditingDetails(true)}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              Edit name and email
            </Button>
          </SettingRow>
          {pendingEmail && (
            <div className="px-4 py-3.5 sm:px-[18px]">
              {/* Both addresses in full: the new one is what was just typed
                  (catches a typo), the old one is the account's own. */}
              <InlineAlert
                tone="warning"
                live="off"
                title="Confirm your new email."
              >
                We sent a link to {pendingEmail}. Until you open it you keep
                signing in with {user?.email}.
              </InlineAlert>
            </div>
          )}
        </SettingsPanel>
      </SettingsSection>

      <SettingsSection
        title={t("label")}
        description={t("description")}
        hint={
          <InfoHint label={tCommon("aboutLabel", { topic: t("hintTopic") })}>
            {t("appliesEverywhere")}
          </InfoHint>
        }
        skeletonName="language"
      >
        <SettingsPanel className="px-4 py-4 sm:px-[18px]">
          <div className="max-w-[280px]">
            <LanguageSelect className="shrink-0" />
          </div>
          {/* Translation is a thing readers are better at than we are, and
              the files are in the open repo, so the ask belongs where
              somebody has just noticed the problem. */}
          <p className="mt-3.5 border-t border-border/50 pt-3 text-xs leading-relaxed text-muted-foreground">
            {t.rich("help", {
              repo: (chunks) => (
                <a
                  href={`https://github.com/${APP_REPO}/tree/main/lib/i18n/messages`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline underline-offset-2 hover:text-primary/80"
                >
                  {chunks}
                </a>
              ),
              code: (chunks) => <code className="font-mono">{chunks}</code>,
              contact: (chunks) => (
                <a
                  href={ROUTES.CONTACT}
                  className="text-primary underline underline-offset-2 hover:text-primary/80"
                >
                  {chunks}
                </a>
              ),
            })}
          </p>
        </SettingsPanel>
      </SettingsSection>

      <SettingsSection
        title="Page tours"
        description={
          <>Short walkthroughs, one per page, that you start yourself</>
        }
        hint={
          <InfoHint label="About page tours">
            Each tour belongs to one page and points at what is on it. Replay
            takes you to that page and starts it there. What you have finished
            or skipped follows your account to other devices.
          </InfoHint>
        }
        skeletonName="tours"
      >
        <ProfileTours />
      </SettingsSection>

      <SettingsSection title="Getting started list" skeletonName="checklist">
        <GettingStartedSwitch />
      </SettingsSection>

      {/* A quiet pointer to the two settings people go looking for right
          after they land here, styled as text rather than another card grid. */}
      <p className="text-sm text-muted-foreground">
        Looking for something else? Password and two-step verification live
        under{" "}
        <button
          type="button"
          onClick={() => onTabChange("security")}
          className={linkButton}
        >
          Security
        </button>
        , and your Discord connection is under{" "}
        <button
          type="button"
          onClick={() => onTabChange("social")}
          className={linkButton}
        >
          Social
        </button>
        .
      </p>
      {confirmDialog}
      {editingDetails && user && (
        <ProfileDetailsDialog
          user={user}
          onClose={() => setEditingDetails(false)}
          onUserPatch={onUserPatch}
          onSaved={(message, pending) => {
            setError(null);
            setSuccess(message);
            setPendingEmail(pending ?? null);
          }}
        />
      )}
    </div>
  );
}
