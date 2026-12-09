import { notFound } from "next/navigation";

/**
 * Mobile lab. Development only.
 *
 * The signed-in layouts (shares, history, results, a finding, the profile
 * tabs) are the part of the product nobody can measure from outside, and the
 * long values that break them on a phone only turn up in real data. This page
 * renders each of them from fixtures built to the lengths that broke: an
 * 80 character URL, a 90 character title, a 120 character path, 30 findings,
 * 27 chart points. Open it at 360, 390 and 640 pixels and read
 * `window.innerWidth`: it should equal the device width.
 *
 * It needs a session, because "/dev" is not a public path, so it is for a
 * developer signed in locally, not for CI.
 *
 * Kept out of production by the same four independent layers as
 * app/dev/modals/page.dev.tsx, which explains each one:
 *
 *  1. The filename: `dev.tsx` is only in `pageExtensions` outside production.
 *  2. This NODE_ENV gate, with the lab behind a dynamic import.
 *  3. "/dev" is absent from PUBLIC_PATHS.
 *  4. "/dev" is in DISALLOWED_PATHS.
 *
 * tests/app/dev-mobile-gate.test.ts asserts all four for this folder.
 */
export const metadata = {
  title: "Mobile lab",
  robots: { index: false, follow: false },
};

export default async function DevMobilePage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  // Dynamic, not a static import: it keeps the lab in its own async chunk that
  // the production branch above can never request.
  const { MobileLab } = await import("./lab");
  return <MobileLab />;
}
