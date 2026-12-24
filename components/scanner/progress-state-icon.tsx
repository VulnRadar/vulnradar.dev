import { Check, CircleDashed, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/ui/utils";

/** The mark before one URL or page of a running batch. Always beside its word. */
export function ProgressStateIcon({
  state,
}: {
  state: "waiting" | "scanning" | "done" | "problem";
}) {
  const Icon = {
    waiting: CircleDashed,
    scanning: Loader2,
    done: Check,
    problem: TriangleAlert,
  }[state];
  return (
    <Icon
      aria-hidden
      className={cn(
        "h-4 w-4 shrink-0",
        state === "waiting" && "text-muted-foreground",
        state === "scanning" &&
          "animate-spin text-[hsl(var(--primary-text))] motion-reduce:animate-none",
        state === "done" && "text-[hsl(var(--success))]",
        state === "problem" && "text-[hsl(var(--warning))]",
      )}
    />
  );
}
