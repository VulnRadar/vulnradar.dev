"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/shared/use-confirm";
import { API } from "@/lib/config/client-constants";
import { researchRequest } from "./api";
import { EditCheckDialog } from "./edit-check-dialog";
import { ExportDialog } from "./export-dialog";
import { gateSummary } from "./format";
import type { CheckAction, CheckView, EditFields } from "./types";

function GateLines({ check }: { check: CheckView }) {
  const t = useTranslations("adminContent.research");
  const gate = gateSummary(check.gate, check.gateCurrent, t);
  return (
    <div className="space-y-1 text-sm">
      <p className="font-medium text-foreground">{gate.label}</p>
      {gate.lines.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
          {gate.lines.map((line) => (
            <li key={line} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const BUTTON = "h-9 px-3";

/**
 * What a person can do with one row, by status. Approve, Enable, Reject and
 * Delete ask first; Disable is a switch that flips back and does not. Edit and
 * Propose upstream open dialogs. Every outcome the server refuses (409 stale,
 * 422 gate) is thrown into the dialog that asked, which stays open with it.
 */
export function CheckActions({
  check,
  onChanged,
}: {
  check: CheckView;
  onChanged: () => void | Promise<void>;
}) {
  const t = useTranslations("adminContent.research");
  const tCommon = useTranslations("adminShell.common");
  const { confirm, confirmDialog } = useConfirm();
  const [editing, setEditing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const title = check.definition.title;

  // A refused change is reloaded too, so the row shows the status it really has.
  async function patch(body: { action: CheckAction } | { edit: EditFields }) {
    try {
      await researchRequest(
        API.ADMIN_CHECK_RESEARCH_CHECK(check.id),
        { method: "PATCH", body },
        t("actions.changeFailed"),
        t,
      );
    } catch (err) {
      void onChanged();
      throw err;
    }
    await onChanged();
  }

  const act = (action: CheckAction) => patch({ action });

  // An update or retire proposal is applied to the check it names the moment
  // it is approved, so what the dialog says it does must name that check.
  const target = String(check.targetCheckId);
  const approvalEffect =
    check.proposal === "update"
      ? t("actions.approveUpdate", { id: target })
      : check.proposal === "retire"
        ? t("actions.approveRetire", { id: target })
        : t("actions.approveNew", { title });

  const approve = () =>
    confirm({
      title: t("actions.approveTitle"),
      description: approvalEffect,
      confirmLabel: t("actions.approve"),
      children: <GateLines check={check} />,
      onConfirm: () => act("approve"),
    });

  const enable = () =>
    confirm({
      title: t("actions.enableTitle"),
      description: t("actions.enableBody"),
      confirmLabel: t("actions.enableCheck"),
      children: <GateLines check={check} />,
      onConfirm: () => act("enable"),
    });

  const reject = () =>
    confirm({
      title:
        check.proposal === "upstream"
          ? t("actions.dismissTitle")
          : t("actions.rejectTitle"),
      description:
        check.proposal === "upstream"
          ? t("actions.dismissBody")
          : t("actions.rejectBody"),
      confirmLabel:
        check.proposal === "upstream"
          ? t("actions.dismiss")
          : t("actions.rejectDraft"),
      danger: true,
      onConfirm: () => act("reject"),
    });

  const remove = () =>
    confirm({
      title: t("actions.deleteTitle"),
      description: t("actions.deleteBody"),
      confirmLabel: t("actions.deleteCheck"),
      danger: true,
      onConfirm: async () => {
        try {
          await researchRequest(
            API.ADMIN_CHECK_RESEARCH_CHECK(check.id),
            { method: "DELETE" },
            t("actions.notDeleted"),
            t,
          );
        } catch (err) {
          void onChanged();
          throw err;
        }
        await onChanged();
      },
    });

  async function flip(next: boolean) {
    if (next) {
      enable();
      return;
    }
    setSwitchError(null);
    try {
      await act("disable");
    } catch (err) {
      setSwitchError(
        err instanceof Error ? err.message : t("actions.notDisabled"),
      );
    }
  }

  const { status, proposal } = check;
  const buttons: React.ReactNode[] = [];
  const btn = (
    key: string,
    label: string,
    onClick: () => void,
    variant: "default" | "outline" | "ghost" = "outline",
  ) =>
    buttons.push(
      <Button
        key={key}
        type="button"
        size="sm"
        variant={variant}
        className={BUTTON}
        onClick={onClick}
      >
        {label}
      </Button>,
    );

  if (proposal === "upstream") {
    btn("export", t("actions.upstream"), () => setExporting(true), "default");
    if (status === "draft") btn("reject", t("actions.dismiss"), reject);
  } else if (status === "draft") {
    btn("approve", t("actions.approve"), approve, "default");
    btn("edit", tCommon("edit"), () => setEditing(true));
    btn("reject", t("actions.reject"), reject);
  } else if (status === "approved") {
    btn("enable", t("actions.enable"), enable, "default");
    btn("edit", tCommon("edit"), () => setEditing(true));
    btn("export", t("actions.upstream"), () => setExporting(true));
    btn("delete", tCommon("delete"), remove);
  } else if (status === "enabled" || status === "disabled") {
    if (status === "enabled") {
      btn("export", t("actions.upstream"), () => setExporting(true));
    }
    btn("delete", tCommon("delete"), remove);
  } else if (status === "needs_review") {
    // Edit would need the definition to parse again, which is what failed.
    btn("delete", tCommon("delete"), remove);
  } else if (status === "superseded") {
    btn("delete", tCommon("delete"), remove);
  }

  const hasSwitch =
    proposal !== "upstream" && (status === "enabled" || status === "disabled");

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {hasSwitch && (
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <Switch
              checked={status === "enabled"}
              onCheckedChange={(next) => void flip(next)}
              aria-label={t("actions.enabledSwitch", { title })}
            />
            <span>{t(`checkStatus.${status}`)}</span>
          </label>
        )}
        {buttons}
      </div>
      {switchError && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {switchError}
        </p>
      )}
      {confirmDialog}
      {editing && (
        <EditCheckDialog
          check={check}
          onClose={() => setEditing(false)}
          onSave={(fields) => patch({ edit: fields })}
        />
      )}
      {exporting && (
        <ExportDialog check={check} onClose={() => setExporting(false)} />
      )}
    </>
  );
}
