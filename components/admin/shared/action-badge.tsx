import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/ui/utils";
import { getAuditEventDef, isPlatformAuditEvent } from "@/lib/audit/registry";
import { ACTION_META, AUDIT_SEVERITY_META } from "../config";
import { getActionFallbackLabel } from "../utils";

interface ActionBadgeProps {
  action: string;
}

/**
 * Audit log action badge with human-readable labels. A staff action takes its
 * label and tone from ACTION_META; a platform event takes them from the
 * registry, coloured by its default severity.
 */
export function ActionBadge({ action }: ActionBadgeProps) {
  const platform = isPlatformAuditEvent(action)
    ? getAuditEventDef(action)
    : null;
  const meta = ACTION_META[action];
  const label =
    platform?.label || meta?.label || getActionFallbackLabel(action);
  const cls = platform
    ? AUDIT_SEVERITY_META[platform.severity].cls
    : meta?.cls || "bg-muted text-muted-foreground border-border";

  return (
    <Badge className={cn("text-[11px] px-2 py-0.5 font-medium", cls)}>
      {label}
    </Badge>
  );
}
