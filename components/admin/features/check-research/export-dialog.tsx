"use client";

import { useTranslations } from "next-intl";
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
import { fetchExport } from "./api";
import type { CheckView, ExportView } from "./types";

function Block({
  id,
  title,
  text,
  copyLabel,
  copied,
  onCopy,
}: {
  id: string;
  title: string;
  text: string;
  copyLabel: string;
  copied: string | null;
  onCopy: (text: string, key: string) => void;
}) {
  const t = useTranslations("adminContent.research");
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
          {done ? t("export.copied") : copyLabel}
        </Button>
      </div>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-lg border border-border/50 bg-muted/30 p-3 font-mono text-xs leading-relaxed">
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
  const t = useTranslations("adminContent.research");
  const tCommon = useTranslations("adminShell.common");
  const [data, setData] = useState<ExportView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { copied, copy } = useCopyFeedback();

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const next = await fetchExport(check.id, t);
        if (live) setData(next);
      } catch (err) {
        if (live) {
          setError(err instanceof Error ? err.message : t("export.failed"));
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [check.id, t]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent variant="shell" size="lg">
        <DialogHeader>
          <DialogTitle>{t("actions.upstream")}</DialogTitle>
          <DialogDescription>{check.definition.title}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-6">
          <InlineAlert tone="info" live="off">
            {t("export.intro")}
          </InlineAlert>
          {error && <InlineAlert tone="error">{error}</InlineAlert>}
          {!data && !error && (
            <p
              role="status"
              className="flex items-center gap-2 text-sm text-muted-foreground"
            >
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              {t("export.building")}
            </p>
          )}
          {data && (
            <>
              <Block
                id="entry"
                title={t("export.packEntry")}
                copyLabel={t("export.copyEntry")}
                text={data.packEntry}
                copied={copied}
                onCopy={copy}
              />
              {data.corpusFiles.map((file) => (
                <Block
                  key={file.path}
                  id={`corpus:${file.path}`}
                  title={t("export.corpusFile", { path: file.path })}
                  copyLabel={t("export.copyFile")}
                  text={file.content}
                  copied={copied}
                  onCopy={copy}
                />
              ))}
              <Block
                id="pr"
                title={t("export.prText")}
                copyLabel={t("export.copyText")}
                text={`${data.pullRequest.title}\n\n${data.pullRequest.body}`}
                copied={copied}
                onCopy={copy}
              />
              <CopiedAnnouncement copied={copied} noun={t("export.textNoun")} />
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
            {tCommon("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
