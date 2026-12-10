import Link from "next/link";
import { Button } from "@/components/ui/button";

/**
 * Shown on the two public report pages. The site owner who lands on a report of
 * their own domain is the one reader with a reason to want it gone, and neither
 * page told them there was a way to do that. A small panel section with its
 * own heading (host-report.html), so it can sit in the notes panel.
 */
export function DomainTakedownLine() {
  return (
    <div className="p-4">
      <h2 className="text-base font-semibold tracking-tight text-foreground">
        Own this domain?
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Verify it to take this report down.
      </p>
      <Button
        asChild
        variant="outline"
        size="sm"
        className="mt-3 max-sm:h-11 max-sm:w-full"
      >
        <Link href="/docs/sharing#domain-owner-controls">
          How domain verification works
        </Link>
      </Button>
    </div>
  );
}
