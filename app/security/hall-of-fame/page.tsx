import { ROUTES } from "@/lib/config/constants";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { InlineLink } from "@/components/shared/inline-link";

export default function HallOfFamePage() {
  return (
    <PublicPageShell maxWidth="max-w-3xl" padding="py-8 sm:py-10">
      <article className="space-y-10">
        <header className="border-b border-border/50 pb-6">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance text-foreground">
            Security Hall of Fame
          </h1>
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
            This page thanks people who report valid vulnerabilities in
            VulnRadar responsibly. There is no paid bug bounty: a credit here is
            the thanks.
          </p>
        </header>

        <section aria-labelledby="credited">
          <h2
            id="credited"
            className="mb-3 text-2xl sm:text-3xl font-semibold tracking-tight text-balance"
          >
            Credited reporters
          </h2>
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
            No reports have been credited yet.
          </p>
        </section>

        <section aria-labelledby="get-listed">
          <h2
            id="get-listed"
            className="mb-3 text-2xl sm:text-3xl font-semibold tracking-tight text-balance"
          >
            How to get listed
          </h2>
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
            Report the issue as described in the{" "}
            <InlineLink href={ROUTES.SECURITY}>disclosure policy</InlineLink>,
            follow its rules, and say in your report that you would like to be
            credited. If the report is valid, you are added here under the name
            you choose.
          </p>
        </section>
      </article>
    </PublicPageShell>
  );
}
