/**
 * What the facts about a link add up to, by fixed rules. Pure: nothing here
 * fetches, and the same facts always give the same answer.
 *
 * The rules lean towards saying less. High risk needs a harmful request ON the
 * page and a separate problem with who is behind it, and one fact never plays
 * both parts, because a young shop, a bare payment page and an article about
 * scams each have one of the two. Every reason is something that was observed;
 * none is a claim about the people behind the site.
 */
import type { PageSigns } from "./page-signs";
import type { DomainAge } from "./domain-age";

export type ScamVerdictId =
  "known-scam" | "high-risk" | "be-careful" | "no-signs" | "could-not-check";

export type ScamReasonId =
  | "staffConfirmed"
  | "staffCleared"
  | "listed"
  | "listedFiles"
  | "listedSharedHost"
  | "asksSeedPhrase"
  | "giftCardPayment"
  | "cardFields"
  | "personalPayment"
  | "brandSignIn"
  | "lookalikeSignIn"
  | "lookalikeHost"
  | "registeredDays"
  | "registeredYears"
  | "noContact"
  | "genericPayment"
  | "manyRedirects";

export type NotCheckedId =
  | "ageNoRegistry"
  | "ageFailed"
  | "ageSharedHost"
  | "ageNoDomain"
  | "pageBlocked"
  | "pageUnreachable"
  | "pageNotHtml"
  | "pageNeedsScript"
  | "pageForwards"
  | "pageCut"
  | "lists";

export interface ScamReason {
  id: ScamReasonId;
  values?: Record<string, string | number>;
}

/** The stored and sent shape. The words are the interface's. */
export interface ScamCheck {
  verdict: ScamVerdictId;
  reasons: ScamReason[];
  notChecked: NotCheckedId[];
}

export interface Listing {
  source: string;
  /** What the list names: this exact link, this host, or harmful files that
   *  were seen on the host at some time (often a hacked honest site). */
  names: "link" | "host" | "files";
  /** Many unrelated people publish on this host, so it is nobody's in
   *  particular. */
  shared: boolean;
}

export type PageUnread = Extract<
  NotCheckedId,
  | "pageBlocked"
  | "pageUnreachable"
  | "pageNotHtml"
  | "pageNeedsScript"
  | "pageForwards"
>;

/** What our staff decided about the link or its site, and when (ISO). */
export interface StaffDecision {
  verdict: "scam" | "clear";
  at: string;
}

export interface ScamFacts {
  staff?: StaffDecision | null;
  listings: Listing[];
  /** At least one list answered. */
  listsReached: boolean;
  age: DomainAge;
  /** The brand this address imitates, or null. */
  lookalike: string | null;
  /** Different sites the link went through, the last one included. */
  sites: number;
  /** What the page shows. Null when there was no page to read. */
  page: PageSigns | null;
  /** Why the page is not, or not fully, read. */
  unread: PageUnread | null;
}

export const YOUNG_DAYS = 30;
const MANY_SITES = 4;
const DAY_MS = 86_400_000;

/** How long a clearing counts. A site can change hands, so it runs out. */
export const CLEARED_DAYS = 180;

/** One observation, by the name that keeps it from counting twice. */
type Sign = "age" | "contact" | "lookalike" | "request";

export function judge(facts: ScamFacts, now = Date.now()): ScamCheck {
  const reasons: ScamReason[] = [];
  const notChecked: NotCheckedId[] = [];
  const say = (id: ScamReasonId, values?: ScamReason["values"]) =>
    reasons.push(values ? { id, values } : { id });

  let known = false;
  let strong = false;
  const { staff } = facts;
  // Our own rules (address, age and page signs) say nothing more about a site
  // staff looked at. The lists above them still do.
  const cleared =
    staff?.verdict === "clear" &&
    now - Date.parse(staff.at) < CLEARED_DAYS * DAY_MS;
  if (staff?.verdict === "scam") {
    known = true;
    say("staffConfirmed", { at: staff.at });
  } else if (cleared) {
    say("staffCleared", { at: staff.at });
  }
  const listings = facts.listings.filter(
    (l, i, all) =>
      all.findIndex((o) => o.source === l.source && o.shared === l.shared) ===
      i,
  );
  for (const l of listings) {
    if (l.names !== "link" && l.shared) {
      say("listedSharedHost", { source: l.source });
    } else if (l.names === "files") {
      strong = true;
      say("listedFiles", { source: l.source });
    } else {
      known = true;
      say("listed", { source: l.source });
    }
  }

  const { unread } = facts;
  const page = cleared ? null : facts.page;
  const lookalike = cleared ? null : facts.lookalike;
  // A page cut short or drawn by a script may well name its owner further on.
  const noContact =
    page !== null && unread === null && !page.cut && !page.hasIdentity;

  /** Each harmful request, with the facts it already leans on. */
  const requests: Sign[][] = [];
  const ask = (
    id: ScamReasonId,
    uses: Sign[],
    values?: ScamReason["values"],
  ) => {
    requests.push(uses);
    say(id, values);
  };
  if (page) {
    if (page.asksSeedPhrase) ask("asksSeedPhrase", ["request"]);
    if (page.giftCardPayment) ask("giftCardPayment", ["request"]);
    if (page.cardFields && !page.knownProcessor && noContact) {
      ask("cardFields", ["request", "contact"]);
    }
    if (page.personalPayment && noContact) {
      ask("personalPayment", ["request", "contact"], {
        method: page.personalPayment,
      });
    }
    const signsIn = page.passwordField || page.cardFields;
    if (page.claimsBrand && signsIn) {
      ask("brandSignIn", ["request"], { brand: page.claimsBrand });
    } else if (lookalike && signsIn) {
      ask("lookalikeSignIn", ["request", "lookalike"]);
    }
  }

  const problems: Sign[] = [];
  const weak = new Set<string>();
  if (lookalike) {
    strong = true;
    problems.push("lookalike");
    say("lookalikeHost", { brand: lookalike });
  }
  if (cleared) {
    // Neither the age nor why it is missing is part of the answer.
  } else if ("registeredAt" in facts.age) {
    const days = Math.max(
      0,
      Math.floor((now - Date.parse(facts.age.registeredAt)) / DAY_MS),
    );
    if (days < YOUNG_DAYS) {
      problems.push("age");
      weak.add("age");
    }
    if (days < 365) say("registeredDays", { days });
    else say("registeredYears", { years: Math.floor(days / 365) });
  } else {
    notChecked.push(facts.age.notChecked);
  }
  if (noContact) {
    problems.push("contact");
    weak.add("page");
    say("noContact");
    // Said only here: "Checkout" is what an honest shop calls its checkout.
    if (page.genericPayment && !page.knownProcessor) {
      say("genericPayment", { title: page.genericPayment });
    }
  }
  if (facts.sites >= MANY_SITES) {
    weak.add("route");
    say("manyRedirects", { count: facts.sites });
  }

  if (unread) notChecked.push(unread);
  else if (facts.page?.cut) notChecked.push("pageCut");
  if (!facts.listsReached) notChecked.push("lists");

  const highRisk = requests.some((uses) =>
    problems.some((p) => !uses.includes(p)),
  );
  const verdict: ScamVerdictId = known
    ? "known-scam"
    : highRisk
      ? "high-risk"
      : strong || requests.length > 0 || weak.size >= 2
        ? "be-careful"
        : unread || !facts.page
          ? "could-not-check"
          : "no-signs";
  return { verdict, reasons, notChecked };
}
