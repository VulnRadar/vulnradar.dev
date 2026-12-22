import { NextResponse } from "next/server";

/**
 * GET/PUT /api/internal/account/share-privacy
 *
 * Retired. This used to read and write an account-level "list new shares in
 * Public Scans by default" setting. A share is now a private link and is
 * listed only when the request that creates it (or the per-share toggle)
 * says so, so there is no account default to read or change. The route stays
 * only so the URL keeps answering for old clients; it changes nothing.
 */
function gone() {
  return NextResponse.json(
    {
      error:
        "This setting was removed. A share is listed in Public Scans only when you turn on listing for that share.",
    },
    { status: 410 },
  );
}

export const GET = gone;
export const PUT = gone;
