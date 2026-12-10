import Link from "next/link";
import { ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { ROUTES } from "@/lib/config/client-constants";

export function BadgeEmptyState() {
  return (
    <EmptyState
      icon={ImageIcon}
      title="Scan something first"
      description="A badge belongs to a URL you have scanned. Run a scan, then come back to pick it."
      action={
        <Button asChild size="sm">
          <Link href={ROUTES.DASHBOARD}>Scan a host</Link>
        </Button>
      }
    />
  );
}
