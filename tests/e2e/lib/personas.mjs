/**
 * The accounts a route list may sign in as ("as") and the values its paths
 * may name ({teamId}), each created by lib/seed.mjs. Kept apart from the seed
 * so the route-list check (route-files.test.ts) can read them without pg.
 */
export const PERSONAS = Object.freeze({
  member:
    "Owns Kettle Labs, 60+ scans over 14 hosts, shares, tickets, notifications",
  colleague: "Owns Harbor Ops, Quarry Studio and Northwind",
  viewer: "A viewer of Kettle Labs",
  fresh: "Brand new: onboarding not done, no scans, free plan",
  free: "Free plan, onboarding done, nothing else",
  teamless: "Pro plan, in no team, no invitations",
  business: "Business plan, onboarding done, nothing else",
  invitee: "Pro plan, in no team, one invitation to Kettle Labs",
  solo: "Pro plan, owns Just Me, its only member: as many teams as the plan allows",
  "seats-full":
    "Pro plan, owns Full House, whose members and invites fill every seat",
  watcher: "One finished scan of one host, no schedule",
  watched: "Three watched sites, one paused and one failing",
  profile: "Every settings tab filled in, owns a team with three other members",
  "profile-plain": "Two-factor off, owns no team",
  "profile-email":
    "A password account that asks to change its email: the request signs its other sessions out, so every run has its own copy (ownAccountKey)",
  staff: "An admin",
  "ref-never": "Never joined the referral program",
  "ref-joined": "Joined the referral program, with sign-ups and rewards",
  "ref-left": "Joined the referral program and left it",
  "ref-unverified": "Email not verified",
  "trial-used": "Had its free trial already",
  "trial-ending": "In a trial of Pro that ends inside the reminder window",
});

/**
 * Accounts whose state signs every other session of theirs out. The widths of
 * one state run side by side, so sharing one account let whichever finished
 * first sign the others out. The seed makes one copy per theme and width.
 */
export const ONE_PER_RUN = Object.freeze(["profile-email"]);
export const RUN_THEMES = Object.freeze(["dark", "light"]);
export const RUN_WIDTHS = Object.freeze([320, 390, 1440]);
export const ownAccountKey = (as, theme, width) =>
  ONE_PER_RUN.includes(as) ? `${as}-${theme}-${width}` : as;

export const VALUES = Object.freeze([
  "teamId",
  "soloTeamId",
  "fullTeamId",
  "profileTeamId",
  "scanId",
  "scanIdA",
  "scanIdB",
  "findingId",
  "memberId",
  "hostname",
  "token",
  "ticketId",
  "referralCode",
]);
