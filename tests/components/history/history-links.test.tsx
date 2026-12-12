// @vitest-environment jsdom
/**
 * The links other pages build into a scan. v4 takes only the public id, and
 * the numeric one is the sequential primary key, so neither a team panel nor
 * the admin feedback tables may hand it out as a `?scan=` or build an API URL
 * from it.
 */
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { TeamMemberScans } from "@/components/teams/team-member-scans";

const MEMBER = {
  id: 9,
  email: "m@example.test",
  name: "Mo",
  role: "member",
  joined_at: "2026-01-01T00:00:00Z",
};

function panel(scans: object[]) {
  render(
    <Intl>
      <TeamMemberScans
        member={MEMBER as never}
        scans={scans as never}
        loading={false}
        page={1}
        pageSize={10}
        totalPages={1}
        paginatedScans={scans as never}
        onClose={() => {}}
        onPageChange={() => {}}
        onPageSizeChange={() => {}}
      />
    </Intl>,
  );
}

const row = (over: object) => ({
  id: 456,
  url: "https://a.example.test",
  scanned_at: "2026-12-01T00:00:00Z",
  findings_count: 2,
  ...over,
});

describe("team member scans", () => {
  it("links each scan by its public id", () => {
    panel([row({ public_id: "d".repeat(32) })]);
    expect(
      screen.getByRole("link", { name: /View/ }).getAttribute("href"),
    ).toBe(`/history?scan=${"d".repeat(32)}`);
  });

  it("falls back to the numeric id only for a row that has no public id", () => {
    panel([row({ public_id: null })]);
    expect(
      screen.getByRole("link", { name: /View/ }).getAttribute("href"),
    ).toBe("/history?scan=456");
  });
});

describe("the admin AI tag candidates table", () => {
  const source = fs
    .readFileSync(
      path.join(
        __dirname,
        "../../../components/admin/features/engine-feedback-manager.tsx",
      ),
      "utf8",
    )
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

  it("opens an example scan in the staff inspector, never an API URL", () => {
    expect(source).not.toMatch(/API\.HISTORY/);
    expect(source.match(/ROUTES\.ADMIN_SCAN\(ex\.scanId\)/g)).toHaveLength(2);
  });
});
