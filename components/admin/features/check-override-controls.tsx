"use client";

import { useRef, useState } from "react";
import { EyeOff, Info, Undo2 } from "lucide-react";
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
import { formatDate } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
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
  if (!override) return null;
  return (
    <StatusPill
      tone={override.action === "suppress" ? "warn" : "info"}
      icon={override.action === "suppress" ? EyeOff : Info}
    >
      {describeOverride(override)}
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
        <Label htmlFor="check-override-reason">Reason</Label>
        <Textarea
          id="check-override-reason"
          value={reason}
          maxLength={CHECK_OVERRIDE_REASON_MAX}
          onChange={(e) => update({ reason: e.target.value, days })}
          placeholder="Why this check is being overridden. It goes in the audit log."
          autoFocus
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="check-override-days">
          Days (1 to {CHECK_OVERRIDE_MAX_DAYS})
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
            ? `Ends on ${formatDate(new Date(openedAt + parsed * DAY_MS))}.`
            : `Enter a whole number from 1 to ${CHECK_OVERRIDE_MAX_DAYS}. An override never lasts longer.`}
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
  const { confirm, confirmDialog } = useConfirm();
  const draft = useRef<Draft>({ reason: "", days: String(DEFAULT_DAYS) });

  const askToSet = (action: CheckOverrideAction) => {
    draft.current = { reason: "", days: String(DEFAULT_DAYS) };
    const hide = action === "suppress";
    confirm({
      title: hide
        ? `Hide "${title}" for everyone?`
        : `Show "${title}" as info?`,
      description: hide
        ? "Its findings are hidden from scan results for every user of this instance until the date below, then come back. Nothing is deleted, and scans already stored keep what they found. A scan compared with one made under a different override does not call that check's findings new, escalated or fixed, so nothing is emailed when the override starts or ends."
        : "Its findings stay in scan results but are shown as info for every user of this instance until the date below, then go back to their usual severity. Scans already stored keep what they found. A scan compared with one made under a different override does not call that check's findings new, escalated or fixed, so nothing is emailed when the override starts or ends.",
      confirmLabel: hide ? "Hide check" : "Show as info",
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
        if (!reason)
          throw new Error("Give a reason. It goes in the audit log.");
        if (!days) {
          throw new Error(
            `Days must be a whole number from 1 to ${CHECK_OVERRIDE_MAX_DAYS}.`,
          );
        }
        await setCheckOverride({
          checkId,
          action,
          reason,
          expiresInDays: days,
        });
        onChanged(
          hide
            ? `"${title}" is hidden for everyone for ${pluralize(days, "day")}.`
            : `"${title}" is shown as info for everyone for ${pluralize(days, "day")}.`,
        );
      },
    });
  };

  const askToClear = () =>
    confirm({
      title: `Clear the override on "${title}"?`,
      description:
        "Its findings go back to being reported as the engine grades them, for every user of this instance, from the next scan. That scan does not report them as new, so no regression email or webhook is sent for them.",
      confirmLabel: "Clear override",
      onConfirm: async () => {
        await clearCheckOverride(checkId);
        onChanged("Override cleared.");
      },
    });

  return (
    <div className="rounded-lg border border-border/50 bg-card/50 p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Admin override
      </p>
      {override ? (
        <div className="mt-2 space-y-1 text-sm">
          <p className="font-medium text-foreground">
            {describeOverride(override)}
          </p>
          <p className="text-muted-foreground wrap-break-word">
            {override.reason}
          </p>
          <p className="text-xs text-muted-foreground">
            Set by {override.setBy ?? "an account that was deleted"}
          </p>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          None. This check's findings show as the engine grades them. An
          override applies to everyone on this instance, always ends on a date,
          and nothing sets one automatically.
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
            {override ? "Replace with hide" : "Hide check"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5"
            onClick={() => askToSet("info")}
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
            {override ? "Replace with info" : "Show as info"}
          </Button>
          {override && (
            <Button
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5"
              onClick={askToClear}
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear override
            </Button>
          )}
        </div>
      )}
      {confirmDialog}
    </div>
  );
}
