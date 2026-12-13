import { withErrorHandling } from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import { meForApiKey } from "@/lib/auth/me";

// Who an API key belongs to: the browser extension's key check and API
// clients. Bearer only. Middleware refuses a request without a key before it
// gets here, and the web app's session read is GET /api/internal/auth/me, so
// this half never looks at a session cookie.
export const GET = versioned("auth.me", withErrorHandling(meForApiKey));
