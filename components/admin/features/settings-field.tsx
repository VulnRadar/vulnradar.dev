"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Loader2, RotateCcw, X } from "lucide-react";
import { StatusPill } from "@/components/admin/shared";
import { InfoHint } from "@/components/shared/info-hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import type { AiModelChoices } from "@/lib/ai/instance-model";
import { NATIVE_SELECT_CLASS } from "@/lib/ui/native-select";
import { cn } from "@/lib/ui/utils";
import {
  isWritableSetting,
  type SettingDefinition,
  type SettingKey,
} from "@/lib/config/registry";
import {
  compiledSourceFor,
  formatFieldValue,
  looksLikeEmail,
  looksLikeUrl,
  isListSetting,
  isMultilineSetting,
  settingHelpPlacement,
  type FieldValue,
} from "./settings-registry-utils";
import { useSettingDef } from "./use-setting-words";

/** Everything a row needs to know about one key, resolved by the manager. */
export interface SettingFieldState {
  value: FieldValue;
  /** There is a saved row, so there is something to reset. */
  isOverridden: boolean;
  /** The saved value differs from the shipped default. */
  isCustomized: boolean;
  isPending: boolean;
  isResetting: boolean;
  /** For a `secret` setting: whether one is stored. The value never reaches the browser. */
  secretIsSet: boolean;
  /** AI_MODEL only: the configured provider's models. Null with AI off. */
  aiModel?: AiModelChoices | null;
}

export type SettingStateLookup = (key: SettingKey) => SettingFieldState;
export type SettingChangeHandler = (key: SettingKey, value: FieldValue) => void;
/** Several keys when one row edits several (a rate limit and its window). */
export type SettingResetHandler = (keys: SettingKey[]) => void;

export const SETTING_INPUT_CLASS =
  "h-9 bg-background/50 border-border/40 focus:border-foreground/35";

/**
 * Tag/chip editor for a setting stored as one comma-separated string (see
 * `isListSetting`). Keeps the stored representation unchanged, just gives
 * a long unbroken string like the SEO keywords list a readable, editable
 * shape instead of one giant text input.
 */
function ListValueEditor({
  id,
  value,
  onChange,
  ariaLabel,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  const t = useTranslations("adminSystem.settings");
  const [draft, setDraft] = useState("");
  const items = value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const commitDraft = () => {
    const next = draft.trim();
    setDraft("");
    if (!next || items.includes(next)) return;
    onChange([...items, next].join(", "));
  };

  const removeAt = (index: number) => {
    onChange(items.filter((_, i) => i !== index).join(", "));
  };

  return (
    <div className="w-full">
      {items.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          {items.map((item, i) => (
            <span
              key={`${item}-${i}`}
              className="inline-flex items-center gap-1 rounded-full border border-primary/20 bg-primary/10 py-0.5 pl-2 pr-1 text-xs text-primary"
            >
              {item}
              <button
                type="button"
                onClick={() => removeAt(i)}
                // a11y (target size): the mark stays 10px, the box around it
                // is 24px so a dense wrapped row of chips stays tappable.
                className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-primary/20"
                aria-label={t("removeItem", { item })}
              >
                <X className="h-2.5 w-2.5" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}
      <Input
        id={id}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            commitDraft();
          } else if (
            e.key === "Backspace" &&
            draft === "" &&
            items.length > 0
          ) {
            removeAt(items.length - 1);
          }
        }}
        onBlur={commitDraft}
        placeholder={t("addKeyword")}
        aria-label={ariaLabel}
        className={SETTING_INPUT_CLASS}
      />
    </div>
  );
}

const OTHER_MODEL = "__other__";

/** The provider's models plus a typed ID, as the profile's AI dialog has it. */
function AiModelControl({
  id,
  value,
  choices,
  isPending,
  onChange,
}: {
  id: string;
  value: string;
  choices: AiModelChoices;
  isPending: boolean;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("adminSystem.settings");
  const [typing, setTyping] = useState(false);
  const listed = value === "" || choices.models.some((m) => m.id === value);
  // Discarding the edit puts the list back.
  const other = !listed || (typing && isPending);
  return (
    <div className="flex w-full flex-col gap-2">
      <select
        id={id}
        value={other ? OTHER_MODEL : value}
        onChange={(e) => {
          const wantsOther = e.target.value === OTHER_MODEL;
          setTyping(wantsOther);
          onChange(wantsOther ? "" : e.target.value);
        }}
        className={cn(NATIVE_SELECT_CLASS, "w-full text-base sm:text-sm")}
      >
        <option value="">
          {t("modelDefault", { model: choices.fallback })}
        </option>
        {choices.models.length > 0 && (
          <optgroup label={choices.provider}>
            {choices.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </optgroup>
        )}
        <option value={OTHER_MODEL}>{t("otherModel")}</option>
      </select>
      {other && (
        <Input
          value={value}
          onChange={(e) => {
            setTyping(true);
            onChange(e.target.value);
          }}
          placeholder={choices.models[0]?.id ?? choices.fallback}
          aria-label={t("modelId")}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className={cn(SETTING_INPUT_CLASS, "w-full font-mono")}
        />
      )}
    </div>
  );
}

/**
 * The reset control's column. It is always 36px wide, whether or not there is
 * anything to reset, so every control on a tab ends at the same x. It used to
 * appear only on a customised row, and the input beside it moved 44px left to
 * make room, which turned a column of number boxes into a zigzag.
 */
export function ResetSlot({
  show,
  busy,
  label,
  onReset,
}: {
  show: boolean;
  busy: boolean;
  label: string;
  onReset: () => void;
}) {
  const t = useTranslations("adminSystem.settings");
  return (
    <div className="h-9 w-9 shrink-0">
      {show && (
        <Button
          variant="ghost"
          size="sm"
          className="h-9 w-9 p-0 text-muted-foreground hover:text-foreground"
          onClick={onReset}
          disabled={busy}
          aria-label={label}
          title={t("resetToDefault")}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </Button>
      )}
    </div>
  );
}

/**
 * One row's frame: the description on the left, the control in a fixed-width
 * column on the right from lg up, stacked below that.
 *
 * The old row put help text in a 52ch column and floated the control to the
 * far edge of the card with nothing in between, so on a wide screen a label
 * and its input were half a page apart, and every input sat at a different
 * height depending on how long its help ran.
 */
export function SettingRowShell({
  pending,
  heading,
  description,
  control,
  reset,
}: {
  pending: boolean;
  heading: ReactNode;
  description: ReactNode;
  control: ReactNode;
  reset: ReactNode;
}) {
  return (
    <div
      // An unsaved edit carries a rail and a tint on the whole row, so it is
      // findable on a long tab without reading every badge.
      className={cn(
        "relative grid gap-x-8 gap-y-3 px-4 py-4 sm:px-5 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_22rem]",
        pending &&
          "bg-primary/5 before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary",
      )}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {heading}
        </div>
        {description}
      </div>
      <div className="flex min-w-0 items-start gap-2">
        <div className="flex min-h-9 min-w-0 flex-1 items-center lg:justify-end">
          {control}
        </div>
        {reset}
      </div>
    </div>
  );
}

export function SettingStatePill({
  pending,
  customized,
  ignored = false,
}: {
  pending: boolean;
  customized: boolean;
  /** A saved row for a compiled value: stored, and read by nothing. */
  ignored?: boolean;
}) {
  const t = useTranslations("adminSystem.settings");
  if (pending) return <StatusPill tone="info">{t("unsaved")}</StatusPill>;
  if (ignored) {
    return <StatusPill tone="warn">{t("savedIgnored")}</StatusPill>;
  }
  if (customized) {
    return <StatusPill tone="neutral">{t("customized")}</StatusPill>;
  }
  return null;
}

export function SettingKeyName({ children }: { children: ReactNode }) {
  return (
    <p className="mt-1.5 wrap-anywhere font-mono text-[11px] leading-4 text-muted-foreground">
      {children}
    </p>
  );
}

export function SettingField({
  fieldKey,
  state,
  onChange,
  onResetRequest,
}: {
  fieldKey: SettingKey;
  state: SettingFieldState;
  onChange: SettingChangeHandler;
  onResetRequest: SettingResetHandler;
}) {
  const t = useTranslations("adminSystem.settings");
  const tc = useTranslations("adminShell.common");
  const def = useSettingDef()(fieldKey);
  const {
    value,
    isOverridden,
    isCustomized,
    isPending,
    isResetting,
    secretIsSet,
  } = state;
  const id = `setting-${fieldKey}`;
  const readOnly = !isWritableSetting(fieldKey);
  const stringValue = typeof value === "boolean" ? "" : String(value);
  const formatHint =
    readOnly || def.secret
      ? null
      : def.type === "email" && !looksLikeEmail(stringValue)
        ? t("badEmail")
        : def.type === "url" && !looksLikeUrl(stringValue)
          ? t("badUrl")
          : null;
  const source = readOnly ? compiledSourceFor(fieldKey) : null;

  let control: ReactNode;
  if (readOnly) {
    // Compiled into the app. An input here would save a row nothing reads,
    // so this shows the value the running app actually uses.
    const shown =
      typeof def.default === "boolean"
        ? tc(def.default ? "yes" : "no")
        : formatFieldValue(def.default);
    control = (
      <output
        id={id}
        className="block w-full rounded-md border border-dashed border-border/60 bg-muted/20 px-3 py-2 font-mono text-xs leading-5 text-foreground wrap-break-word"
      >
        {shown === "" ? (
          <span className="font-sans text-muted-foreground">{t("empty")}</span>
        ) : (
          shown
        )}
      </output>
    );
  } else if (def.secret) {
    // Write-only. The admin API reports whether a credential is stored and
    // never what it is, so an empty box means "keep what is there".
    control = (
      <Input
        id={id}
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        value={isPending ? stringValue : ""}
        onChange={(e) => onChange(fieldKey, e.target.value)}
        placeholder={secretIsSet ? t("secretStored") : t("secretNotSet")}
        className={cn(SETTING_INPUT_CLASS, "w-full")}
      />
    );
  } else if (def.type === "bool") {
    control = (
      <Switch
        id={id}
        checked={Boolean(value)}
        onCheckedChange={(checked) => onChange(fieldKey, checked)}
      />
    );
  } else if (def.type === "int" || def.type === "float") {
    control = (
      <Input
        id={id}
        type="number"
        inputMode={def.type === "float" ? "decimal" : "numeric"}
        min={def.min}
        max={def.max}
        step={def.type === "float" ? "any" : 1}
        value={stringValue}
        onChange={(e) => onChange(fieldKey, e.target.value)}
        className={cn(SETTING_INPUT_CLASS, "w-36 tabular-nums")}
      />
    );
  } else if (def.type === "enum") {
    control = (
      <select
        id={id}
        value={stringValue}
        onChange={(e) => onChange(fieldKey, e.target.value)}
        className={cn(NATIVE_SELECT_CLASS, "w-full text-base sm:text-sm")}
      >
        {(def.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  } else if (state.aiModel) {
    control = (
      <AiModelControl
        id={id}
        value={stringValue}
        choices={state.aiModel}
        isPending={isPending}
        onChange={(v) => onChange(fieldKey, v)}
      />
    );
  } else if (isListSetting(fieldKey)) {
    control = (
      <ListValueEditor
        id={id}
        value={stringValue}
        onChange={(v) => onChange(fieldKey, v)}
        ariaLabel={def.label}
      />
    );
  } else if (isMultilineSetting(fieldKey)) {
    control = (
      <Textarea
        id={id}
        value={stringValue}
        onChange={(e) => onChange(fieldKey, e.target.value)}
        rows={3}
        maxLength={def.max}
        className="w-full resize-y border-border/40 bg-background/50 focus:border-foreground/35"
      />
    );
  } else {
    control = (
      <Input
        id={id}
        type={
          def.type === "email" ? "email" : def.type === "url" ? "url" : "text"
        }
        value={stringValue}
        onChange={(e) => onChange(fieldKey, e.target.value)}
        className={cn(SETTING_INPUT_CLASS, "w-full")}
      />
    );
  }

  const hinted = settingHelpPlacement(def) === "hint";

  return (
    <SettingRowShell
      pending={isPending}
      heading={
        <>
          <label htmlFor={id} className="text-sm font-medium text-foreground">
            {def.label}
          </label>
          {hinted && (
            <InfoHint label={t("about", { name: def.label })} size="lg">
              {def.help}
            </InfoHint>
          )}
          <SettingStatePill
            pending={isPending}
            customized={isCustomized}
            ignored={readOnly && isOverridden}
          />
        </>
      }
      description={
        <>
          {!hinted && (
            <p className="mt-1 max-w-prose text-xs leading-relaxed text-muted-foreground">
              {def.help}
            </p>
          )}
          {formatHint && (
            <p className="mt-1 text-xs text-[hsl(var(--warning))]">
              {formatHint}
            </p>
          )}
          {source && (
            // The box shows the shipped constant. When an env override exists
            // the running app may be using that instead, and the browser has
            // no way to know what a server was built with, so it says so
            // rather than presenting the default as the live value.
            <p className="mt-1.5 max-w-prose text-xs leading-relaxed text-muted-foreground">
              {t.rich(
                !source.env
                  ? "compiled"
                  : source.envAtBuild
                    ? "compiledBuildEnv"
                    : "compiledServerEnv",
                {
                  constant: source.constant,
                  env: source.env ?? "",
                  code: (chunks) => (
                    <code className="font-mono text-foreground">{chunks}</code>
                  ),
                },
              )}
            </p>
          )}
          <SettingKeyName>{fieldKey}</SettingKeyName>
        </>
      }
      control={control}
      reset={
        <ResetSlot
          show={isOverridden}
          busy={isResetting}
          label={
            readOnly
              ? t("deleteIgnored", { name: def.label })
              : t("resetNamed", { name: def.label })
          }
          onReset={() => onResetRequest([fieldKey])}
        />
      }
    />
  );
}
