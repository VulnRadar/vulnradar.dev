"use client";

import { useCallback, useEffect, useState } from "react";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/shared/info-hint";
import { API, APP_NAME } from "@/lib/config/client-constants";
import {
  BADGE_DATE_FORMATS,
  BADGE_LABELS,
  BADGE_PARTS,
  BADGE_PRESETS,
  BADGE_SIZES,
  BADGE_STYLES,
  BASELINE_BADGE_MAX_AGE_DAYS,
  BASELINE_PARTS,
  BADGE_THEMES,
  DEFAULT_BADGE_PRESET,
  parseBadgeOptions,
  presetOf,
  type BadgeDateFormat,
  type BadgeOptions,
  type BadgePart,
  type BadgePresetName,
  type BadgeSize,
  type BadgeStyle,
  type BadgeTheme,
} from "@/lib/badge/options";
import {
  badgeLabelText,
  badgePartText,
  renderBadgeSvg,
  renderExpiredBadge,
  type BadgeData,
  type BadgeStatus,
} from "@/lib/badge/svg";
import { cn } from "@/lib/ui/utils";

/** What GET API.BADGE_SITE says the badge shows right now; null is Link Expired. */
export interface BadgePreviewInfo {
  data: BadgeData & { status: BadgeStatus };
  /** result_meta.scoreVersion of the scan; null predates version 2. */
  scoreVersion: number | null;
  /** The original badge, drawn by the server so its date matches the embed. */
  legacySvg: string;
}

interface Loaded {
  saved: BadgeOptions | null;
  preview: BadgePreviewInfo | null;
}

function readOptions(raw: unknown): BadgeOptions | null {
  if (raw == null) return null;
  const parsed = parseBadgeOptions(raw);
  return parsed.ok ? parsed.options : null;
}

function readPreview(raw: unknown): BadgePreviewInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const preview = raw as Partial<BadgePreviewInfo>;
  if (!preview.data || typeof preview.data !== "object") return null;
  return {
    data: preview.data,
    scoreVersion:
      typeof preview.scoreVersion === "number" ? preview.scoreVersion : null,
    legacySvg: typeof preview.legacySvg === "string" ? preview.legacySvg : "",
  };
}

const CHANGE_KEYS = [
  "label",
  "parts",
  "date",
  "style",
  "size",
  "theme",
] as const satisfies readonly (keyof BadgeOptions)[];

/** How many fields differ; switching to or from the original badge is one. */
export function changedCount(
  a: BadgeOptions | null,
  b: BadgeOptions | null,
): number {
  if (a === null || b === null) return a === b ? 0 : 1;
  return CHANGE_KEYS.filter((k) =>
    k === "parts" ? a.parts.join() !== b.parts.join() : a[k] !== b[k],
  ).length;
}

/**
 * The builder's state: the options saved with the badge, the draft being
 * edited, and the scan the preview draws. Null options are the original
 * (legacy) badge, which shows the grade and the date; an edit made from it
 * starts on the preset that shows the same.
 */
export function useBadgeBuilder(url: string) {
  const t = useTranslations("badge");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<BadgeOptions | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch(
        `${API.BADGE_SITE}?url=${encodeURIComponent(url)}`,
      );
      if (!res.ok) {
        setFailed(true);
        return;
      }
      const body = (await res.json()) as Record<string, unknown> | null;
      const saved = readOptions(body?.options);
      setLoaded({ saved, preview: readPreview(body?.preview) });
      setDraft(saved);
    } catch {
      setFailed(true);
    }
  }, [url]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the initial load; the same function is the retry
    void load();
  }, [load]);

  const current: BadgeOptions = draft ?? BADGE_PRESETS[DEFAULT_BADGE_PRESET];

  const edit = (next: BadgeOptions | null) => {
    setDraft(next);
    setJustSaved(false);
  };

  function setOption<K extends "label" | "date" | "style" | "size" | "theme">(
    key: K,
    value: BadgeOptions[K],
  ) {
    const next = { ...current, [key]: value } as BadgeOptions;
    // The Baseline badge shows the grade and the date, and only those.
    if (next.label === "baseline") next.parts = BASELINE_PARTS;
    // The compact style has no large size (parseBadgeOptions refuses it).
    edit(next.style === "compact" ? { ...next, size: "default" } : next);
  }

  function togglePart(part: BadgePart, on: boolean) {
    const parts = BADGE_PARTS.filter((p) =>
      p === part ? on : current.parts.includes(p),
    );
    if (parts.length > 0) edit({ ...current, parts });
  }

  async function save(): Promise<string | void> {
    let res: Response;
    try {
      res = await fetch(API.BADGE_SITE, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, options: draft }),
      });
    } catch {
      return t("saveOffline");
    }
    const body = (await res.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!res.ok) {
      return typeof body?.error === "string" && body.error
        ? body.error
        : t("saveFailed");
    }
    const saved = readOptions(body?.options);
    setLoaded((prev) => (prev ? { ...prev, saved } : prev));
    setDraft(saved);
    setJustSaved(true);
  }

  return {
    loaded,
    failed,
    reload: load,
    draft,
    current,
    changes: loaded ? changedCount(draft, loaded.saved) : 0,
    justSaved,
    setOption,
    togglePart,
    applyPreset: (name: BadgePresetName) => edit({ ...BADGE_PRESETS[name] }),
    applyOriginal: () => edit(null),
    discard: () => edit(loaded?.saved ?? null),
    save,
  };
}

export type BadgeBuilder = ReturnType<typeof useBadgeBuilder>;

/** The alt text an embed carries: the label, never the scan's values, which change. */
export function badgeAltText(
  options: BadgeOptions | null,
  host: string | null,
): string {
  if (options?.label === "host" && host) return `${host} security badge`;
  if (options?.label === "brand") return APP_NAME;
  if (options?.label === "baseline") return `${APP_NAME} Baseline grade`;
  return `Secured by ${APP_NAME}`;
}

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

/** The SVG's own <title>, unescaped: what a screen reader hears from the embed. */
export function svgTitle(svg: string): string {
  const title = /<title>([^<]*)<\/title>/.exec(svg)?.[1] ?? "";
  return title.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);
}

/**
 * What the stage draws, from the same renderers the image route uses, so the
 * preview is the embed. Auto draws its light and dark renderings side by side:
 * inside an <img> its media query follows the viewer's system, not this page.
 */
export function previewImages(
  draft: BadgeOptions | null,
  preview: BadgePreviewInfo | null,
): { svg: string; captionKey?: string }[] {
  if (!preview) return [{ svg: renderExpiredBadge() }];
  if (!draft) return [{ svg: preview.legacySvg }];
  if (draft.theme === "auto") {
    return [
      {
        svg: renderBadgeSvg({ ...draft, theme: "light" }, preview.data),
        captionKey: "captionLight",
      },
      {
        svg: renderBadgeSvg({ ...draft, theme: "dark" }, preview.data),
        captionKey: "captionDark",
      },
    ];
  }
  return [{ svg: renderBadgeSvg(draft, preview.data) }];
}

// The badge.json key of each option's name.
const PRESET_NAMES: Record<BadgePresetName, string> = {
  "grade-date": "presetGradeDate",
  status: "presetStatus",
  baseline: "presetBaseline",
};
const PART_NAMES: Record<BadgePart, string> = {
  status: "partStatus",
  grade: "partGrade",
  date: "partDate",
  risk: "partRisk",
  checks: "partChecks",
};
const STYLE_NAMES: Record<BadgeStyle, string> = {
  classic: "styleClassic",
  flat: "styleFlat",
  minimal: "styleMinimal",
  compact: "styleCompact",
};
const SIZE_NAMES: Record<BadgeSize, string> = {
  default: "sizeDefault",
  large: "sizeLarge",
};
const THEME_NAMES: Record<BadgeTheme, string> = {
  dark: "themeDark",
  light: "themeLight",
  auto: "themeAuto",
};
const DATE_FALLBACK: Record<BadgeDateFormat, string> = {
  short: "dateFallbackShort",
  iso: "YYYY-MM-DD",
};

function Group({
  legend,
  hint,
  className,
  children,
}: {
  legend: React.ReactNode;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset
      className={cn(
        "m-0 min-w-0 border-0 border-t border-border/70 px-4 py-3.5 sm:px-5",
        className,
      )}
    >
      <legend className="float-left mb-2 flex w-full items-baseline justify-between gap-2 text-[13px] font-semibold text-foreground">
        {legend}
        {hint && (
          <span className="text-[12.5px] font-normal text-muted-foreground">
            {hint}
          </span>
        )}
      </legend>
      <div className="clear-left">{children}</div>
    </fieldset>
  );
}

/** A radio or checkbox row: the native input carries the keyboard and the state. */
function OptionRow({
  type,
  name,
  value,
  checked,
  disabled,
  onChange,
  example,
  children,
}: {
  type: "radio" | "checkbox";
  name: string;
  value: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  example?: string | null;
  children: React.ReactNode;
}) {
  return (
    <label
      data-badge-option={`${name}:${value}`}
      className={cn(
        "flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md text-sm text-foreground max-sm:min-h-11",
        disabled && "cursor-not-allowed opacity-60",
      )}
    >
      {/* Literal types, so the text-field font check can see neither is one. */}
      {type === "radio" ? (
        <input
          type="radio"
          name={name}
          value={value}
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
      ) : (
        <input
          type="checkbox"
          name={name}
          value={value}
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
      )}
      <span
        aria-hidden
        className={cn(
          "grid size-4 shrink-0 place-items-center border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-card",
          type === "radio" ? "rounded-full" : "rounded-sm",
          checked
            ? type === "radio"
              ? "border-primary"
              : "border-transparent bg-primary text-primary-foreground"
            : "border-input",
        )}
      >
        {checked &&
          (type === "radio" ? (
            <span className="size-2 rounded-full bg-primary" />
          ) : (
            <Check className="size-3" strokeWidth={3} />
          ))}
      </span>
      <span className="min-w-0 flex-1">{children}</span>
      {example && (
        <span className="shrink-0 text-[12.5px] text-muted-foreground">
          {example}
        </span>
      )}
    </label>
  );
}

function Segmented<T extends string>({
  name,
  values,
  names,
  value,
  onChange,
  disabled,
  className,
}: {
  name: string;
  values: readonly T[];
  names: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
  disabled?: (value: T) => boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid auto-cols-fr grid-flow-col gap-0.5 rounded-md bg-muted/70 p-[3px]",
        className,
      )}
    >
      {values.map((v) => {
        const off = disabled?.(v) === true;
        return (
          <label
            key={v}
            data-badge-option={`${name}:${v}`}
            className={cn(
              "relative block",
              off ? "cursor-not-allowed" : "cursor-pointer",
            )}
          >
            <input
              type="radio"
              name={name}
              value={v}
              checked={value === v}
              disabled={off}
              onChange={() => onChange(v)}
              className="peer sr-only"
            />
            <span className="grid min-h-[34px] place-items-center rounded-md px-2 text-center text-[13.5px] font-medium text-muted-foreground transition-colors peer-checked:bg-card peer-checked:text-foreground peer-checked:shadow-[0_0_0_1px_hsl(var(--border))] peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:opacity-50 max-sm:min-h-11">
              {names[v]}
            </span>
          </label>
        );
      })}
    </div>
  );
}

/** A table of badge.json keys turned into the words of the reader. */
function nameMap<K extends string>(
  keys: Record<K, string>,
  t: (key: string) => string,
): Record<K, string> {
  return Object.fromEntries(
    Object.entries<string>(keys).map(([k, key]) => [k, t(key)]),
  ) as Record<K, string>;
}

const CHIP =
  "h-9 rounded-md px-3.5 text-[13.5px] font-medium max-sm:h-11 max-sm:flex-auto";

/**
 * The controls, every one rendered from the lists lib/badge/options.ts
 * exports, so an option added there shows up here without retyping it.
 */
export function BadgeBuilderControls({
  builder,
  host,
}: {
  builder: BadgeBuilder;
  host: string | null;
}) {
  const t = useTranslations("badge");
  const { draft, current, loaded } = builder;
  const data = loaded?.preview?.data ?? null;
  const preset = draft ? presetOf(draft) : null;
  const isCustom = preset === "custom";
  const onlyPart = current.parts.length === 1;
  const showsDate = current.parts.includes("date");
  const isBaseline = current.label === "baseline";
  const example = (part: BadgePart, options: BadgeOptions = current) =>
    data ? badgePartText(part, options, data) : null;

  return (
    <>
      <Group legend={t("groupStart")}>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(BADGE_PRESETS) as BadgePresetName[]).map((name) => (
            <Button
              key={name}
              type="button"
              variant={preset === name ? "default" : "outline"}
              aria-pressed={preset === name}
              data-badge-preset={name}
              onClick={() => builder.applyPreset(name)}
              className={CHIP}
            >
              {t(PRESET_NAMES[name])}
            </Button>
          ))}
          {isCustom && (
            <span
              className={cn(
                CHIP,
                "inline-flex items-center border border-primary/40 bg-primary/10 text-foreground",
              )}
            >
              {t("groupCustom")}
            </span>
          )}
        </div>
        {draft ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={builder.applyOriginal}
            className="mt-2 -ml-2 h-8 max-sm:h-11"
          >
            {t("useOriginal")}
          </Button>
        ) : (
          <p className="m-0 mt-2 text-[12.5px] leading-relaxed text-muted-foreground">
            {t("originalNote")}
          </p>
        )}
      </Group>

      <div className="grid grid-cols-1 md:grid-cols-2 md:[&>fieldset:nth-child(odd)]:border-r">
        <Group legend={t("groupLabel")}>
          {BADGE_LABELS.map((label) => (
            <OptionRow
              key={label}
              type="radio"
              name="label"
              value={label}
              checked={current.label === label}
              onChange={() => builder.setOption("label", label)}
            >
              {label === "host" ? (
                <span className="wrap-anywhere font-mono text-[13px]">
                  {badgeLabelText(label, host)}
                </span>
              ) : (
                badgeLabelText(label, host)
              )}
            </OptionRow>
          ))}
          {isBaseline && (
            <p
              data-baseline-note
              className="m-0 mt-2 text-[12.5px] leading-relaxed text-muted-foreground"
            >
              {t("baselineNote", { days: BASELINE_BADGE_MAX_AGE_DAYS })}
            </p>
          )}
        </Group>

        <Group
          legend={t("groupShow")}
          hint={
            isBaseline
              ? t("showHintBaseline")
              : onlyPart
                ? t("showHintLast")
                : t("showHintAtLeast")
          }
        >
          {BADGE_PARTS.map((part) => {
            const on = current.parts.includes(part);
            return (
              <OptionRow
                key={part}
                type="checkbox"
                name="parts"
                value={part}
                checked={on}
                disabled={isBaseline || (on && onlyPart)}
                onChange={(checked) => builder.togglePart(part, checked)}
                example={example(part)}
              >
                {part === "risk" ? (
                  <span className="inline-flex items-center gap-1.5">
                    {t(PART_NAMES[part])}
                    <InfoHint label={t("riskAbout")}>{t("riskBody")}</InfoHint>
                  </span>
                ) : (
                  t(PART_NAMES[part])
                )}
              </OptionRow>
            );
          })}
        </Group>

        <Group
          legend={t("groupDate")}
          hint={showsDate ? undefined : t("dateHint")}
        >
          <Segmented
            name="date"
            values={BADGE_DATE_FORMATS}
            names={
              Object.fromEntries(
                BADGE_DATE_FORMATS.map((f) => [
                  f,
                  example("date", { ...current, date: f }) ??
                    (f === "short" ? t(DATE_FALLBACK[f]) : DATE_FALLBACK[f]),
                ]),
              ) as Record<BadgeDateFormat, string>
            }
            value={current.date}
            onChange={(v) => builder.setOption("date", v)}
            disabled={() => !showsDate}
          />
        </Group>

        <Group legend={t("groupStyle")}>
          <Segmented
            name="style"
            values={BADGE_STYLES}
            names={nameMap(STYLE_NAMES, t)}
            value={current.style}
            onChange={(v) => builder.setOption("style", v)}
            className="max-sm:grid-flow-row max-sm:grid-cols-2"
          />
        </Group>

        <Group
          legend={t("groupSize")}
          hint={current.style === "compact" ? t("sizeHintCompact") : undefined}
        >
          <Segmented
            name="size"
            values={BADGE_SIZES}
            names={nameMap(SIZE_NAMES, t)}
            value={current.size}
            onChange={(v) => builder.setOption("size", v)}
            disabled={(v) => v === "large" && current.style === "compact"}
          />
        </Group>

        <Group
          legend={t("groupTheme")}
          hint={
            current.style === "minimal"
              ? t("themeHintMinimal")
              : current.theme === "auto"
                ? t("themeHintAuto")
                : undefined
          }
        >
          <Segmented
            name="theme"
            values={BADGE_THEMES}
            names={nameMap(THEME_NAMES, t)}
            value={current.theme}
            onChange={(v) => builder.setOption("theme", v)}
          />
        </Group>
      </div>
    </>
  );
}
