import Link from "next/link";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { LandingNav } from "@/components/landing/landing-nav";
import { Footer } from "@/components/scanner/footer";
import { ScanCtaForm } from "@/components/seo/scan-cta-form";
import { Button } from "@/components/ui/button";
import {
  APP_REPO,
  ROUTES,
  SEVERITY_LABELS,
} from "@/lib/config/client-constants";
import type { Severity } from "@/lib/scanner/types";

/**
 * Shared chrome for the SEO content pages (checks, alternatives, tools).
 * Server component so each page stays statically renderable; LandingNav and
 * Footer are the same client islands the landing and pricing pages use.
 */
export function SeoPageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <LandingNav />
      {/* tabIndex={-1} so the root layout's skip link moves focus here, not
          just the scroll position. */}
      <main id="main-content" tabIndex={-1} className="flex-1">
        {children}
      </main>
      <Footer />
    </div>
  );
}

/**
 * Severity badge. Colours come from the shared --severity-* CSS variables via
 * inline style rather than Tailwind arbitrary classes: this component lives in
 * lib/, which is outside Tailwind's content globs, so a class like
 * `bg-[hsl(var(--severity-info))]/10` would never be generated. The vars hold
 * space-separated HSL triplets, so `hsl(var(--x) / 0.1)` is valid and stays
 * theme-aware in light and dark mode automatically.
 */
export function SeverityPill({
  severity,
  size = "md",
  className,
}: {
  severity: Severity;
  /** sm = a pill sized for sitting beside a line of text; md (default) is the
   *  standalone size. Callers used to reach for `scale-90` instead, which
   *  shrinks the glyphs but not the box, so the pill and the mt-0.5 nudge it
   *  needed to look aligned had to be re-tuned by eye at every call site. */
  size?: "sm" | "md";
  className?: string;
}) {
  const v = `var(--severity-${severity})`;
  return (
    <span
      style={{
        color: `hsl(${v})`,
        // The same surfaces SEVERITY_TONE uses: severity-contrast.test.ts holds
        // each level to 4.5:1 on them, and a flat 0.1 tint was never measured.
        backgroundColor:
          severity === "info"
            ? "hsl(var(--muted))"
            : `hsl(${v} / ${severity === "critical" || severity === "high" ? 0.1 : 0.08})`,
        borderColor: `hsl(${v} / 0.25)`,
      }}
      className={cn(
        "inline-flex items-center rounded-full border font-semibold",
        size === "sm" ? "px-2 py-0 text-[11px]" : "px-2.5 py-0.5 text-xs",
        className,
      )}
    >
      {SEVERITY_LABELS[severity]}
    </span>
  );
}

/**
 * Visible breadcrumb trail. Mirrors the BreadcrumbStructuredData JSON-LD so
 * the on-page trail and the one search engines read stay identical.
 */
export function Breadcrumbs({
  items,
}: {
  items: { name: string; path?: string }[];
}) {
  return (
    <nav aria-label="Breadcrumb" className="mb-6">
      <ol className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li key={i} className="flex items-center gap-1.5">
              {item.path && !last ? (
                <Link
                  href={item.path}
                  // text-xs puts the bare link at 16px. This trail is on every
                  // SEO page, so the padding is on the link and the negative
                  // margin keeps the row as tall as it was.
                  className={cn(
                    "-my-1.5 block rounded-sm py-1.5 hover:text-foreground transition-colors",
                    focus.ring,
                  )}
                >
                  {item.name}
                </Link>
              ) : (
                <span className={cn(last && "text-foreground")}>
                  {item.name}
                </span>
              )}
              {!last && <span aria-hidden="true">/</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * The FAQ section, and the reason it exists as a shared component.
 *
 * Five SEO page families built an FAQ array, handed it to FaqStructuredData,
 * and then never rendered it: /checks, every /checks/<id>, every
 * /checks/category/<c>, /tools/api-scanner and /tools/link-checker. That is
 * roughly 770 pages publishing an FAQPage entity whose questions appear
 * nowhere on the page. Google's structured-data policy is explicit that FAQ
 * content has to be visible to the reader, and this repo already says so
 * twice: app/pricing/layout.tsx switches which FAQ it marks up so the JSON-LD
 * matches whichever branch rendered, and HowToStructuredData's own doc comment
 * warns against claiming a procedure the reader cannot see. /alternatives/<x>
 * was the only one of the six that actually rendered its questions.
 *
 * A `<dl>` under a plain heading, matching the landing and pricing FAQs rather
 * than inventing a third treatment, and deliberately not an accordion: content
 * hidden behind a disclosure is still in the DOM, but the point here is that a
 * reader can see the answer.
 */
export function SeoFaq({
  items,
  heading = "Questions",
  id = "faq",
}: {
  items: { question: string; answer: string }[];
  heading?: string;
  id?: string;
}) {
  if (items.length === 0) return null;
  return (
    <section className="mt-10" aria-labelledby={id}>
      <h2
        id={id}
        className="text-lg sm:text-xl font-semibold tracking-tight mb-4"
      >
        {heading}
      </h2>
      <dl className="divide-y divide-border/50 border-t border-border/50">
        {items.map((item) => (
          <div key={item.question} className="py-5">
            <dt className="font-medium text-foreground mb-1.5 text-balance">
              {item.question}
            </dt>
            <dd className="text-sm text-muted-foreground leading-relaxed">
              {item.answer}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * Closing call-to-action used across the SEO pages. Links to the live demo
 * scanner so a reader who came in on a long-tail query can act immediately.
 */
/**
 * The way in for someone who reads a check page and spots a gap.
 *
 * The check catalog is the one asset here that compounds without headcount,
 * and every competing detection set is closed while this one is open and was
 * advertised nowhere: grepping the /checks tree for "contribute" or the
 * detector issue template returned nothing, so no reader of any of the ~750
 * pages was ever told a check can be proposed. Deliberately a plain block
 * rather than a card grid, and it links the prefilled template rather than a
 * generic "open an issue".
 */
export function ContributeCheckCta({ className }: { className?: string }) {
  return (
    <section
      className={cn("border-t border-border/50 pt-6", className)}
      aria-labelledby="contribute"
    >
      <h2 id="contribute" className="text-sm font-semibold text-foreground">
        Missing a check?
      </h2>
      <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed max-w-2xl">
        The detection set is open. If you know a misconfiguration this does not
        catch, propose it: the issue template asks for the threat model, how to
        detect it, the false-positive risk, and a test fixture, which is the
        same thing a maintainer would have to work out anyway.
      </p>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <a
          href={`https://github.com/${APP_REPO}/issues/new?template=detector.md`}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            "-my-1.5 rounded-sm py-1.5 text-primary hover:underline",
            focus.ring,
          )}
        >
          Propose a check
        </a>
        <Link
          href="/docs/contributing"
          className={cn(
            "-my-1.5 rounded-sm py-1.5 text-primary hover:underline",
            focus.ring,
          )}
        >
          How a check is built
        </Link>
      </p>
    </section>
  );
}

/**
 * The closing call to action on every SEO page (754 check pages, the 18
 * category pages, /alternatives, /tools, and the three indexes).
 *
 * It used to be a heading, a paragraph and two links. The paragraph on those
 * pages asks the reader to scan their own site, so the one thing it needed
 * was somewhere to type the site: the input is a client island (ScanCtaForm)
 * so this stays a server component and every page stays statically
 * renderable. The demo and docs links stay as text beneath it, because with a
 * real primary action present a second button competing with it is noise.
 */
export function ScanCta({
  heading,
  body,
  action,
}: {
  heading: string;
  body: string;
  /** In place of the paste-a-URL form, for a check that form cannot run. */
  action?: { href: string; label: string };
}) {
  return (
    <section className="border-t border-border/50">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20">
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-6 sm:p-10">
          {/* wrap-break-word, not just text-balance: this heading is built from
              a check title, which is often one unbreakable identifier such as
              UnhandledPromiseRejectionWarning. Line breaking never breaks around
              a dot between letters, and text-balance cannot break a word, so on
              a 295px card the tail was clipped away by the page-level
              overflow-x: hidden rather than scrolling. */}
          <h2 className="text-xl sm:text-2xl font-semibold tracking-tight mb-3 text-balance wrap-break-word">
            {heading}
          </h2>
          <p className="text-muted-foreground leading-relaxed mb-6 max-w-2xl">
            {body}
          </p>
          {action ? (
            <Button asChild size="lg" shape="pill">
              <Link href={action.href} className={cn("h-11 px-6", focus.ring)}>
                {action.label}
              </Link>
            </Button>
          ) : (
            <ScanCtaForm />
          )}
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <Link
              href={ROUTES.DEMO}
              className={cn(
                "-my-1.5 rounded-sm py-1.5 text-primary hover:underline",
                focus.ring,
              )}
            >
              Or scan this site as a demo
            </Link>
            <Link
              href={ROUTES.DOCS}
              className={cn(
                "-my-1.5 rounded-sm py-1.5 text-primary hover:underline",
                focus.ring,
              )}
            >
              Read the docs
            </Link>
          </p>
        </div>
      </div>
    </section>
  );
}
