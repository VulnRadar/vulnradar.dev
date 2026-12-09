import { CodeBlock } from "./docs-code-block";
import { DocsCodeTabsShell } from "./docs-code-tabs-shell";

interface CodeTab {
  id: string;
  label: string;
  language: string;
  code: string;
}

interface DocsCodeTabsProps {
  tabs: CodeTab[];
  defaultTab?: string;
  /** Tab sets sharing a group switch together and remember the choice. */
  group?: string;
  className?: string;
}

/**
 * The three languages always read the same, whatever a call site typed, so a
 * reader who picks Python on one page finds "Python" on the next.
 */
const FIXED_LANGUAGE_LABELS: Record<string, string> = {
  curl: "curl",
  javascript: "JavaScript",
  python: "Python",
};

/**
 * Language tabs over code blocks. A server component: it highlights each
 * block and passes them to DocsCodeTabsShell, which owns the tab state. Not
 * for a client component to import, for the reason CodeBlock gives.
 */
export function DocsCodeTabs({ tabs, ...rest }: DocsCodeTabsProps) {
  return (
    <DocsCodeTabsShell
      {...rest}
      tabs={tabs.map((tab) => ({
        id: tab.id,
        label: FIXED_LANGUAGE_LABELS[tab.id] ?? tab.label,
        content: <CodeBlock code={tab.code} language={tab.language} />,
      }))}
    />
  );
}
