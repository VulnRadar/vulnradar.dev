import Link from "next/link";
import { useTranslations } from "next-intl";
import { FaGithub } from "react-icons/fa";
import { APP_REPO, ROUTES, SOCIAL_LINKS } from "@/lib/config/constants";
import { SocialLinks } from "@/components/shared/social-links";
import { Button } from "@/components/ui/button";
import { focus } from "@/lib/ui/animations";
import { PhoneDisclosure } from "./phone-disclosure";

/** `href` is optional: a fact that can be checked gets a link to the thing
 *  that proves it, rather than asking the reader to take our word for it.
 *  `label` and `value` are keys under "openSource" unless `value` is a name or
 *  a file that reads the same in every language (`literal`). */
const FACTS: {
  label: string;
  value: string;
  literal?: boolean;
  href?: string;
}[] = [
  { label: "licenseLabel", value: "GPL-3.0", literal: true },
  {
    label: "stackLabel",
    value: "Next.js, PostgreSQL, TypeScript",
    literal: true,
  },
  { label: "engineLabel", value: "engineValue" },
  // "Telemetry: None" and "Third-party trackers: None" used to sit here as two
  // more bare facts in this grid. They now open the "What we never keep" block
  // below, alongside the credential fact, which is the one a prospect
  // evaluating authenticated scanning actually needs and which appeared
  // nowhere on the site at all (AUDIT-014#comp-10). Two words in a grid cell
  // could not carry it; a sentence can.
  {
    label: "trackerLabel",
    value: "trackerValue",
    href: `https://github.com/${APP_REPO}/issues`,
  },
  // No count here. audits/ stays out of the Docker build context, so it cannot
  // be read at build time, and the link lets a reader count them.
  {
    label: "auditsLabel",
    value: "auditsValue",
    href: `https://github.com/${APP_REPO}/tree/main/audits`,
  },
  {
    label: "checklistLabel",
    value: "SECURITY-POSTURE.md",
    literal: true,
    href: `https://github.com/${APP_REPO}/blob/main/SECURITY-POSTURE.md`,
  },
];

// Icon-only, and lighter than the two chips beside them on purpose: the repo
// is what this section is arguing for, the accounts are an aside. 44px below
// sm for the touch minimum, 36px from sm up so the group sits level with the
// chips. Pill radius per the radius ladder: these are icon buttons.
const socialLinkClass = `inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${focus.ring}`;

export function LandingOpenSource() {
  const t = useTranslations("landing");

  return (
    <section className="tile-contrast py-8 sm:py-24">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="max-w-2xl">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance">
            {t("openSource.heading")}
          </h2>
          <div className="space-y-4 text-muted-foreground leading-relaxed">
            <p>{t("openSource.p1")}</p>
            {/* The self-host sentence used to stand on its own word. It now
                names the thing that proves it, because this is the one claim
                on the page that a reader can only test by spending an hour on
                it, and it is the claim AUDIT-014#comp-01 found had quietly
                stopped being true. The CI job named here is the `selfhost`
                job in .github/workflows/ci.yml. */}
            <p>{t("openSource.p2")}</p>
          </div>

          {/* The accounts ride in this row rather than getting a section of
              their own. This is already the "where else to find us" row (the
              repo, the self-host guide, and the Discord server that now shows
              as a mark instead of a chip, so no destination is linked twice),
              and a strip of identical icon cards under a "Follow us" heading
              is exactly the template the rest of this page avoids. Renders
              nothing when a deployment has configured no accounts. */}
          <div className="mt-8 flex flex-wrap items-center gap-3">
            {/* The repo link is the point of this section, so it is the one
                filled Button; the guide beside it is the outline one. */}
            <Button asChild>
              <a
                href={`https://github.com/${APP_REPO}`}
                target="_blank"
                rel="noreferrer"
              >
                <FaGithub aria-hidden="true" />
                {APP_REPO}
              </a>
            </Button>
            <Button asChild variant="outline" className="bg-card">
              <Link href={`${ROUTES.DOCS}/self-hosting`}>
                {t("openSource.selfHostGuide")}
              </Link>
            </Button>
            {SOCIAL_LINKS.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 sm:ml-1">
                <span className="mr-1 text-sm text-muted-foreground">
                  {t("openSource.alsoOn")}
                </span>
                <SocialLinks
                  className={socialLinkClass}
                  iconClassName="h-4 w-4"
                />
              </div>
            )}
          </div>
        </div>

        <dl className="mt-8 sm:mt-12 grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-5 sm:gap-y-6 border-t border-border/50 pt-6 sm:pt-8">
          {FACTS.map(({ label, value, literal, href }) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground mb-1">
                {t(`openSource.${label}`)}
              </dt>
              <dd className="flow-root text-sm font-medium text-foreground leading-snug">
                {href ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="-my-1.5 block w-fit rounded-sm py-1.5 hover:text-primary hover:underline transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {literal ? value : t(`openSource.${value}`)}
                  </a>
                ) : literal ? (
                  value
                ) : (
                  t(`openSource.${value}`)
                )}
              </dd>
            </div>
          ))}
        </dl>

        {/* Deliberately not a card grid: a heading pinned left with prose
            running beside it, so this reads as a claim being made rather than
            three more feature tiles. A phone gets the heading as one row that
            opens. */}
        <PhoneDisclosure
          className="mt-6 sm:mt-12 border-t border-border/50 pt-2 sm:pt-8 sm:grid sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] sm:gap-10"
          summaryClassName="sm:items-start"
          summary={
            <h3 className="text-lg font-semibold tracking-tight">
              {t("openSource.neverHeading")}
            </h3>
          }
        >
          <div className="space-y-4 text-sm text-muted-foreground leading-relaxed max-w-2xl max-sm:pb-2 max-sm:pt-1">
            <p>
              <span className="font-medium text-foreground">
                {t("openSource.neverLoginLead")}
              </span>{" "}
              {t("openSource.neverLoginBody")}
            </p>
            <p>
              <span className="font-medium text-foreground">
                {t("openSource.neverAnalyticsLead")}
              </span>{" "}
              {t("openSource.neverAnalyticsBody")}
            </p>
          </div>
        </PhoneDisclosure>
      </div>
    </section>
  );
}
