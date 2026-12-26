"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { APP_NAME } from "@/lib/config/client-constants";
import {
  SOURCE_FILES,
  WORDMARK_COLOURS,
  sourceLockupSize,
  type LockupLayout,
  type LockupVariant,
} from "@/lib/brand/kit";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import { DownloadChip, KitImage } from "./kit-assets";

export interface LockupSlotView {
  width: number;
  height: number;
  layout: LockupLayout;
  files: Record<LockupVariant, { path: string; size: string }>;
}

const OPTIONS = [
  { variant: "on-dark", key: "dark" },
  { variant: "on-light", key: "light" },
] as const;

const HORIZONTAL = sourceLockupSize("horizontal");
const STACKED = sourceLockupSize("stacked");

/**
 * The lockup downloads, one variant at a time. The preview is drawn from the
 * same SVG sources the PNGs were rasterised from, on the surface that
 * variant is for, so what you see is what the chips below hand you.
 */
export function LockupDownloads({ slots }: { slots: LockupSlotView[] }) {
  const [variant, setVariant] = useState<LockupVariant>("on-dark");
  const t = useTranslations("brand.lockups");
  const tBrand = useTranslations("brand");
  const option = OPTIONS.find((o) => o.variant === variant)!;
  const audience = tBrand(`lockups.${option.key}.audience`);

  return (
    <div>
      <div
        role="group"
        aria-label={t("variant")}
        // One option per row on a phone: side by side, the tick pushed the
        // second one onto a line of its own.
        className="mb-4 grid gap-1 rounded-md border border-border bg-card p-1 sm:inline-flex"
      >
        {OPTIONS.map((o) => {
          const pressed = o.variant === variant;
          return (
            <button
              key={o.variant}
              type="button"
              aria-pressed={pressed}
              onClick={() => setVariant(o.variant)}
              className={cn(
                "inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors sm:min-h-9",
                pressed
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
                focus.ring,
              )}
            >
              {/* The tick is the selected state's non-colour cue. It is
                  always laid out, so choosing a variant moves nothing. */}
              <Check
                aria-hidden
                className={cn("h-4 w-4 shrink-0", !pressed && "invisible")}
              />
              {tBrand(`lockups.${o.key}.label`)}
            </button>
          );
        })}
      </div>
      <p role="status" className="sr-only">
        {t("showing", { audience })}
      </p>

      <figure className="mb-8">
        {/* `dark` on the dark surface re-points every token inside it at the
            dark theme, so it is the app's real dark page whichever theme the
            visitor is reading in. */}
        <div
          className={cn(
            "grid items-center gap-8 rounded-lg border border-border p-6 sm:p-10 lg:grid-cols-[minmax(0,2.3fr)_minmax(0,1fr)]",
            variant === "on-dark" ? "dark bg-background" : "bg-white",
          )}
        >
          <KitImage
            path={SOURCE_FILES.lockup.horizontal[variant]}
            alt={t("altHorizontal", { app: APP_NAME })}
            width={HORIZONTAL.width}
            height={HORIZONTAL.height}
            className="h-auto w-full max-w-[34rem]"
          />
          <KitImage
            path={SOURCE_FILES.lockup.stacked[variant]}
            alt={t("altStacked", { app: APP_NAME })}
            width={STACKED.width}
            height={STACKED.height}
            className="mx-auto h-auto w-full max-w-[11rem]"
          />
        </div>
        <figcaption className="mt-3 text-sm text-muted-foreground">
          {tBrand.rich(`lockups.${option.key}.caption`, {
            hex: WORDMARK_COLOURS[variant],
            mono: (chunks) => (
              <span className="font-mono text-foreground">{chunks}</span>
            ),
          })}
        </figcaption>
      </figure>

      <ul
        aria-label={t("list", { audience })}
        className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7"
      >
        {slots.map((slot) => {
          const file = slot.files[variant];
          return (
            <li key={`${slot.width}x${slot.height}`}>
              <DownloadChip
                path={file.path}
                label={`${slot.width} × ${slot.height}`}
                detail={tBrand(`lockups.${slot.layout}Detail`, {
                  size: file.size,
                })}
                context={t("context", { audience })}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
