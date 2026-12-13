"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import { APP_NAME } from "@/lib/config/client-constants";
import { focus } from "@/lib/ui/animations";
import {
  useRadioGroupKeys,
  type RadioItemProps,
} from "@/lib/hooks/use-radio-group-keys";
import { CATEGORIES, type ContactCategory } from "./contact-types";

interface ContactCategorySelectorProps {
  selected: string | null;
  onSelect: (id: string) => void;
}

/**
 * The left column of /contact: what the message is about.
 *
 * A radio group, so it is drawn as one: a single column of rows, each with its
 * own radio mark, a label and the line that says what the category is for,
 * ruled off from the next by a hairline. The keyboard is a radio group's too
 * (useRadioGroupKeys): the group is one tab stop and the arrows move between
 * options, so reaching the form does not mean tabbing through all nine.
 *
 * Below md the column would push the form a screen down, so the same choice
 * is a native select there. Both read and write the one `selected` state; only
 * one of them is ever on screen.
 */
export function ContactCategorySelector({
  selected,
  onSelect,
}: ContactCategorySelectorProps) {
  const t = useTranslations("support");
  const { getRadioProps } = useRadioGroupKeys({
    values: CATEGORIES.map((c) => c.id),
    selected,
    onSelect,
  });

  return (
    <section>
      <h2 className="mb-1 text-base font-semibold tracking-tight text-foreground">
        {t("contact.categoryHeading")}
      </h2>
      <p className="mb-3 text-sm text-muted-foreground">
        {t("contact.categoryHint")}
      </p>

      <select
        aria-label={t("contact.categoryLabel")}
        value={selected ?? ""}
        onChange={(e) => onSelect(e.target.value)}
        className="flex h-11 w-full rounded-md border border-input bg-background px-3 py-1 text-base shadow-sm focus-visible:outline-hidden focus-visible:border-foreground/35 md:hidden"
      >
        <option value="" disabled>
          {t("contact.chooseCategory")}
        </option>
        {CATEGORIES.map((c) => (
          <option key={c.id} value={c.id}>
            {t(`categories.${c.id}.label`)}
          </option>
        ))}
      </select>

      <div
        role="radiogroup"
        aria-label={t("contact.categoryLabel")}
        className="hidden overflow-hidden rounded-xl border border-border bg-card md:block"
      >
        {CATEGORIES.map((cat) => (
          <CategoryOption
            key={cat.id}
            category={cat}
            selected={selected === cat.id}
            onSelect={onSelect}
            radioProps={getRadioProps(cat.id)}
          />
        ))}
      </div>
    </section>
  );
}

function CategoryOption({
  category,
  selected,
  onSelect,
  radioProps,
}: {
  category: ContactCategory;
  selected: boolean;
  onSelect: (id: string) => void;
  radioProps: RadioItemProps;
}) {
  const t = useTranslations("support");
  return (
    <button
      type="button"
      role="radio"
      data-category={category.id}
      aria-checked={selected}
      {...radioProps}
      onClick={() => onSelect(category.id)}
      className={cn(
        "flex min-h-[52px] w-full items-start gap-3 border-t border-border px-4 py-3 text-left transition-colors first:border-t-0 focus-visible:ring-inset",
        focus.ring,
        selected ? "bg-primary/10" : "hover:bg-muted/50",
      )}
    >
      {/* The mark is drawn, not an <input>: the button is the control and the
          circle only says which one is on. */}
      <span
        aria-hidden="true"
        className={cn(
          "mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
          selected ? "border-primary" : "border-muted-foreground/60",
        )}
      >
        {selected && <span className="h-2 w-2 rounded-full bg-primary" />}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-foreground">
          {t(`categories.${category.id}.label`)}
        </span>
        <span className="block text-[13px] leading-snug text-muted-foreground">
          {t(`categories.${category.id}.desc`, { app: APP_NAME })}
        </span>
      </span>
    </button>
  );
}
