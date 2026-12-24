import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { APP_NAME, ROUTES, SEO_GITHUB_URL } from "@/lib/config/constants";
import { ownEmail } from "@/lib/config/own-email";
import { InlineLink, inlineLinkClass } from "@/components/shared/inline-link";
import { SECURITY_ACK_HOURS } from "@/lib/security/response-times";
import { cn } from "@/lib/ui/utils";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import {
  LegalSection,
  LegalList,
  LegalCallout,
  LegalToc,
} from "@/components/legal";
import { EmailLink } from "@/components/shared/email-link";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";

// Section ids are the anchors and stay put; the label is security.toc.<key>.
const SECTIONS = [
  { id: "report", key: "report" },
  { id: "include", key: "include" },
  { id: "expect", key: "expect" },
  { id: "in-scope", key: "inScope" },
  { id: "out-of-scope", key: "outOfScope" },
  { id: "safe-harbor", key: "safeHarbor" },
  { id: "disclosure", key: "disclosure" },
] as const;

const INCLUDE_ITEMS = ["what", "steps", "affected", "env", "credit"] as const;
const IN_SCOPE_ITEMS = [
  "auth",
  "injection",
  "disclosure",
  "rate",
  "billing",
  "scanner",
  "selfHost",
] as const;
const OUT_OF_SCOPE_ITEMS = [
  "dos",
  "thirdParty",
  "raw",
  "theoretical",
  "selfHosted",
  "headers",
] as const;
const SAFE_HARBOR_ITEMS = ["own", "stop", "noDegrade", "window"] as const;

export default async function SecurityPage() {
  const securityEmail = await ownEmail("SECURITY_EMAIL");
  const reportSubject = "%5BSECURITY%5D%20";
  const t = await getTranslations("marketing.security");
  const nonce = (await headers()).get("x-nonce") ?? "";

  // The response times we actually commit to. The acknowledgement window is
  // the same constant the contact form and the confirmation email read, so the
  // three cannot disagree; the rest follow SECURITY.md. Rendered as a plain
  // two-column list, not a row of identical status cards.
  const responsePhases = [
    {
      label: t("expect.ack"),
      time: t("expect.ackTime", { count: SECURITY_ACK_HOURS }),
    },
    { label: t("expect.assess"), time: t("expect.assessTime") },
    { label: t("expect.fix"), time: t("expect.fixTime") },
    { label: t("expect.disclose"), time: t("expect.discloseTime") },
  ];
  const toc = SECTIONS.map(({ id, key }) => ({ id, label: t(`toc.${key}`) }));
  const contactLink = (chunks: React.ReactNode) => (
    <InlineLink href={ROUTES.CONTACT}>{chunks}</InlineLink>
  );
  const mail = (chunks: React.ReactNode, className = inlineLinkClass) => (
    <EmailLink
      address={securityEmail ?? ""}
      subject={reportSubject}
      reveal
      className={className}
    >
      {chunks}
    </EmailLink>
  );

  return (
    <PublicPageShell maxWidth="max-w-4xl" padding="py-8 sm:py-10">
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Security", path: "/security" },
        ]}
        nonce={nonce}
      />
      <article className="space-y-10">
        {/* Header. Matches the legal pages' header rhythm but carries a
            security kicker rather than reusing LegalPageHeader's legal one. */}
        <header className="border-b border-border/50 pb-6">
          {/* text-primary, not text-primary/70: globals.css routes the bare
              `.text-primary` utility at the AA-safe --primary-text, but an
              opacity variant compiles to its own class and so falls back to
              raw --primary at 70%, which does not clear AA at 11px in the
              light theme. */}
          <p className="mb-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
            {t("kicker")}
          </p>
          {/* Tier A page H1, the scale every marketing, docs, SEO and legal
              page uses (app/pricing/page.tsx is the reference). In-app working
              pages use the smaller Tier B scale instead. font-bold appears in
              no heading in this product; this one used to. */}
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance text-foreground">
            {t("title")}
          </h1>
          <p className="mt-3 max-w-prose text-sm leading-relaxed text-muted-foreground">
            {t("intro", { app: APP_NAME })}
          </p>
        </header>

        {/* Primary action, given the most weight on the page: the address to
            email and the one thing not to do (file a public issue). */}
        <LegalCallout
          variant="info"
          title={t(securityEmail ? "callout.title" : "noEmail.title")}
        >
          <p>
            {t.rich(securityEmail ? "callout.send" : "noEmail.send", {
              contact: contactLink,
              mail: (chunks) =>
                mail(chunks, cn(inlineLinkClass, "font-medium")),
              code: (chunks) => (
                <code className="rounded-md bg-muted px-1.5 py-0.5 text-xs">
                  {chunks}
                </code>
              ),
            })}
          </p>
          <p className="mt-3">
            {t(securityEmail ? "callout.noPublic" : "noEmail.noPublic")}
          </p>
          <p className="mt-3 text-xs text-foreground/70">
            {t(securityEmail ? "callout.pgp" : "noEmail.pgp")}
          </p>
        </LegalCallout>

        <LegalToc items={toc} />

        <LegalSection id="report" title={t("toc.report")}>
          <p>
            {t.rich(securityEmail ? "report.p1" : "noEmail.p1", {
              mail: (chunks) => mail(chunks),
              contact: contactLink,
            })}
          </p>
          <p>{t("report.p2")}</p>
        </LegalSection>

        <LegalSection id="include" title={t("toc.include")}>
          <p>{t("include.lead")}</p>
          <LegalList items={INCLUDE_ITEMS.map((id) => t(`include.${id}`))} />
        </LegalSection>

        <LegalSection id="expect" title={t("toc.expect")}>
          <p>{t("expect.lead")}</p>
          <dl className="max-w-prose divide-y divide-border/50 overflow-hidden rounded-lg border border-border/50">
            {responsePhases.map((phase) => (
              <div
                key={phase.label}
                className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
              >
                <dt className="text-sm font-medium text-foreground">
                  {phase.label}
                </dt>
                <dd className="text-sm text-muted-foreground sm:text-right">
                  {phase.time}
                </dd>
              </div>
            ))}
          </dl>
          <p>{t("expect.outro")}</p>
        </LegalSection>

        {/* In / out of scope, side by side on wide screens so the contrast
            reads at a glance instead of as two more stacked lists. */}
        <div className="grid gap-8 md:grid-cols-2">
          <LegalSection id="in-scope" title={t("toc.inScope")}>
            <p>{t("inScope.lead")}</p>
            <LegalList items={IN_SCOPE_ITEMS.map((id) => t(`inScope.${id}`))} />
          </LegalSection>

          <LegalSection id="out-of-scope" title={t("toc.outOfScope")}>
            <p>{t("outOfScope.lead")}</p>
            <LegalList
              items={OUT_OF_SCOPE_ITEMS.map((id) => t(`outOfScope.${id}`))}
            />
          </LegalSection>
        </div>

        <LegalSection id="safe-harbor" title={t("toc.safeHarbor")}>
          <p>{t("safeHarbor.p1")}</p>
          <p>{t("safeHarbor.lead2")}</p>
          <LegalList
            items={SAFE_HARBOR_ITEMS.map((id) => t(`safeHarbor.${id}`))}
          />
          <p>{t("safeHarbor.bounty")}</p>
        </LegalSection>

        <LegalSection id="disclosure" title={t("toc.disclosure")}>
          <p>{t("disclosure.p1")}</p>
          <p>
            {t.rich("disclosure.p2", {
              wellknown: (chunks) => (
                <InlineLink href="/.well-known/security.txt">
                  {chunks}
                </InlineLink>
              ),
              securitymd: (chunks) => (
                <InlineLink
                  href={`${SEO_GITHUB_URL}/blob/main/SECURITY.md`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {chunks}
                </InlineLink>
              ),
            })}
          </p>
        </LegalSection>

        <p className="max-w-prose text-sm text-muted-foreground">
          Researchers we credit are listed in the{" "}
          <InlineLink href={ROUTES.HALL_OF_FAME}>
            security hall of fame
          </InlineLink>
          .
        </p>

        <div className="max-w-prose border-t border-border/50 pt-6">
          <p className="text-xs text-muted-foreground">
            {t.rich("footer", {
              app: APP_NAME,
              github: (chunks) => (
                <InlineLink
                  href={SEO_GITHUB_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {chunks}
                </InlineLink>
              ),
              contact: (chunks) => (
                <InlineLink href={ROUTES.CONTACT}>{chunks}</InlineLink>
              ),
            })}
          </p>
        </div>
      </article>
    </PublicPageShell>
  );
}
