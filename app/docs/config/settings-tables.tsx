"use client";

import { useState } from "react";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { useDocsText } from "@/components/docs/docs-context";
import { DocsDetails } from "@/components/docs/docs-page-blocks";
import { DocsTable } from "@/components/docs/docs-table";

export type SettingsRow = {
  setting: string;
  /** The admin panel's name for it, searched along with the key and the help. */
  label: string;
  tier: string;
  type: string;
  default: string;
  description: string;
};

export interface SettingsGroup {
  /** The anchor, which is also an entry in the page's table of contents. */
  id: string;
  title: string;
  rows: SettingsRow[];
}

/** A row matches when every word of the query is in its key, label or help. */
export function rowMatches(row: SettingsRow, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack =
    `${row.setting} ${row.label} ${row.description}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/**
 * Every settings group as a table in a <details> that starts open, with one
 * box above them that filters all the tables by key, label and help.
 *
 * The groups are plain data from the server and are rendered in full on the
 * first pass, so the tables are in the HTML for a reader without JavaScript
 * and for search, and typing only narrows what is already there.
 */
export function SettingsTables({ groups }: { groups: SettingsGroup[] }) {
  const t = useDocsText();
  const columns = [
    { key: "setting", header: t("Setting"), className: "font-mono" },
    { key: "tier", header: t("Tier") },
    { key: "type", header: t("Type") },
    { key: "default", header: t("Default") },
    { key: "description", header: t("Description") },
  ];
  const [query, setQuery] = useState("");
  const filtering = query.trim() !== "";

  const shown = groups
    .map((group) => ({
      ...group,
      rows: group.rows.filter((row) => rowMatches(row, query)),
    }))
    .filter((group) => group.rows.length > 0);
  const total = shown.reduce((n, group) => n + group.rows.length, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <ListSearchInput
          value={query}
          onChange={setQuery}
          placeholder={t("Filter settings by key, label or help")}
          label={t("Filter the settings tables")}
        />
        {filtering && (
          <p
            role="status"
            className="text-[13px] leading-relaxed text-muted-foreground"
          >
            {total === 0
              ? t("No setting matches.")
              : t("Matching settings: {count}", { count: total })}
          </p>
        )}
      </div>
      {shown.map((group) => (
        <DocsDetails
          key={group.id}
          id={group.id}
          summary={`${group.title} (${group.rows.length})`}
          open
        >
          <DocsTable
            caption={t("{group} settings", { group: group.title })}
            columns={columns}
            data={group.rows.map((row) => ({
              ...row,
              tier: row.tier === "Build" ? t("Build") : t("Runtime"),
            }))}
          />
        </DocsDetails>
      ))}
    </div>
  );
}
