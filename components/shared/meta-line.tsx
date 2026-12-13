import { Children, type ReactNode } from "react";
import { cn } from "@/lib/ui/utils";

/**
 * Facts about one thing (a ticket, a notification) on one line, told apart by a small dot drawn in CSS.
 * The separator is not text: the copy rules keep the middle dot out of
 * user-facing strings, and a drawn dot also stays out of a screen reader's
 * way, which reads each fact as its own phrase.
 */
export function MetaLine({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const items = Children.toArray(children).filter(Boolean);
  return (
    <p
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground",
        className,
      )}
    >
      {items.map((item, i) => (
        <span key={i} className="inline-flex items-center gap-2">
          {i > 0 && (
            <span
              aria-hidden="true"
              className="h-[3px] w-[3px] rounded-full bg-muted-foreground/60"
            />
          )}
          <span>{item}</span>
        </span>
      ))}
    </p>
  );
}
