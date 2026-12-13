"use client";

import { useState } from "react";
import { EditDialog } from "@/components/shared/edit-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pluralize } from "@/lib/ui/plural";
import { TAG_INPUT_MAX_LENGTH } from "./scan-tags";

/**
 * One tag for every ticked scan. Mounted only while open, so each opening
 * starts empty. The save resolves to the reason when no scan took the tag,
 * which the dialog shows without closing.
 */
export function HistoryBulkTagDialog({
  count,
  onSave,
  onClose,
}: {
  count: number;
  onSave: (tag: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [tag, setTag] = useState("");
  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Add a tag"
      description={`The tag goes on the ${pluralize(count, "scan")} you ticked. Scans that already have it are left as they are.`}
      size="sm"
      dirty={tag.trim() !== ""}
      canSave={tag.trim() !== ""}
      saveLabel="Add tag"
      onSave={() => onSave(tag.trim())}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor="bulk-tag">Tag</Label>
        <Input
          id="bulk-tag"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          maxLength={TAG_INPUT_MAX_LENGTH}
          placeholder="pci-scope"
          autoComplete="off"
          autoFocus
        />
      </div>
    </EditDialog>
  );
}
