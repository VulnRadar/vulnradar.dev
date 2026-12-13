// Shared by the notice (a client component) and the inline script in
// app/layout.tsx (a server component). A server component cannot read a
// non-component export out of a "use client" file, so the two names live here.
export const COOKIE_NOTICE_STORAGE_KEY = "vr-cookie-notice-dismissed";
export const COOKIE_NOTICE_DISMISSED_ATTR = "data-vr-cookie-dismissed";
