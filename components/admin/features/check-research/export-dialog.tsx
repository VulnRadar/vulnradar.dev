"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DIALOG_FOOTER_BUTTON } from "@/components/shared/confirm-dialog";
import {
  CopiedAnnouncement,
  useCopyFeedback,
} from "@/components/shared/copy-feedback";
import { InlineAlert } from "@/components/shared/inline-alert";
import { API } from "@/lib/config/client-constants";
import { researchRequest } from "./api";
import type { CheckView, ExportView } from "./types";

function Block({
  id,
  title,
  text,
  noun,
  copied,
  onCopy,
}: {
  id: string;
  title: string;
  text: string;
  noun: string;
  copied: string | null;
  onCopy: (text: string, key: string) => void;
}) {
  const done = copied === id;
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold tracking-tight text-foreground">
          {title}
        </h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 shrink-0 gap-2 px-3"
          onClick={() => onCopy(text, id)}
        >
          {done ? (
            <Check aria-hidden="true" className="h-4 w-4" />
          ) : (
            <Copy aria-hidden="true" className="h-4 w-4" />
          )}
          {done ? "Copied" : `Copy ${noun}`}
        </Button>
      </div>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border/50 bg-muted/30 p-3 font-mono text-xs leading-relaxed">
        {text}
      </pre>
    </section>
  );
}

/**
 * Propose upstream: text the admin copies into a pull request of their own.
 * The app never opens that pull request, runs git or visits GitHub.
 */
export function ExportDialog({
  check,
  onClose,
}: {
  check: CheckView;
  onClose: () => void;
}) {
  const [data, setData] = useState<ExportView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { copied, copy } = useCopyFeedback();

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const next = await researchRequest<ExportView>(
          API.ADMIN_CHECK_RESEARCH_CHECK_EXPORT(check.id),
          undefined,
          "The export could not be built.",
        );
        if (live) setData(next);
      } catch (err) {
        if (live) {
          setError(
            err instanceof Error
              ? err.message
              : "The export could not be built.",
          );
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [check.id]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent variant="shell" size="lg">
        <DialogHeader>
          <DialogTitle>Propose upstream</DialogTitle>
          <DialogDescription>{check.definition.title}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-6">
          <InlineAlert tone="info" live="off">
            VulnRadar does not open the pull request for you. Copy these three
            blocks and open it yourself.
          </InlineAlert>
          {error && <InlineAlert tone="error">{error}</InlineAlert>}
          {!data && !error && (
            <p
              role="status"
              className="flex items-center gap-2 text-sm text-muted-foreground"
            >
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              Building the export
            </p>
          )}
          {data && (
            <>
              <Block
                id="entry"
                title="The pack entry"
                noun="entry"
                text={data.packEntry}
                copied={copied}
                onCopy={copy}
              />
              {data.corpusFiles.map((file) => (
                <Block
                  key={file.path}
                  id={`corpus:${file.path}`}
                  title={`Corpus file: ${file.path}`}
                  noun="file"
                  text={file.content}
                  copied={copied}
                  onCopy={copy}
                />
              ))}
              <Block
                id="pr"
                title="The pull request text"
                noun="text"
                text={`${data.pullRequest.title}\n\n${data.pullRequest.body}`}
                copied={copied}
                onCopy={copy}
              />
              <CopiedAnnouncement copied={copied} noun="text" />
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className={DIALOG_FOOTER_BUTTON}
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
