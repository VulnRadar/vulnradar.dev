import type { ActionMenuEntry } from "@/components/shared/action-menu";
import type {
  PageActionEntry,
  PageActionItem,
} from "@/components/shared/page-actions-menu";

/**
 * The scan actions menu in the order result-actions.html draws it: the report
 * formats, then what to do next with the scan, then the helpers that read or
 * file it, then who can see it, then Delete on its own. The menu builds its
 * items wherever each one's gate lives; this puts them in order and draws the
 * dividers, so a gate that hides a whole group never leaves a stray rule.
 *
 * A key missing from here still shows, after the last group, so a new action
 * can never go missing from the menu by being forgotten in this list.
 */
export const SCAN_ACTION_GROUPS: string[][] = [
  ["pdf", "markdown", "json", "csv", "sarif", "compliance"],
  ["share", "compare", "scan-again", "schedule"],
  ["ai-review", "ai-summary", "github-issue", "team-share"],
  ["privacy", "view"],
  ["delete"],
];

export function groupScanActions(items: PageActionEntry[]): ActionMenuEntry[] {
  const flat = items.filter((e): e is PageActionItem => !("separator" in e));
  const known = new Set(SCAN_ACTION_GROUPS.flat());
  const groups = [
    ...SCAN_ACTION_GROUPS,
    flat.filter((e) => !known.has(e.key)).map((e) => e.key),
  ];
  const out: ActionMenuEntry[] = [];
  for (const keys of groups) {
    const members = keys.flatMap((key) => flat.filter((e) => e.key === key));
    if (members.length === 0) continue;
    if (out.length > 0) out.push({ separator: true });
    for (const { destructive, ...item } of members) {
      out.push({ ...item, danger: destructive });
    }
  }
  return out;
}
