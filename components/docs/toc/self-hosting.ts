import type { TocItem } from "../docs-types";

/** The sections of /docs/self-hosting, in page order. */
export const toc: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "image-or-build", label: "Prebuilt image or your own build" },
  { id: "hardware", label: "Hardware Requirements" },
  { id: "prerequisites", label: "Prerequisites" },
  { id: "clone", label: "Clone and Configure" },
  { id: "env", label: "Create .env" },
  { id: "docker", label: "docker-compose" },
  { id: "managed-postgres", label: "Using a managed PostgreSQL", level: 2 },
  { id: "start", label: "Start the Stack" },
  { id: "health", label: "Health check", level: 2 },
  { id: "api-v3-sunset", label: "Retiring API v3 (optional)", level: 2 },
  { id: "operations", label: "Common operations", level: 2 },
  { id: "admin", label: "First Admin User" },
  { id: "network-egress", label: "Network egress" },
  { id: "troubleshooting", label: "Troubleshooting" },
  { id: "locked-out", label: "Locked out of your own instance", level: 2 },
  { id: "next", label: "Next" },
];
