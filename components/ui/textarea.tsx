import * as React from "react";

import { cn } from "@/lib/ui/utils";

const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea">
>(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn(
        "flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-base aria-invalid:border-destructive/60 placeholder:text-muted-foreground focus-visible:border-foreground/35 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-60 md:text-sm",
        className,
      )}
      ref={ref}
      {...props}
    />
  );
});
Textarea.displayName = "Textarea";

export { Textarea };
