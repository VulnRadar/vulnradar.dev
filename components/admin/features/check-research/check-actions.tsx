"use client";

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
  const gate = gateSummary(check.gate, check.gateCurrent);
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
        "The change did not go through.",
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
  const approvalEffect =
    check.proposal === "update"
      ? `Approving replaces ${check.targetCheckId} on this server with this version at once.`
      : check.proposal === "retire"
        ? `Approving turns ${check.targetCheckId} off at once.`
        : `${title} can then be enabled. Approving does not change any scan yet.`;

  const approve = () =>
    confirm({
      title: "Approve this draft?",
      description: approvalEffect,
      confirmLabel: "Approve",
      children: <GateLines check={check} />,
      onConfirm: () => act("approve"),
    });

  const enable = () =>
    confirm({
      title: "Enable this check?",
      description:
        "Findings from this check will appear in every scan on this server.",
      confirmLabel: "Enable check",
      children: <GateLines check={check} />,
      onConfirm: () => act("enable"),
    });

  const reject = () =>
    confirm({
      title:
        check.proposal === "upstream"
          ? "Dismiss this proposal?"
          : "Reject this draft?",
      description:
        check.proposal === "upstream"
          ? "It leaves the list. It comes back only if a later run proposes it again."
          : "It leaves the list. To get it back, draft it again from the advisory.",
      confirmLabel: check.proposal === "upstream" ? "Dismiss" : "Reject draft",
      danger: true,
      onConfirm: () => act("reject"),
    });

  const remove = () =>
    confirm({
      title: "Delete this check?",
      description:
        "It stops reporting at once and cannot be restored. The audit log keeps what was done to it.",
      confirmLabel: "Delete check",
      danger: true,
      onConfirm: async () => {
        try {
          await researchRequest(
            API.ADMIN_CHECK_RESEARCH_CHECK(check.id),
            { method: "DELETE" },
            "The check was not deleted.",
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
      setSwitchError(err instanceof Error ? err.message : "Not disabled.");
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
    btn("export", "Propose upstream", () => setExporting(true), "default");
    if (status === "draft") btn("reject", "Dismiss", reject);
  } else if (status === "draft") {
    btn("approve", "Approve", approve, "default");
    btn("edit", "Edit", () => setEditing(true));
    btn("reject", "Reject", reject);
  } else if (status === "approved") {
    btn("enable", "Enable", enable, "default");
    btn("edit", "Edit", () => setEditing(true));
    btn("export", "Propose upstream", () => setExporting(true));
    btn("delete", "Delete", remove);
  } else if (status === "enabled" || status === "disabled") {
    if (status === "enabled") {
      btn("export", "Propose upstream", () => setExporting(true));
    }
    btn("delete", "Delete", remove);
  } else if (status === "needs_review") {
    // Edit would need the definition to parse again, which is what failed.
    btn("delete", "Delete", remove);
  } else if (status === "superseded") {
    btn("delete", "Delete", remove);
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
              aria-label={`Enabled: ${title}`}
            />
            <span>{status === "enabled" ? "Enabled" : "Disabled"}</span>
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
