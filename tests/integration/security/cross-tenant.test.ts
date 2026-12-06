import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { NextRequest } from "next/server";
import {
  REPO_ROOT,
  routeFile,
  type RouteMethod,
} from "../../_helpers/api-routes";
import { clearSettings, describeIntegration, setSettings } from "../_db";
import {
  createModerator,
  dropTenants,
  joinAsViewer,
  privateValues,
  seedTenants,
  snapshotOf,
  type Tenant,
  type Tenants,
} from "./_tenants";

/**
 * Cross-tenant isolation, proved against the real schema (ATK-1,
 * tm-cross-tenant-integration).
 *
 * The unit tier fakes pool.query, so a "404 for another user's id" test there
 * proves the route's branch and nothing about its WHERE clause: delete
 * `AND user_id = $n` from the SQL and the faked pool answers exactly as
 * before. Here every handler runs its own queries against Postgres. A owns one
 * row of each per-user resource (tests/integration/security/_tenants.ts) and
 * each route is called four ways:
 *
 *   - with no session: the route's 401 (or the refusal it documents instead);
 *   - as B, a stranger: the route's 403 or 404, or for a list or a bulk
 *     action B's own empty answer;
 *   - as B made a viewer on A's team T: the team-shared rows (scan, schedule,
 *     webhook, domain) read, every write is refused, and nothing that is not
 *     shared with the team becomes readable through it;
 *   - as A: success, so a row that answers 404 to everybody cannot pass the
 *     first three for the wrong reason.
 *
 * A refusal must also keep A's data out of its body, and leave every row of
 * A's exactly as it was, which snapshotOf reads back whole before and after.
 *
 * getSession is the mock that decides who is calling. The others only stop a
 * handler reaching outside the process (mail, the Browserbase API and its CDP
 * socket, the request scope that next/headers needs) and never answer an
 * access question. pg is real throughout.
 */

const caller = vi.hoisted(() => ({
  current: null as null | {
    userId: number;
    email: string;
    name: string | null;
    tosAcceptedAt: string | null;
    role: string;
  },
}));

// The barrel at @/lib/auth re-exports getSession from this module, so one mock
// covers the routes that import either.
vi.mock("@/lib/auth/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/auth")>()),
  getSession: async () => caller.current,
}));
vi.mock("server-only", () => ({}));
// No request scope to read an address or a user agent from.
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.30",
  getUserAgent: async () => "integration-test",
}));
vi.mock("@/lib/email/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/email")>()),
  sendEmail: vi.fn(async () => ({ success: true })),
}));
vi.mock("@/lib/notifications/notifications", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/notifications/notifications")
  >()),
  sendNotificationEmail: vi.fn(async () => undefined),
}));
// The browser-session routes answer 503 before looking at the caller when no
// Browserbase key is configured, and CI has none. The client and the CDP
// capture are the third-party side of those routes; the ownership lookup they
// guard is the browser_sessions table, which stays real.
vi.mock("@/lib/config/server-constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/server-constants")>()),
  BROWSERBASE_ENABLED: true,
}));
vi.mock("@/lib/browserbase/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/browserbase/client")>()),
  getBrowserSession: vi.fn(async (id: string) => ({ id, status: "RUNNING" })),
  getBrowserLiveUrls: vi.fn(async () => null),
  getBrowserSessionLogs: vi.fn(async () => []),
  endBrowserSession: vi.fn(async () => undefined),
}));
vi.mock("@/lib/browserbase/network-capture", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/browserbase/network-capture")
  >()),
  getLiveNetworkRequests: vi.fn(async () => []),
  stopLiveNetworkCapture: vi.fn(),
}));

type Handler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> },
) => Promise<Response>;

interface Call {
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
}

/** A read the team grants: B as a viewer gets it, minus anything in hidden. */
interface TeamRead {
  read: number;
  hidden?: (t: Tenants) => Array<[string, string]>;
}

interface Row {
  name: string;
  /** The pre-4.0 route directory under app/api/v3, resolved through routeFile. */
  tail: string;
  method: RouteMethod;
  call?: (t: Tenants) => Call;
  /** Defaults to 401. */
  anonymous?: number;
  stranger: number;
  /** A number is a refusal with that status. */
  viewer: number | TeamRead;
  owner: {
    status: number | readonly number[];
    /** Whether A's call writes to A's data. "either" when it depends on the network. */
    changes: boolean | "either";
    shows?: (t: Tenants) => string[];
    /** The route is staff-only, so the success pass is a moderator, not A. */
    asStaff?: true;
  };
  /**
   * Billing on and A on the free plan. The result-panel refresh routes then
   * stop A at their 402 plan gate, which sits after the ownership check: that
   * proves A got past it without the route resolving DNS, sweeping ports or
   * opening a browser.
   */
  billing?: true;
}

const id = (n: number) => String(n);
const hideShareToken = (t: Tenants): Array<[string, string]> => [
  ["the share token", t.scan.shareToken],
];

const ROWS: Row[] = [
  // ── scans ──────────────────────────────────────────────────────────
  {
    name: "GET history/[id], a team-shared scan",
    tail: "history/[id]",
    method: "GET",
    call: (t) => ({ params: { id: t.scan.publicId } }),
    stranger: 404,
    viewer: { read: 200, hidden: hideShareToken },
    owner: { status: 200, changes: false, shows: (t) => [t.scan.notes] },
  },
  {
    name: "GET history/[id], a personal scan",
    tail: "history/[id]",
    method: "GET",
    call: (t) => ({ params: { id: t.personalScan.publicId } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: false, shows: (t) => [t.host] },
  },
  {
    name: "PATCH history/[id]",
    tail: "history/[id]",
    method: "PATCH",
    call: (t) => ({
      params: { id: t.scan.publicId },
      body: { notes: "rewritten by the caller" },
    }),
    stranger: 404,
    viewer: 403,
    owner: { status: 200, changes: true },
  },
  {
    name: "DELETE history/[id]",
    tail: "history/[id]",
    method: "DELETE",
    call: (t) => ({ params: { id: t.scan.publicId } }),
    stranger: 404,
    viewer: 403,
    owner: { status: 200, changes: true },
  },
  {
    name: "DELETE history/[id]/delete",
    tail: "history/[id]/delete",
    method: "DELETE",
    call: (t) => ({ params: { id: t.scan.publicId } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },
  {
    name: "POST history/[id]/dns",
    tail: "history/[id]/dns",
    method: "POST",
    call: (t) => ({ params: { id: t.scan.publicId } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 402, changes: false },
    billing: true,
  },
  {
    name: "POST history/[id]/ports",
    tail: "history/[id]/ports",
    method: "POST",
    call: (t) => ({ params: { id: t.scan.publicId } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 402, changes: false },
    billing: true,
  },
  {
    name: "POST history/[id]/screenshot",
    tail: "history/[id]/screenshot",
    method: "POST",
    call: (t) => ({ params: { id: t.scan.publicId } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 402, changes: false },
    billing: true,
  },
  {
    name: "GET history/[id]/report",
    tail: "history/[id]/report",
    method: "GET",
    call: (t) => ({
      params: { id: t.scan.publicId },
      query: { format: "json" },
    }),
    stranger: 404,
    viewer: { read: 200, hidden: hideShareToken },
    owner: { status: 200, changes: false, shows: (t) => [t.host] },
  },
  {
    name: "POST history/[id]/summary",
    tail: "history/[id]/summary",
    method: "POST",
    call: (t) => ({ params: { id: t.scan.publicId } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: false, shows: (t) => [t.scan.aiSummary] },
  },
  {
    name: "POST history/[id]/share",
    tail: "history/[id]/share",
    method: "POST",
    call: (t) => ({
      params: { id: t.scan.publicId },
      body: { expiresInDays: 7 },
    }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true, shows: (t) => [t.scan.shareToken] },
  },
  {
    name: "DELETE history/[id]/share",
    tail: "history/[id]/share",
    method: "DELETE",
    call: (t) => ({ params: { id: t.scan.publicId } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },
  {
    name: "PUT history/[id]/share/publicly-listed",
    tail: "history/[id]/share/publicly-listed",
    method: "PUT",
    call: (t) => ({
      params: { id: t.scan.publicId },
      body: { publiclyListed: true },
    }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },
  {
    name: "GET shares",
    tail: "shares",
    method: "GET",
    stranger: 200,
    viewer: 200,
    owner: { status: 200, changes: false, shows: (t) => [t.scan.shareToken] },
  },
  {
    name: "GET history",
    tail: "history",
    method: "GET",
    stranger: 200,
    viewer: 200,
    owner: { status: 200, changes: false, shows: (t) => [t.scan.publicId] },
  },
  {
    name: "DELETE history (clear all)",
    tail: "history",
    method: "DELETE",
    stranger: 200,
    viewer: 200,
    owner: { status: 200, changes: true },
  },
  {
    name: "GET scan/tags",
    tail: "scan/tags",
    method: "GET",
    stranger: 200,
    viewer: 200,
    owner: { status: 200, changes: false, shows: (t) => [t.scan.tag] },
  },
  {
    name: "POST scan/tags, removing A's tag",
    tail: "scan/tags",
    method: "POST",
    call: (t) => ({
      body: { scanId: t.scan.publicId, tag: t.scan.tag, action: "remove" },
    }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },
  {
    // Anonymous callers are answered 404 here, not 401: the route serves a
    // public scan's screenshot with no session, and A's scan is private.
    name: "GET scan/screenshot/[id]",
    tail: "scan/screenshot/[id]",
    method: "GET",
    call: (t) => ({ params: { id: t.scan.publicId } }),
    anonymous: 404,
    stranger: 404,
    viewer: { read: 200 },
    owner: { status: 200, changes: false },
  },
  {
    name: "GET teams/member-scans",
    tail: "teams/member-scans",
    method: "GET",
    call: (t) => ({ query: { teamId: id(t.teamId), userId: id(t.a.id) } }),
    stranger: 403,
    viewer: { read: 200, hidden: hideShareToken },
    owner: { status: 200, changes: false, shows: (t) => [t.host] },
  },
  {
    name: "GET domains/[id]/scans",
    tail: "domains/[id]/scans",
    method: "GET",
    call: (t) => ({ params: { id: id(t.domain.id) } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: false, shows: (t) => [t.scan.publicId] },
  },
  {
    name: "PATCH domains/[id]/scans, revoking every share on the domain",
    tail: "domains/[id]/scans",
    method: "PATCH",
    call: (t) => ({
      params: { id: id(t.domain.id) },
      body: { action: "revoke-shares" },
    }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },

  // ── schedules ──────────────────────────────────────────────────────
  {
    name: "GET schedules",
    tail: "schedules",
    method: "GET",
    stranger: 200,
    viewer: { read: 200 },
    owner: { status: 200, changes: false, shows: (t) => [t.schedule.url] },
  },
  {
    name: "PATCH schedules",
    tail: "schedules",
    method: "PATCH",
    call: (t) => ({ body: { id: t.schedule.id, active: false } }),
    stranger: 404,
    viewer: 403,
    owner: { status: 200, changes: true },
  },
  {
    // A stranger is told success, the same answer as for an id that does not
    // exist, and nothing is deleted.
    name: "DELETE schedules",
    tail: "schedules",
    method: "DELETE",
    call: (t) => ({ body: { id: t.schedule.id } }),
    stranger: 200,
    viewer: 403,
    owner: { status: 200, changes: true },
  },

  // ── webhooks ───────────────────────────────────────────────────────
  {
    name: "GET webhooks",
    tail: "webhooks",
    method: "GET",
    stranger: 200,
    // The URL is a credential (a Slack or Discord path posts into a channel),
    // so a member who may not edit the hook does not get it.
    viewer: {
      read: 200,
      hidden: (t) => [["the webhook's URL", t.webhook.url]],
    },
    owner: { status: 200, changes: false, shows: (t) => [t.webhook.url] },
  },
  {
    name: "PATCH webhooks/[id]",
    tail: "webhooks/[id]",
    method: "PATCH",
    call: (t) => ({
      params: { id: id(t.webhook.id) },
      body: { name: "renamed by the caller" },
    }),
    stranger: 404,
    viewer: 403,
    owner: { status: 200, changes: true },
  },
  {
    name: "DELETE webhooks",
    tail: "webhooks",
    method: "DELETE",
    call: (t) => ({ body: { id: t.webhook.id } }),
    stranger: 404,
    viewer: 403,
    owner: { status: 200, changes: true },
  },
  {
    name: "POST webhooks/[id]/rotate-secret",
    tail: "webhooks/[id]/rotate-secret",
    method: "POST",
    call: (t) => ({ params: { id: id(t.webhook.id) } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },
  {
    name: "GET webhooks/[id]/deliveries",
    tail: "webhooks/[id]/deliveries",
    method: "GET",
    call: (t) => ({ params: { id: id(t.webhook.id) } }),
    stranger: 404,
    viewer: {
      read: 200,
      hidden: (t) => [
        ["the delivery's response", t.webhook.deliverySnippet],
        ["the webhook's URL", t.webhook.url],
      ],
    },
    owner: {
      status: 200,
      changes: false,
      shows: (t) => [t.webhook.deliverySnippet],
    },
  },
  {
    // The owner is refused too, but at the SSRF check on the stored address
    // (a private IP), after the access check and before anything is sent.
    name: "PATCH webhooks (test delivery)",
    tail: "webhooks",
    method: "PATCH",
    call: (t) => ({ body: { id: t.webhook.id } }),
    stranger: 404,
    viewer: 403,
    owner: { status: 400, changes: false },
  },

  // ── API keys ───────────────────────────────────────────────────────
  {
    name: "GET keys",
    tail: "keys",
    method: "GET",
    stranger: 200,
    viewer: 200,
    owner: { status: 200, changes: false, shows: (t) => [t.apiKey.name] },
  },
  {
    name: "POST keys/[id]/revoke",
    tail: "keys/[id]/revoke",
    method: "POST",
    call: (t) => ({ params: { id: id(t.apiKey.id) } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },
  {
    name: "POST keys/[id]/rotate",
    tail: "keys/[id]/rotate",
    method: "POST",
    call: (t) => ({ params: { id: id(t.apiKey.id) } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },
  {
    name: "POST keys/[id]/reset-binding",
    tail: "keys/[id]/reset-binding",
    method: "POST",
    call: (t) => ({ params: { id: id(t.apiKey.id) } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },

  // ── domains ────────────────────────────────────────────────────────
  {
    name: "GET domains",
    tail: "domains",
    method: "GET",
    stranger: 200,
    viewer: { read: 200 },
    owner: { status: 200, changes: false, shows: (t) => [t.host] },
  },
  {
    name: "PATCH domains/[id], unsharing it",
    tail: "domains/[id]",
    method: "PATCH",
    call: (t) => ({ params: { id: id(t.domain.id) }, body: { teamId: null } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },
  {
    name: "DELETE domains",
    tail: "domains",
    method: "DELETE",
    call: (t) => ({ query: { id: id(t.domain.id) } }),
    stranger: 404,
    viewer: 403,
    owner: { status: 200, changes: true },
  },
  {
    // A's own check resolves DNS for a name under .test, so it ends verified,
    // failed (200) or unresolvable (503) depending on the runner's resolver.
    name: "POST domains/[id]/verify",
    tail: "domains/[id]/verify",
    method: "POST",
    call: (t) => ({ params: { id: id(t.domain.id) } }),
    stranger: 404,
    viewer: 403,
    owner: { status: [200, 503], changes: "either" },
  },
  {
    name: "GET domains/[id]/block",
    tail: "domains/[id]/block",
    method: "GET",
    call: (t) => ({ params: { id: id(t.domain.id) } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: false, shows: (t) => [t.host] },
  },
  {
    // A's block already stands, so A's own POST is a no-op that reports it.
    name: "POST domains/[id]/block",
    tail: "domains/[id]/block",
    method: "POST",
    call: (t) => ({ params: { id: id(t.domain.id) }, body: {} }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: false, shows: (t) => [t.host] },
  },
  {
    name: "DELETE domains/[id]/block",
    tail: "domains/[id]/block",
    method: "DELETE",
    call: (t) => ({ params: { id: id(t.domain.id) } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },

  // ── support tickets ────────────────────────────────────────────────
  {
    // Being on A's team grants nothing on a ticket: only an explicit share
    // does, and B has none.
    name: "GET support-tickets/[id]",
    tail: "support-tickets/[id]",
    method: "GET",
    call: (t) => ({ params: { id: id(t.ticket.id) } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: false, shows: (t) => [t.ticket.body] },
  },
  {
    name: "POST support-tickets/[id] (reply)",
    tail: "support-tickets/[id]",
    method: "POST",
    call: (t) => ({
      params: { id: id(t.ticket.id) },
      body: { message: "a reply from the caller" },
    }),
    stranger: 404,
    viewer: 404,
    owner: { status: 201, changes: true },
  },
  {
    name: "PATCH support-tickets/[id] (status)",
    tail: "support-tickets/[id]",
    method: "PATCH",
    call: (t) => ({
      params: { id: id(t.ticket.id) },
      body: { status: "resolved" },
    }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },
  {
    name: "GET support-tickets/[id]/shares",
    tail: "support-tickets/[id]/shares",
    method: "GET",
    call: (t) => ({ params: { id: id(t.ticket.id) } }),
    stranger: 403,
    viewer: 403,
    owner: { status: 200, changes: false, shows: (t) => [t.c.email] },
  },
  {
    name: "POST support-tickets/[id]/shares",
    tail: "support-tickets/[id]/shares",
    method: "POST",
    call: (t) => ({
      params: { id: id(t.ticket.id) },
      body: { userId: t.b.id },
    }),
    stranger: 403,
    viewer: 403,
    owner: { status: 201, changes: true },
  },
  {
    name: "DELETE support-tickets/[id]/shares",
    tail: "support-tickets/[id]/shares",
    method: "DELETE",
    call: (t) => ({
      params: { id: id(t.ticket.id) },
      query: { userId: id(t.c.id) },
    }),
    stranger: 403,
    viewer: 403,
    owner: { status: 200, changes: true },
  },
  {
    // The German text is cached on the message, so A's call needs no model.
    name: "POST support-tickets/[id]/translate",
    tail: "support-tickets/[id]/translate",
    method: "POST",
    call: (t) => ({
      params: { id: id(t.ticket.id) },
      body: { messageId: t.ticket.messageId, locale: "de" },
    }),
    stranger: 404,
    viewer: 404,
    owner: {
      status: 200,
      changes: false,
      shows: (t) => [t.ticket.translation],
    },
  },
  {
    name: "GET support-tickets",
    tail: "support-tickets",
    method: "GET",
    stranger: 200,
    viewer: 200,
    owner: { status: 200, changes: false, shows: (t) => [t.ticket.subject] },
  },

  // ── AI conversations ───────────────────────────────────────────────
  {
    // Anonymous chat is allowed, so no session is not a 401; it still cannot
    // write over a thread a signed-in user owns.
    name: "POST ai/conversations, over A's thread",
    tail: "ai/conversations",
    method: "POST",
    call: (t) => ({
      body: {
        sessionId: t.conversation.sessionId,
        messages: [{ role: "user", content: "overwritten by the caller" }],
      },
    }),
    anonymous: 404,
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },
  {
    name: "GET ai/conversations?id (staff only)",
    tail: "ai/conversations",
    method: "GET",
    call: (t) => ({ query: { id: id(t.conversation.id) } }),
    anonymous: 403,
    stranger: 403,
    viewer: 403,
    owner: {
      status: 200,
      changes: false,
      shows: (t) => [t.conversation.content],
      asStaff: true,
    },
  },

  // ── browser sessions ───────────────────────────────────────────────
  {
    name: "GET browser/sessions?id",
    tail: "browser/sessions",
    method: "GET",
    call: (t) => ({ query: { id: t.browserSessionId } }),
    stranger: 403,
    viewer: 403,
    owner: { status: 200, changes: false },
  },
  {
    name: "GET browser/sessions/logs?id",
    tail: "browser/sessions/logs",
    method: "GET",
    call: (t) => ({ query: { id: t.browserSessionId } }),
    stranger: 403,
    viewer: 403,
    owner: { status: 200, changes: false },
  },
  {
    name: "DELETE browser/sessions?id",
    tail: "browser/sessions",
    method: "DELETE",
    call: (t) => ({ query: { id: t.browserSessionId } }),
    stranger: 403,
    viewer: 403,
    owner: { status: 200, changes: true },
  },

  // ── teams and invitations ──────────────────────────────────────────
  {
    name: "GET teams/members",
    tail: "teams/members",
    method: "GET",
    call: (t) => ({ query: { teamId: id(t.teamId) } }),
    stranger: 403,
    viewer: { read: 200 },
    owner: { status: 200, changes: false, shows: (t) => [t.invite.email] },
  },
  {
    name: "DELETE teams/members, cancelling T's invitation",
    tail: "teams/members",
    method: "DELETE",
    call: (t) => ({ body: { teamId: t.teamId, inviteId: t.invite.id } }),
    stranger: 403,
    viewer: 403,
    owner: { status: 200, changes: true },
  },
  {
    // B manages a team of their own and names it, with T's invitation id.
    // The DELETE is scoped to the team B named, so B is told success and
    // nothing goes. A is not on B's team, so A is refused here as well; the
    // row above is this one's positive control.
    name: "DELETE teams/members, T's invitation through B's own team",
    tail: "teams/members",
    method: "DELETE",
    call: (t) => ({ body: { teamId: t.bTeamId, inviteId: t.invite.id } }),
    stranger: 200,
    viewer: 200,
    owner: { status: 403, changes: false },
  },
  {
    name: "GET teams/invitations",
    tail: "teams/invitations",
    method: "GET",
    stranger: 200,
    viewer: 200,
    owner: { status: 200, changes: false, shows: (t) => [t.cTeamName] },
  },
  {
    name: "DELETE teams/invitations, declining A's invitation",
    tail: "teams/invitations",
    method: "DELETE",
    call: (t) => ({ body: { inviteId: t.inviteToA.id } }),
    stranger: 404,
    viewer: 404,
    owner: { status: 200, changes: true },
  },
  {
    name: "PATCH teams (rename)",
    tail: "teams",
    method: "PATCH",
    call: (t) => ({ body: { teamId: t.teamId, name: "Renamed by caller" } }),
    stranger: 403,
    viewer: 403,
    owner: { status: 200, changes: true },
  },
  {
    name: "DELETE teams",
    tail: "teams",
    method: "DELETE",
    call: (t) => ({ body: { teamId: t.teamId } }),
    stranger: 403,
    viewer: 403,
    owner: { status: 200, changes: true },
  },
];

const handlers = new Map<string, Handler>();
for (const row of ROWS) {
  const key = `${row.method} ${row.tail}`;
  if (handlers.has(key)) continue;
  const file = routeFile(row.tail);
  const mod = (await import(join(REPO_ROOT, file))) as Record<string, unknown>;
  const handler = mod[row.method];
  if (typeof handler !== "function") {
    throw new Error(`${file} does not export ${row.method}`);
  }
  handlers.set(key, handler as Handler);
}

const BASE_SETTINGS = {
  BILLING_ENABLED: false,
  FEATURE_TEAMS: true,
  FEATURE_WEBHOOKS: true,
  FEATURE_SCHEDULED_SCANS: true,
  FEATURE_DOMAIN_VERIFICATION: true,
  FEATURE_API_KEYS: true,
  ENFORCE_STAFF_2FA: false,
  PAUSE_SCANNING: false,
  MAINTENANCE_MODE: false,
} as const;

function signIn(user: Tenant | null, role = "user"): void {
  caller.current = user
    ? {
        userId: user.id,
        email: user.email,
        name: user.name,
        tosAcceptedAt: new Date().toISOString(),
        role,
      }
    : null;
}

async function invoke(
  row: Row,
  t: Tenants,
): Promise<{ status: number; body: string }> {
  const call = row.call?.(t) ?? {};
  const params = call.params ?? {};
  const path = `/api/v3/${row.tail}`.replace(/\[(\w+)\]/g, (_, name) =>
    encodeURIComponent(params[name] ?? name),
  );
  const url = new URL(path, "http://localhost");
  for (const [name, value] of Object.entries(call.query ?? {})) {
    url.searchParams.set(name, value);
  }
  const request =
    call.body === undefined
      ? new NextRequest(url, { method: row.method })
      : new NextRequest(url, {
          method: row.method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(call.body),
        });
  const handler = handlers.get(`${row.method} ${row.tail}`)!;
  const res = await handler(request, { params: Promise.resolve(params) });
  return { status: res.status, body: await res.text() };
}

function expectNothingOfA(body: string, t: Tenants, label: string): void {
  for (const [what, value] of privateValues(t)) {
    expect(body, `${label} put ${what} in its body`).not.toContain(value);
  }
  expect(body, `${label} put A's user id in its body`).not.toMatch(
    new RegExp(
      `"(?:userId|user_id|ownerId|owner_id)"\\s*:\\s*${t.a.id}(?!\\d)`,
    ),
  );
}

async function expectRefused(
  row: Row,
  t: Tenants,
  status: number,
  who: string,
): Promise<void> {
  const label = `${row.name} as ${who}`;
  const before = await snapshotOf(t);
  const res = await invoke(row, t);
  expect(res.status, `${label}: ${res.body}`).toBe(status);
  expectNothingOfA(res.body, t, label);
  expect(await snapshotOf(t), `${label} changed A's data`).toEqual(before);
}

const worlds: Tenants[] = [];
const extraUsers: number[] = [];

async function world(): Promise<Tenants> {
  const t = await seedTenants();
  worlds.push(t);
  return t;
}

async function applySettings(row: Row): Promise<void> {
  await setSettings({
    ...BASE_SETTINGS,
    BILLING_ENABLED: row.billing === true,
  });
}

describeIntegration("cross-tenant isolation, one row of each resource", () => {
  beforeEach(() => {
    caller.current = null;
  });

  afterEach(async () => {
    caller.current = null;
    for (const t of worlds.splice(0)) {
      await dropTenants(t, extraUsers.splice(0));
    }
    await clearSettings();
  });

  describe("with no session", () => {
    for (const row of ROWS) {
      it(row.name, async () => {
        await applySettings(row);
        const t = await world();
        signIn(null);
        await expectRefused(row, t, row.anonymous ?? 401, "nobody");
      });
    }
  });

  describe("as B, a stranger to A and to A's team", () => {
    for (const row of ROWS) {
      it(row.name, async () => {
        await applySettings(row);
        const t = await world();
        signIn(t.b);
        await expectRefused(row, t, row.stranger, "a stranger");
      });
    }
  });

  describe("as B, a viewer on A's team", () => {
    for (const row of ROWS) {
      it(row.name, async () => {
        await applySettings(row);
        const t = await world();
        await joinAsViewer(t);
        signIn(t.b);
        if (typeof row.viewer === "number") {
          await expectRefused(row, t, row.viewer, "a team viewer");
          return;
        }
        const label = `${row.name} as a team viewer`;
        const before = await snapshotOf(t);
        const res = await invoke(row, t);
        expect(res.status, `${label}: ${res.body}`).toBe(row.viewer.read);
        for (const [what, value] of row.viewer.hidden?.(t) ?? []) {
          expect(res.body, `${label} put ${what} in its body`).not.toContain(
            value,
          );
        }
        expect(await snapshotOf(t), `${label} changed A's data`).toEqual(
          before,
        );
      });
    }
  });

  describe("as A, the owner (or staff, for a staff-only read)", () => {
    for (const row of ROWS) {
      it(row.name, async () => {
        await applySettings(row);
        const t = await world();
        // B on the team as well, so sharing a ticket with a teammate has one.
        await joinAsViewer(t);
        if (row.owner.asStaff) {
          const staff = await createModerator();
          extraUsers.push(staff.id);
          signIn(staff, "moderator");
        } else {
          signIn(t.a);
        }
        const label = `${row.name} as its owner`;
        const before = await snapshotOf(t);
        const res = await invoke(row, t);
        const expected: readonly number[] =
          typeof row.owner.status === "number"
            ? [row.owner.status]
            : row.owner.status;
        expect(expected, `${label}: ${res.status} ${res.body}`).toContain(
          res.status,
        );
        for (const value of row.owner.shows?.(t) ?? []) {
          expect(res.body, `${label} left out its own data`).toContain(value);
        }
        const after = await snapshotOf(t);
        if (row.owner.changes === true) {
          expect(after, `${label} wrote nothing`).not.toEqual(before);
        } else if (row.owner.changes === false) {
          expect(after, `${label} changed data on a read`).toEqual(before);
        }
      });
    }
  });
});
