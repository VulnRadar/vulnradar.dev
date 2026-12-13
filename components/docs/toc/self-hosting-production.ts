import type { TocItem } from "../docs-types";

/** The sections of /docs/self-hosting/production, in page order. */
export const toc: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "before", label: "Before you start" },
  { id: "tls", label: "TLS behind a reverse proxy" },
  {
    id: "client-ips",
    label: "Client IPs behind more than one proxy",
    level: 2,
  },
  { id: "database-tls", label: "TLS to the database", level: 2 },
  { id: "email", label: "Email (SMTP)" },
  { id: "stripe", label: "Stripe billing" },
  { id: "stripe-dashboard", label: "Option A: Stripe dashboard", level: 2 },
  { id: "stripe-endpoint", label: "Option B: auto-setup endpoint", level: 2 },
  { id: "ai", label: "AI providers" },
  { id: "offsite-backups", label: "Off-site backups" },
  { id: "offsite-targets", label: "Targets and presets", level: 2 },
  { id: "offsite-encryption", label: "Only encrypted backups leave", level: 2 },
  { id: "offsite-retention", label: "Retention", level: 2 },
  {
    id: "offsite-private-network",
    label: "Storage on your own network",
    level: 2,
  },
  { id: "offsite-sftp", label: "SFTP host key pinning", level: 2 },
  { id: "offsite-cli", label: "The standalone script", level: 2 },
  {
    id: "offsite-restore",
    label: "Restoring when the database is gone",
    level: 2,
  },
  { id: "node-host", label: "Running on a Node host" },
  { id: "start-command", label: "Start it with npm start", level: 2 },
  { id: "systemd", label: "systemd", level: 2 },
  { id: "pm2", label: "PM2", level: 2 },
  { id: "renaming", label: "Renaming a fork" },
  { id: "checklist", label: "Hardening checklist" },
  { id: "troubleshooting", label: "Troubleshooting" },
  { id: "next", label: "Next" },
];
