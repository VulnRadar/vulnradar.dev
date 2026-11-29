import { NextResponse } from "next/server";

import { getSession } from "@/lib/auth";

/**
 * Export shapes that are easy to miss when listing a route's methods, for
 * tests/repo/route-auth-guard.test.ts. Next serves every one of them, so the
 * walk has to judge every one: GET, POST and PUT reach no gate, DELETE and
 * PATCH do.
 */

function makeHandlers() {
  return { GET: async () => NextResponse.json({ ok: true }) };
}

// Destructured from a factory: judged by the factory call.
export const { GET } = makeHandlers();

export const { DELETE } = {
  DELETE: async () =>
    NextResponse.json({ signedIn: (await getSession()) !== null }),
};

// Declared without a value and assigned later: there is nothing to judge.
export let POST: () => Promise<Response>;
POST = async () => NextResponse.json({ ok: true });

// A local that shadows the imported gate is not the gate.
export async function PUT() {
  const getSession = async () => null;
  return NextResponse.json({ signedIn: (await getSession()) !== null });
}

export async function PATCH() {
  return NextResponse.json({ signedIn: (await getSession()) !== null });
}
