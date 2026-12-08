import * as React from "react";

import { cn } from "@/lib/ui/utils";

const Card = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      // No shadow. This was stock shadcn's `shadow-xs`, and it was the one
      // place the primitive disagreed with the rest of the product: the app's
      // own card idiom, written out by hand in dozens of panels, is
      // `rounded-xl border border-border bg-card` with no elevation at all.
      // The section-surface rules in STYLE.md are explicit for the same reason -
      // elevation comes from a change of surface, and a shadow belongs on
      // imagery rather than on chrome. Floating things that genuinely sit
      // above the page (dropdowns, toasts, sticky action bars, modal panels)
      // still carry their own shadow-lg, which is what makes them read as
      // floating once the static cards underneath stop competing.
      //
      // The panel rung, and the top-level tone: rounded-xl border-border
      // bg-card. This was rounded-lg with a bare `border`, a rung and a tone
      // that no panel in the product used, so about a hundred call sites
      // overrode the colours by hand and the ones that did not sat a shade
      // off their neighbours on /profile, admin and docs. A Card INSIDE
      // another panel passes `rounded-lg border-border/50 bg-card/50`, the
      // quieter tone and the next radius rung down, so nesting reads as
      // nesting (CLAUDE.md "Panel tones"). tests/components/shared/
      // panel-tones.test.ts holds <Card className> to those two strings.
      "rounded-xl border border-border bg-card text-card-foreground",
      className,
    )}
    {...props}
  />
));
Card.displayName = "Card";

const CardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex flex-col space-y-1.5 p-6", className)}
    {...props}
  />
));
CardHeader.displayName = "CardHeader";

const CardTitle = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "text-2xl font-semibold leading-none tracking-tight",
      className,
    )}
    {...props}
  />
));
CardTitle.displayName = "CardTitle";

const CardDescription = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
));
CardDescription.displayName = "CardDescription";

const CardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("p-6 pt-0", className)} {...props} />
));
CardContent.displayName = "CardContent";

const CardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex items-center p-6 pt-0", className)}
    {...props}
  />
));
CardFooter.displayName = "CardFooter";

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardDescription,
  CardContent,
};
