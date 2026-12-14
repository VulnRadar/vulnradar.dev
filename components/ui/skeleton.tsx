import { cn } from "@/lib/ui/utils";

function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        // motion-safe: a pulsing block is exactly the kind of repeated
        // motion WCAG 2.3.3 asks to drop, and a skeleton grid of them fills
        // the screen. Under prefers-reduced-motion it is a static tint, which
        // still reads as a placeholder.
        "rounded-md bg-muted motion-safe:animate-pulse",
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };
