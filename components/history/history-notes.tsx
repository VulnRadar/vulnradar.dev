"use client";

import { useId, useState } from "react";
import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EditDialog } from "@/components/shared/edit-dialog";

/** Same cap the PATCH route and the old inline textarea enforced. */
export const NOTES_MAX_LENGTH = 2000;

/** Resolves to null when the note saved, or to the message the dialog shows
 *  while it stays open with the draft in it. `kept` is the sentence that
 *  tells the reader their text is still there (history.notesKept). */
export async function saveNotesDraft(
  onSave: (notes: string) => Promise<string | null>,
  draft: string,
  kept: string,
): Promise<string | null> {
  const error = await onSave(draft);
  return error ? `${error} ${kept}` : null;
}

interface HistoryNotesProps {
  notes: string;
  isOwner: boolean;
  /** Resolves to the server error on failure, or null when the note saved.
   *  A void return used to make a failed PATCH indistinguishable from a
   *  successful one: the editor closed either way and the text was gone. */
  onSave: (notes: string) => Promise<string | null>;
}

export function HistoryNotes({ notes, isOwner, onSave }: HistoryNotesProps) {
  const th = useTranslations("history");
  // The card renders the prop, never a copy of it. The copy this replaced was
  // seeded once and never re-synced, so the card could go on showing a note
  // the scan no longer had.
  const [editing, setEditing] = useState(false);

  return (
    <section aria-label={th("notesHeading")} className="px-4 py-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {th("notesHeading")}
        </h2>
        {isOwner && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setEditing(true)}
            className="h-11 sm:h-7 text-xs gap-1.5 text-muted-foreground"
          >
            <Pencil className="h-3 w-3" />
            {notes ? th("notesEdit") : th("notesAdd")}
          </Button>
        )}
      </div>

      {notes ? (
        <p className="text-sm text-muted-foreground whitespace-pre-wrap">
          {notes}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground/60 italic">
          {isOwner ? th("notesEmptyOwner") : th("notesEmptyViewer")}
        </p>
      )}

      {editing && isOwner && (
        <NotesDialog
          notes={notes}
          onSave={onSave}
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  );
}

/**
 * Mounted only while open, so the draft is seeded from the saved note on every
 * opening and a refetch of the scan cannot reset it mid-edit. An empty note is
 * a valid save: it is how a note is cleared.
 */
export function NotesDialog({
  notes,
  onSave,
  onClose,
}: {
  notes: string;
  onSave: (notes: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const th = useTranslations("history");
  const [draft, setDraft] = useState(notes);
  const fieldId = useId();

  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={th("notesDialogTitle")}
      saveLabel={th("notesSave")}
      size="md"
      dirty={draft !== notes}
      onSave={() => saveNotesDraft(onSave, draft, th("notesKept"))}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={fieldId}>{th("notesField")}</Label>
        <Textarea
          id={fieldId}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={th("notesPlaceholder")}
          maxLength={NOTES_MAX_LENGTH}
          autoFocus
          className="min-h-[140px] resize-y"
        />
      </div>
    </EditDialog>
  );
}
