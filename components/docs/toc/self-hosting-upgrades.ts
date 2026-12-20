import type { TocItem } from "../docs-types";

/** The sections of /docs/self-hosting/upgrades, in page order. */
export const toc: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "before", label: "Before you start" },
  { id: "backups", label: "Backups" },
  { id: "take-a-backup", label: "Take a backup", level: 2 },
  { id: "schedule-backups", label: "Schedule backups", level: 2 },
  { id: "what-a-backup-holds", label: "What a backup holds", level: 2 },
  { id: "backup-env", label: "Backup environment variables", level: 2 },
  { id: "key-rotation", label: "Rotating the encryption key", level: 2 },
  { id: "restore", label: "Restore a backup" },
  { id: "upgrade", label: "Upgrade" },
  {
    id: "moved-addresses",
    label: "Addresses that moved in 4.0.0",
    level: 2,
  },
  { id: "in-app-updater", label: "The in-app updater", level: 2 },
  { id: "rollback", label: "Roll back" },
  { id: "migration", label: "Schema migration" },
  { id: "side-by-side-clone", label: "Side-by-side clone", level: 2 },
  { id: "version", label: "Version check" },
  { id: "diagnostics", label: "Database diagnostics and repair" },
  { id: "next", label: "Next" },
];
