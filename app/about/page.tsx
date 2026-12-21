import { LEGAL_ENTITY, ROUTES } from "@/lib/config/constants";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { InlineLink } from "@/components/shared/inline-link";

export default function AboutPage() {
  return (
    <PublicPageShell fullBleed>
      <section>
        <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 sm:py-20">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance">
            About VulnRadar
          </h1>
          <p className="max-w-prose text-base leading-relaxed text-muted-foreground">
            VulnRadar started in February 2026 as a fun project. I wanted to get
            into cybersecurity, and building a scanner seemed like the best way
            to learn how websites actually break. It kept growing from there.
            Today it&apos;s an open-source scanner that shows the evidence
            behind every finding and is upfront about what it doesn&apos;t test.
          </p>
          <p className="mt-6 text-sm font-medium text-foreground">
            Liam Henry, Missouri, USA
          </p>
        </div>
      </section>

      <section className="tile-alt">
        <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
          <p className="text-sm text-muted-foreground">
            VulnRadar is operated by {LEGAL_ENTITY.name}. See the{" "}
            <InlineLink href="/legal">legal pages</InlineLink> and{" "}
            <InlineLink href={ROUTES.SECURITY}>
              how to report a security issue
            </InlineLink>
            .
          </p>
        </div>
      </section>
    </PublicPageShell>
  );
}
