"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { InlineAlert } from "@/components/shared/inline-alert";
import { EditDialog } from "@/components/shared/edit-dialog";
import {
  fetchShares,
  planShareOps,
  remainingStaged,
  runShareOps,
  sendShareOp,
  shareFailureMessage,
  shareLabel,
  type ShareLists,
  type ShareRunResult,
} from "@/components/support/ticket-dialog-logic";

type ShareLoad =
  | { status: "loading" }
  | { status: "error"; message: string }
  | ({ status: "ready" } & ShareLists);

/** The staged ids that still name a row in the lists. */
export function keepListedStage(
  staged: { added: ReadonlySet<number>; removed: ReadonlySet<number> },
  lists: ShareLists,
): { added: Set<number>; removed: Set<number> } {
  const eligible = new Set(lists.eligible.map((e) => e.userId));
  const shared = new Set(lists.shares.map((s) => s.userId));
  return {
    added: new Set([...staged.added].filter((id) => eligible.has(id))),
    removed: new Set([...staged.removed].filter((id) => shared.has(id))),
  };
}

/**
 * Names the skipped adds whose person dropped out of the lists, which the
 * failure message only counted. The op that failed is already named there.
 * Someone the reloaded lists show as shared (from another tab, say) left the
 * eligible list for that reason, not because they left the team.
 */
export function droppedShareSentence(
  run: ShareRunResult,
  kept: { added: ReadonlySet<number> },
  lists: ShareLists,
): string | null {
  const shared = new Set(lists.shares.map((s) => s.userId));
  const gone = run.skipped.filter(
    (op) =>
      op.kind === "add" && !kept.added.has(op.userId) && !shared.has(op.userId),
  );
  if (gone.length === 0) return null;
  const who = gone.map((op) => op.label).join(", ");
  return `Not shared with ${who}, who ${gone.length === 1 ? "is" : "are"} no longer on your team.`;
}

/**
 * Who can see a ticket. Add and Remove are staged here and sent together by
 * Save, which is also the confirmation that taking someone's access away
 * asks for: nothing happens until it is pressed.
 */
export function ShareTicketDialog({
  ticketId,
  onClose,
}: {
  ticketId: number;
  onClose: () => void;
}) {
  const [load, setLoad] = useState<ShareLoad>({ status: "loading" });
  const [added, setAdded] = useState<ReadonlySet<number>>(new Set());
  const [removed, setRemoved] = useState<ReadonlySet<number>>(new Set());

  const loadLists = useCallback(async () => {
    const result = await fetchShares(ticketId);
    setLoad(
      result.ok
        ? { status: "ready", shares: result.shares, eligible: result.eligible }
        : { status: "error", message: result.error },
    );
  }, [ticketId]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-open: setState runs only in loadLists' async continuation
    void loadLists();
  }, [loadLists]);

  const toggle = (
    set: ReadonlySet<number>,
    setter: (next: ReadonlySet<number>) => void,
    userId: number,
  ) => {
    const next = new Set(set);
    if (next.has(userId)) next.delete(userId);
    else next.add(userId);
    setter(next);
  };

  const staged = added.size + removed.size;

  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      size="md"
      title="Who can see this ticket"
      saveLabel="Save sharing"
      dirty={staged > 0}
      canSave={load.status === "ready" && staged > 0}
      onSave={async () => {
        if (load.status !== "ready") return;
        const ops = planShareOps(load, added, removed);
        const run = await runShareOps(ops, (op) => sendShareOp(ticketId, op));
        const message = shareFailureMessage(run);
        if (message === null) return;
        const left = remainingStaged(run);
        const fresh = await fetchShares(ticketId);
        if (!fresh.ok) {
          setAdded(left.added);
          setRemoved(left.removed);
          setLoad({ status: "error", message: fresh.error });
          return message;
        }
        setLoad({
          status: "ready",
          shares: fresh.shares,
          eligible: fresh.eligible,
        });
        // A stage for someone the reloaded lists no longer show has no row to
        // undo it from, and planShareOps skips it, so the next Save sent
        // nothing and closed as if it had saved.
        const kept = keepListedStage(left, fresh);
        setAdded(kept.added);
        setRemoved(kept.removed);
        const dropped = droppedShareSentence(run, kept, fresh);
        return dropped ? `${message} ${dropped}` : message;
      }}
    >
      {load.status === "loading" && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading...
        </p>
      )}
      {load.status === "error" && (
        <div className="space-y-3">
          <InlineAlert tone="error">{load.message}</InlineAlert>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 px-3 text-xs"
            onClick={() => {
              setLoad({ status: "loading" });
              void loadLists();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Try again
          </Button>
        </div>
      )}
      {load.status === "ready" && (
        <ShareTicketFields
          lists={load}
          added={added}
          removed={removed}
          onToggleAdd={(id) => toggle(added, setAdded, id)}
          onToggleRemove={(id) => toggle(removed, setRemoved, id)}
        />
      )}
    </EditDialog>
  );
}

export function ShareTicketFields({
  lists,
  added,
  removed,
  onToggleAdd,
  onToggleRemove,
}: {
  lists: ShareLists;
  added: ReadonlySet<number>;
  removed: ReadonlySet<number>;
  onToggleAdd: (userId: number) => void;
  onToggleRemove: (userId: number) => void;
}) {
  const { shares, eligible } = lists;
  return (
    <div className="space-y-5">
      {shares.length > 0 && (
        <section aria-labelledby="share-current">
          <h3
            id="share-current"
            className="mb-1 text-xs font-medium text-muted-foreground"
          >
            Can see this ticket
          </h3>
          <ul className="divide-y divide-border/40">
            {shares.map((s) => {
              const pressed = removed.has(s.userId);
              return (
                <li
                  key={s.userId}
                  className="flex min-h-8 items-center justify-between gap-3 py-1.5"
                >
                  <span
                    className={cn(
                      "min-w-0 truncate text-sm",
                      pressed
                        ? "text-muted-foreground line-through"
                        : "text-foreground",
                    )}
                  >
                    {shareLabel(s)}
                  </span>
                  <Button
                    type="button"
                    variant={pressed ? "destructive" : "outline"}
                    size="sm"
                    className="h-8 shrink-0 px-2.5 text-xs"
                    aria-pressed={pressed}
                    aria-label={`Remove ${shareLabel(s)}`}
                    onClick={() => onToggleRemove(s.userId)}
                  >
                    Remove
                  </Button>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            A teammate you remove can no longer see or reply to this ticket.
          </p>
        </section>
      )}
      {eligible.length > 0 ? (
        <section aria-labelledby="share-eligible">
          <h3
            id="share-eligible"
            className="mb-1 text-xs font-medium text-muted-foreground"
          >
            Share with a teammate
          </h3>
          <ul className="divide-y divide-border/40">
            {eligible.map((u) => {
              const pressed = added.has(u.userId);
              return (
                <li
                  key={u.userId}
                  className="flex min-h-8 items-center justify-between gap-3 py-1.5"
                >
                  <span className="min-w-0 truncate text-sm text-foreground">
                    {shareLabel(u)}
                  </span>
                  <Button
                    type="button"
                    variant={pressed ? "default" : "outline"}
                    size="sm"
                    className="h-8 shrink-0 gap-1 px-2.5 text-xs"
                    aria-pressed={pressed}
                    aria-label={`Add ${shareLabel(u)}`}
                    onClick={() => onToggleAdd(u.userId)}
                  >
                    {pressed && (
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Add
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">
          {shares.length > 0
            ? "Everyone on your team already has access."
            : "No teammates to share with yet. Add people to a team first."}
        </p>
      )}
    </div>
  );
}
