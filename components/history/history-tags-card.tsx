"use client";

import { ScanTags } from "./scan-tags";
import type { ScanTag, TagMutationResult } from "./history-types";

interface HistoryTagsCardProps {
  scanId: string | number;
  tags: ScanTag[];
  onAdd: (scanId: string | number, tag: string) => TagMutationResult;
  onRemove: (scanId: string | number, tag: string) => TagMutationResult;
  /** Hides the "+ Add tag" control -- for a viewer who isn't this scan's
   *  owner. When readOnly and there are no tags, the whole card is hidden
   *  rather than shown empty, same as HistoryNotes on a public page. */
  readOnly?: boolean;
}

/**
 * Tags as a section of the result's right rail (the Notes tab on a phone),
 * under a plain heading, instead of the cramped pill row that used to sit
 * directly under the URL on every result-detail view. It draws no card of its
 * own: the rail is the panel. Shared by app/history/page.tsx, components/scanner/dashboard-results.tsx,
 * and app/shared/[token]/page.tsx.
 */
export function HistoryTagsCard({
  scanId,
  tags,
  onAdd,
  onRemove,
  readOnly = false,
}: HistoryTagsCardProps) {
  if (readOnly && tags.length === 0) return null;

  return (
    <section aria-label="Tags" className="px-4 py-4">
      <h2 className="mb-3 text-base font-semibold tracking-tight text-foreground">
        Tags
      </h2>
      <ScanTags
        scanId={scanId}
        tags={tags}
        onAdd={onAdd}
        onRemove={onRemove}
        readOnly={readOnly}
        revealOnHover={false}
      />
    </section>
  );
}
