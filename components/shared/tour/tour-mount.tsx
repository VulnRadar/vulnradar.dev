"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/providers/auth-provider";
import { TOUR_SESSION_EVENT, tourSession } from "@/lib/tour/tour-session";
import { hintMayShow, tourWanted } from "@/components/shared/tour/tour-gating";
import { LazyMount } from "@/components/shared/lazy-mount";

const loadOnboardingTour = () =>
  import("@/components/shared/onboarding-tour").then(
    (mod) => mod.OnboardingTour,
  );

/**
 * Puts the page tours in the root layout without putting their code on every
 * page.
 *
 * The tour is mounted app-wide, because a tour that crosses a client-side
 * navigation (Replay from Profile, a reload mid-tour) has to outlive the page
 * that asked for it. But the layout entry chunk is loaded by all ~790 routes
 * including the public marketing and SEO pages, and the tour is a few
 * kilobytes of step copy, placement maths and overlay chrome that a signed-out
 * visitor to /landing will never see. Same trade
 * components/shared/chat-widget-mount.tsx makes, for the same reason.
 *
 * So: this wrapper is tiny and always loaded, the tour itself is imported only
 * once there is something for it to do: the first-sign-in tour is owed, this
 * tab has one half finished or asked for, or this page has a hint the account
 * has not answered yet. Everyone else gets a component that returns null.
 * What counts is decided in tour-gating.ts, which also holds the tour back
 * while a blocking modal is open.
 */
export function TourMount() {
  const { me, isStaff } = useAuth();
  const pathname = usePathname();
  const [resumable, setResumable] = useState(false);

  // Read in an effect rather than a lazy useState initialiser, because this
  // component is server-rendered as part of the root layout and sessionStorage
  // does not exist there: an initialiser would compute one answer on the
  // server and a different one on the client. Re-read when a tour is asked for
  // from elsewhere, since that write is what makes the tour wanted.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- reading browser storage, which is exactly the external system an effect is for; it cannot be read during render
    const sync = () => setResumable(tourSession.read() !== null);
    sync();
    window.addEventListener(TOUR_SESSION_EVENT, sync);
    return () => window.removeEventListener(TOUR_SESSION_EVENT, sync);
  }, []);

  const wanted =
    tourWanted(me, resumable) || hintMayShow(me, pathname ?? "", isStaff);

  return <LazyMount wanted={wanted} load={loadOnboardingTour} />;
}
