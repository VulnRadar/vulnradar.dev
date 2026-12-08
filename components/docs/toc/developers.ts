import type { TocItem } from "../docs-types";

/** The sections of /docs/developers, in page order. */
export const toc: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "finding-types", label: "Finding Types API" },
  { id: "building-sdks", label: "Building SDKs" },
  { id: "sdk-checklist", label: "SDK Checklist" },
  { id: "development", label: "Development Guide" },
  { id: "prerequisites", label: "Prerequisites" },
  { id: "node-version-policy", label: "Node Version Policy" },
  { id: "quick-start", label: "Quick Start" },
  { id: "scripts", label: "Scripts" },
  { id: "tests", label: "Tests", level: 2 },
  { id: "linting", label: "Linting" },
  { id: "typecheck", label: "Type Checking" },
  { id: "commits", label: "Commit Conventions" },
  { id: "pull-requests", label: "Pull Request Process" },
  { id: "structure", label: "Project Structure" },
  { id: "adding-an-api-route", label: "Adding a new API route" },
  { id: "pitfalls", label: "Common Pitfalls" },
  { id: "debugging", label: "Debugging" },
  { id: "contributing", label: "Contributing" },
];
