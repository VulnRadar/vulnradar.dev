"use client";

import { useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ImageCropDialog } from "@/components/modals/image-crop-dialog";
import { API, MAX_AVATAR_UPLOAD_BYTES } from "@/lib/config/client-constants";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import { TeamAvatar } from "./team-avatar";
import { type Team } from "./teams-types";
import { useConfirm } from "@/components/shared/use-confirm";

const MAX_MB = Math.floor(MAX_AVATAR_UPLOAD_BYTES / (1024 * 1024));

/**
 * Set or clear a team's picture: the "Change picture" link under the team's
 * name, and the Team picture dialog it opens (team-picture.html).
 *
 * The steps underneath are the profile picture's: pick a file, crop it in
 * ImageCropDialog (which hands back a 256x256 PNG data URL), and PATCH that
 * URL, where lib/uploads/avatar.ts validates it and the bytes go into Postgres.
 * The crop is the save, so the dialog's footer only closes it.
 *
 * Rendered only for a member who holds "manage_team": the caller decides that
 * and the API enforces it, so a hand-built request gains nothing.
 */
export function TeamAvatarPicker({
  team,
  onChange,
  onError,
}: {
  team: Team;
  /** The new /api/v3/teams/avatar/<id> URL, or null when it was cleared. */
  onChange: (avatarUrl: string | null) => void;
  onError: (message: string) => void;
}) {
  const t = useTranslations("teams");
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { confirm, confirmDialog } = useConfirm();

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Reset first, so picking the SAME file again after an error still fires a
    // change event.
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      onError(t("pictureNotImage"));
      return;
    }
    if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
      onError(t("pictureTooBig", { max: MAX_MB }));
      return;
    }
    const reader = new FileReader();
    // The crop dialog takes over from here; one dialog on screen at a time.
    reader.onload = () => {
      setOpen(false);
      setCropSrc(reader.result as string);
    };
    reader.onerror = () => onError(t("pictureUnreadable"));
    reader.readAsDataURL(file);
  }

  async function save(avatarUrl: string) {
    setSaving(true);
    try {
      const res = await fetch(API.TEAMS, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId: team.id, avatarUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(data.error || t("pictureSaveFailed"));
        return;
      }
      onChange(data.avatarUrl ?? null);
      setCropSrc(null);
    } catch {
      onError(t("pictureUnreachable"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-qa="team-picture"
        disabled={saving}
        className={cn(
          // 24px tall: an inline text control under the name, at the SC 2.5.8
          // floor rather than a 44px button that would push the header apart.
          "-my-0.5 inline-flex min-h-6 w-fit items-center gap-1.5 rounded-sm text-xs font-medium text-primary hover:underline disabled:opacity-60",
          focus.ring,
        )}
      >
        {saving && (
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        )}
        {team.avatar_url ? t("changePicture") : t("addPicture")}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{t("pictureTitle")}</DialogTitle>
            <DialogDescription>
              {t("pictureDescription", { max: MAX_MB })}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-3.5">
            <TeamAvatar
              name={team.name}
              avatarUrl={team.avatar_url}
              size={56}
              className="border border-border"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-11 gap-1.5 sm:h-8"
                onClick={() => fileRef.current?.click()}
                disabled={saving}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                {t("upload")}
              </Button>
              {team.avatar_url && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-11 text-destructive hover:text-destructive sm:h-8"
                  onClick={() => {
                    setOpen(false);
                    confirm({
                      title: t("removePictureTitle"),
                      description: t("removePictureDescription"),
                      confirmLabel: t("removePictureConfirm"),
                      danger: true,
                      onConfirm: () => save(""),
                    });
                  }}
                  disabled={saving}
                >
                  {t("remove")}
                </Button>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              data-primary-action
              onClick={() => setOpen(false)}
            >
              {t("close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        onChange={handleFileSelect}
        className="hidden"
      />

      <ImageCropDialog
        open={cropSrc !== null}
        imageSrc={cropSrc}
        saving={saving}
        onClose={() => setCropSrc(null)}
        onCrop={save}
      />
      {confirmDialog}
    </>
  );
}
