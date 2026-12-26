"use client";

import { useId, type ReactNode } from "react";
import { cn } from "@/lib/ui/utils";
import { useDocsText } from "./docs-context";
import {
  DocsTabStrip,
  panelDomId,
  tabDomId,
  useTabGroup,
} from "./docs-tab-strip";

export interface CodeTabPanel {
  id: string;
  label: string;
  /** The highlighted block, made by the server. */
  content: ReactNode;
}

interface DocsCodeTabsShellProps {
  tabs: CodeTabPanel[];
  defaultTab?: string;
  /** Tab sets sharing a group switch together and remember the choice. */
  group?: string;
  className?: string;
}

/**
 * The state half of DocsCodeTabs: which tab is showing, the strip and the
 * panels' roles. The code blocks arrive already rendered, because the
 * highlighter cannot run in the browser.
 *
 * Every panel is rendered and the inactive ones are `hidden`, so all three
 * languages are in the server's HTML for search and for a reader without
 * JavaScript. The tabpanel is what this used to be missing: role="tab" with
 * nothing to control.
 */
export function DocsCodeTabsShell({
  tabs,
  defaultTab,
  group,
  className,
}: DocsCodeTabsShellProps) {
  const t = useDocsText();
  const ids = tabs.map((tab) => tab.id);
  const [active, setActive] = useTabGroup(
    group,
    ids,
    defaultTab || tabs[0]?.id,
  );
  const baseId = useId().replace(/:/g, "");

  return (
    <div className={cn("space-y-0", className)}>
      <DocsTabStrip
        tabs={tabs.map((tab) => ({ id: tab.id, label: tab.label }))}
        active={active}
        onSelect={setActive}
        baseId={baseId}
        label={t("Code examples")}
        // Same -mx/px pair as components/history/history-view-tabs.tsx, so the
        // scrolled strip still starts flush with the panel edge.
        className="-mx-4 px-4 sm:mx-0 sm:px-0"
      />
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={panelDomId(baseId, tab.id)}
          aria-labelledby={tabDomId(baseId, tab.id)}
          tabIndex={0}
          hidden={active !== tab.id}
        >
          {tab.content}
        </div>
      ))}
    </div>
  );
}
