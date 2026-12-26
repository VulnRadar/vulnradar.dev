"use client";

import { useRef, useState } from "react";
import { EyeOff, Info, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StatusPill } from "@/components/admin/shared";
import { useConfirm } from "@/components/shared/use-confirm";
import {
  CHECK_OVERRIDE_MAX_DAYS,
  CHECK_OVERRIDE_REASON_MAX,
  type CheckOverrideAction,
} from "@/lib/scanner/check-override-limits";
import {
  clearCheckOverride,
  describeOverride,
  setCheckOverride,
  type CheckOverride,
} from "@/components/admin/features/engine-feedback-utils";

const DEFAULT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The pill on a check row: what an admin has done to it, until when. */
export function CheckOverrideBadge({
  override,
}: {
  override: CheckOverride | null;
}) {
  const t = useTranslations("adminContent.feedback");
  const fmt = useFormatters();
  if (!override) return null;
  return (
    <StatusPill
      tone={override.action === "suppress" ? "warn" : "info"}
      icon={override.action === "suppress" ? EyeOff : Info}
    >
      {describeOverride(override, t, fmt)}
    </StatusPill>
  );
}

interface Draft {
  reason: string;
  days: string;
}

function parseDays(days: string): number | null {
  const n = Number(days);
  return Number.isInteger(n) && n >= 1 && n <= CHECK_OVERRIDE_MAX_DAYS
    ? n
    : null;
}

/**
 * The reason and the length, inside the confirm dialog. It owns the typing and
 * reports each change up, because the dialog freezes its children when it
 * opens and the confirm handler needs the latest values.
 */
function OverrideForm({ onChange }: { onChange: (draft: Draft) => void }) {
  const t = useTranslations("adminContent.feedback");
  const fmt = useFormatters();
  const [reason, setReason] = useState("");
  const [days, setDays] = useState(String(DEFAULT_DAYS));
  const parsed = parseDays(days);
  // Fixed when the dialog opens: the end date is "from now", and a render must not read the clock.
  const [openedAt] = useState(() => Date.now());

  const update = (next: Draft) => {
    setReason(next.reason);
    setDays(next.days);
    onChange(next);
  };

  return (
    <div className="space-y-3 text-left">
      <div className="space-y-1.5">
        <Label htmlFor="check-override-reason">{t("override.reason")}</Label>
        <Textarea
          id="check-override-reason"
          value={reason}
          maxLength={CHECK_OVERRIDE_REASON_MAX}
          onChange={(e) => update({ reason: e.target.value, days })}
          placeholder={t("override.reasonPlaceholder")}
          autoFocus
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="check-override-days">
          {t("override.days", { max: CHECK_OVERRIDE_MAX_DAYS })}
        </Label>
        <Input
          id="check-override-days"
          type="number"
          inputMode="numeric"
          min={1}
          max={CHECK_OVERRIDE_MAX_DAYS}
          value={days}
          onChange={(e) => update({ reason, days: e.target.value })}
          className="w-28"
        />
        <p className="text-xs text-muted-foreground">
          {parsed
            ? t("override.endsOn", {
                date:
                  fmt.date(new Date(openedAt + parsed * DAY_MS)) ??
                  t("unknownDate"),
              })
            : t("override.daysHelp", { max: CHECK_OVERRIDE_MAX_DAYS })}
        </p>
      </div>
    </div>
  );
}

/**
 * Hide a check, show it as info, or clear that, for everyone on the instance.
 * Every path goes through useConfirm: nothing is sent until the admin has read
 * what it does and confirmed, and Cancel sends nothing. The server records
 * each set and clear in the audit log.
 */
export function CheckOverrideControls({
  checkId,
  title,
  override,
  canEdit,
  onChanged,
}: {
  checkId: string;
  title: string;
  override: CheckOverride | null;
  /** Only an admin may set or clear one; for other staff this is read-only. */
  canEdit: boolean;
  /** Called once the server has taken the change; the parent re-reads. */
  onChanged: (message: string) => void;
}) {
  const t = useTranslations("adminContent.feedback");
  const fmt = useFormatters();
  const { confirm, confirmDialog } = useConfirm();
  const draft = useRef<Draft>({ reason: "", days: String(DEFAULT_DAYS) });

  const askToSet = (action: CheckOverrideAction) => {
    draft.current = { reason: "", days: String(DEFAULT_DAYS) };
    const hide = action === "suppress";
    confirm({
      title: hide
        ? t("override.hideTitle", { title })
        : t("override.infoTitle", { title }),
      description: hide
        ? t("override.hideDescription")
        : t("override.infoDescription"),
      confirmLabel: hide ? t("override.hideCheck") : t("override.showAsInfo"),
      danger: hide,
      children: (
        <OverrideForm
          onChange={(next) => {
            draft.current = next;
          }}
        />
      ),
      onConfirm: async () => {
        const reason = draft.current.reason.trim();
        const days = parseDays(draft.current.days);
        if (!reason) throw new Error(t("override.reasonRequired"));
        if (!days) {
          throw new Error(
            t("override.daysInvalid", { max: CHECK_OVERRIDE_MAX_DAYS }),
          );
        }
        await setCheckOverride(
          { checkId, action, reason, expiresInDays: days },
          t("override.setFailed"),
        );
        onChanged(
          t(hide ? "override.hiddenToast" : "override.infoToast", {
            title,
            days,
          }),
        );
      },
    });
  };

  const askToClear = () =>
    confirm({
      title: t("override.clearTitle", { title }),
      description: t("override.clearDescription"),
      confirmLabel: t("override.clear"),
      onConfirm: async () => {
        await clearCheckOverride(checkId, t("override.clearFailed"));
        onChanged(t("override.cleared"));
      },
    });

  return (
    <div className="rounded-lg border border-border/50 bg-card/50 p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {t("override.heading")}
      </p>
      {override ? (
        <div className="mt-2 space-y-1 text-sm">
          <p className="font-medium text-foreground">
            {describeOverride(override, t, fmt)}
          </p>
          <p className="text-muted-foreground wrap-break-word">
            {override.reason}
          </p>
          <p className="text-xs text-muted-foreground">
            {override.setBy === null
              ? t("override.setByDeleted")
              : t("override.setBy", { name: override.setBy })}
          </p>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          {t("override.none")}
        </p>
      )}
      {canEdit && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5"
            onClick={() => askToSet("suppress")}
          >
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            {override ? t("override.replaceWithHide") : t("override.hideCheck")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5"
            onClick={() => askToSet("info")}
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
            {override
              ? t("override.replaceWithInfo")
              : t("override.showAsInfo")}
          </Button>
          {override && (
            <Button
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5"
              onClick={askToClear}
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              {t("override.clear")}
            </Button>
          )}
        </div>
      )}
      {confirmDialog}
    </div>
  );
}
