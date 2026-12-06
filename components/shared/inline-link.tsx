import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";

/**
 * A link inside a sentence.
 *
 * Underlined at rest. A prose link that differs from the words around it by
 * colour alone cannot be told apart by anyone who cannot see that colour
 * difference (WCAG 1.4.1), which includes the accessibility statement's own
 * links. Nav rows and cards do not use this: there the position says "link".
 *
 * `py-1.5` pads the inline box to a 24px hit area without moving a line of the
 * prose or stopping the link wrapping, and `rounded-sm` only shapes the focus
 * ring, as the radius ladder allows. The colour is `text-primary`, which
 * app/globals.css routes to the AA link colour.
 *
 * Internal paths go through next/link and everything else is a plain anchor;
 * pass `target` and `rel` for an external one. For an EmailLink, which owns
 * its anchor, pass `inlineLinkClass` as its className.
 */
export const inlineLinkClass = cn(
  "rounded-sm py-1.5 text-primary underline underline-offset-2 decoration-primary/40 hover:decoration-primary",
  focus.ring,
);

export function InlineLink({
  href,
  className,
  children,
  ...props
}: ComponentProps<"a"> & { href: string }) {
  const classes = cn(inlineLinkClass, className);
  return href.startsWith("/") ? (
    <Link href={href} className={classes} {...props}>
      {children}
    </Link>
  ) : (
    <a href={href} className={classes} {...props}>
      {children}
    </a>
  );
}
