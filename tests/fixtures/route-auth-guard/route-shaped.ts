import { NextResponse } from "next/server";

import { withErrorHandling } from "@/lib/api/api-utils";
import { getSession } from "@/lib/auth";

import { sessionOrNull, sessionThroughLocal } from "./gate-helpers";
import { twoImportsAway } from "./second-hop";

/**
 * A route-shaped module for tests/repo/route-auth-guard.test.ts. It is not
 * under app/, so nothing serves it. GET and PUT reach a gate and pass; POST,
 * PATCH, DELETE and OPTIONS do not and are reported by name.
 */

async function currentUser() {
  return getSession();
}

export async function GET() {
  const session = await currentUser();
  return NextResponse.json({ signedIn: session !== null });
}

export const POST = withErrorHandling(async () =>
  NextResponse.json({ ok: true }),
);

export const PUT = withErrorHandling(async () => {
  const session = await sessionOrNull();
  return NextResponse.json({ signedIn: session !== null });
});

export const PATCH = withErrorHandling(async () => {
  const session = await sessionThroughLocal();
  return NextResponse.json({ signedIn: session !== null });
});

export async function DELETE() {
  const session = await twoImportsAway();
  return NextResponse.json({ signedIn: session !== null });
}

// A local function that happens to share a gate's name is not the gate.
function requireAuth() {
  return true;
}

export function OPTIONS() {
  return NextResponse.json({ allowed: requireAuth() });
}
