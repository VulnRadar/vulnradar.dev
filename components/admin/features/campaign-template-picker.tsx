"use client";

/**
 * Start a broadcast from a written template instead of an empty textarea.
 *
 * The composer's content field is a textarea whose placeholder says "HTML tags
 * are supported", which is an accurate description of a blank page. Every
 * message this product sends automatically has a reviewed template behind it;
 * the ones a person writes had none, so the announcement that reaches every
 * registered account was whatever markup somebody typed that afternoon.
 *
 * These are the same blocks the real templates are built from, so what the
 * preview shows and what lands in the inbox are the message the rest of the
 * product would have sent.
 */

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Sparkles, Wand2, Loader2, Trash2 } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { BILLING_ENABLED } from "@/lib/config/client-constants";
import {
  CAMPAIGN_TEMPLATES,
  campaignDefaults,
  releaseCampaignValues,
  type CampaignTemplate,
  type CampaignValues,
} from "@/lib/email/campaigns";

/**
 * A template an admin wrote and saved, as opposed to one of the seven written
 * into lib/email/campaigns.ts.
 *
 * No `fields`: the built-ins carry typed inputs and subject/body FUNCTIONS,
 * and a saved one is a subject and a body you start from and then edit. That
 * is deliberately the simpler half. Making the built-ins storable would mean
 * inventing a placeholder language and an editor for it, and a built-in
 * becomes exactly this once its fields are filled in anyway.
 */
export interface SavedTemplate {
  id: number;
  name: string;
  description: string | null;
  subject: string;
  content: string;
  created_by_name?: string | null;
}

interface Props {
  /**
   * Called with everything the composer needs, once the writer confirms.
   *
   * `category` is the opt-in preference the send is filtered by. Each
   * built-in declares one; a saved template has no opinion and omits it,
   * because overwriting the composer's current choice with a guess would
   * silently change who the broadcast reaches.
   */
  onApply: (next: {
    title: string;
    content: string;
    category?: string;
  }) => void;
  /** The admin-written templates, owned and fetched by the composer. */
  saved?: SavedTemplate[];
  /** Omitted when the caller has nothing to delete against. */
  onDeleteSaved?: (template: SavedTemplate) => void;
}

export function CampaignTemplatePicker({
  onApply,
  saved = [],
  onDeleteSaved,
}: Props) {
  const t = useTranslations("adminContent.broadcast.picker");
  // Names, descriptions, field labels and hints are the picker's own words and
  // are translated by id. Subjects, bodies and placeholders are what gets sent,
  // so they stay English (lib/email/campaigns.ts).
  const tTemplate = useTranslations("adminContent.broadcast.templates");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<CampaignTemplate | null>(null);
  const [values, setValues] = useState<CampaignValues>({});
  const [fillingFromChangelog, setFillingFromChangelog] = useState(false);

  // A deployment with billing off has no plans to promote, so offering the
  // offer template there is offering a message that cannot be written.
  const templates = useMemo(
    () => CAMPAIGN_TEMPLATES.filter((c) => BILLING_ENABLED || !c.billingOnly),
    [],
  );

  /**
   * A saved template skips the second step. There are no fields to fill in,
   * so stopping to show an empty form would be a step that asks nothing.
   *
   * The category is left alone: it is the opt-in preference the send is
   * filtered by, the built-ins each declare one, and a saved template has no
   * opinion. Overwriting the composer's current choice with a guess would
   * silently change who a broadcast reaches.
   */
  function applySaved(template: SavedTemplate) {
    onApply({ title: template.subject, content: template.content });
    setOpen(false);
    setSelected(null);
  }

  function choose(template: CampaignTemplate) {
    setSelected(template);
    setValues(campaignDefaults(template));
  }

  /**
   * Fill the release template from the newest changelog entry.
   *
   * The changelog entry is the considered version of what shipped, written
   * when the change was fresh; retyping it into a broadcast produces a worse
   * summary every time. Imported dynamically because lib/changelog/data.ts is
   * five thousand lines and this is the only thing in the admin panel that
   * wants it.
   */
  async function fillFromChangelog() {
    setFillingFromChangelog(true);
    try {
      const { CHANGELOG } = await import("@/lib/changelog/data");
      const latest = CHANGELOG[0];
      if (!latest) return;
      setValues(
        releaseCampaignValues({
          version: latest.version,
          title: latest.title,
          summary: latest.summary,
          changes: latest.changes.map((c) => ({
            label: c.label,
            category: c.category,
          })),
        }),
      );
    } finally {
      setFillingFromChangelog(false);
    }
  }

  function apply() {
    if (!selected) return;
    onApply({
      title: selected.subject(values),
      content: selected.body(values).trim(),
      category: selected.audience,
    });
    setOpen(false);
    setSelected(null);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSelected(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5">
          <Sparkles aria-hidden />
          {t("start")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {selected ? tTemplate(`${selected.id}.name`) : t("start")}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {!selected && saved.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("savedHere")}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {saved.map((item) => (
                  <div
                    key={item.id}
                    className={cn(
                      "group relative rounded-lg border border-border/50 bg-background/50",
                      "transition-colors hover:border-primary/40 hover:bg-muted/40",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => applySaved(item)}
                      className={cn(
                        "w-full p-4 pr-11 text-left",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg",
                      )}
                    >
                      <p className="text-sm font-semibold text-foreground">
                        {item.name}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {item.description || item.subject}
                      </p>
                      {item.created_by_name && (
                        <p className="mt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                          {t("savedBy", { name: item.created_by_name })}
                        </p>
                      )}
                    </button>
                    {onDeleteSaved && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="absolute right-1.5 top-1.5 h-8 w-8 text-muted-foreground hover:text-[hsl(var(--destructive))]"
                        onClick={() => onDeleteSaved(item)}
                        aria-label={t("deleteLabel", { name: item.name })}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground pt-2">
                {t("written")}
              </p>
            </div>
          )}

          {!selected && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {templates.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => choose(item)}
                  className={cn(
                    "rounded-lg border border-border/50 bg-background/50 p-4 text-left",
                    "transition-colors hover:border-primary/40 hover:bg-muted/40",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  )}
                >
                  <p className="text-sm font-semibold text-foreground">
                    {tTemplate(`${item.id}.name`)}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {tTemplate(`${item.id}.description`)}
                  </p>
                  <p className="mt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {item.audience === "email_product_updates"
                      ? t("productUpdates")
                      : t("tips")}
                  </p>
                </button>
              ))}
            </div>
          )}

          {selected && (
            <>
              {selected.id === "release-notes" && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5"
                  onClick={fillFromChangelog}
                  disabled={fillingFromChangelog}
                >
                  {fillingFromChangelog ? (
                    <Loader2 aria-hidden className="animate-spin" />
                  ) : (
                    <Wand2 aria-hidden />
                  )}
                  {t("fill")}
                </Button>
              )}

              {selected.fields.map((field) => (
                <div key={field.key}>
                  <label
                    htmlFor={`campaign-${field.key}`}
                    className="mb-2 block text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                  >
                    {tTemplate(`${selected.id}.fields.${field.key}.label`)}
                    {field.optional && (
                      <span className="ml-1.5 normal-case tracking-normal text-muted-foreground">
                        {t("optional")}
                      </span>
                    )}
                  </label>
                  {field.multiline ? (
                    <Textarea
                      id={`campaign-${field.key}`}
                      value={values[field.key] ?? ""}
                      placeholder={field.placeholder}
                      onChange={(e) =>
                        setValues((v) => ({
                          ...v,
                          [field.key]: e.target.value,
                        }))
                      }
                      className="min-h-24 resize-none border-border/40 bg-background/50"
                    />
                  ) : (
                    <Input
                      id={`campaign-${field.key}`}
                      value={values[field.key] ?? ""}
                      placeholder={field.placeholder}
                      onChange={(e) =>
                        setValues((v) => ({
                          ...v,
                          [field.key]: e.target.value,
                        }))
                      }
                      className="h-10 border-border/40 bg-background/50"
                    />
                  )}
                  {field.hint && (
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      {tTemplate(`${selected.id}.fields.${field.key}.hint`)}
                    </p>
                  )}
                </div>
              ))}

              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" className="h-8" onClick={apply}>
                  {t("use")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8"
                  onClick={() => setSelected(null)}
                >
                  {t("back")}
                </Button>
              </div>
              {/* The composer's own preview is the one that matters, and it
                  renders the real shell. Saying so is cheaper than building a
                  second preview here that could drift from it. */}
              <p className="text-xs text-muted-foreground">{t("note")}</p>
            </>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
