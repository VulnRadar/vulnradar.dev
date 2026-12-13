import { PhoneDisclosure } from "./phone-disclosure";

interface LandingHowItWorksProps {
  categoryCount: number;
}

const PROSE =
  "space-y-4 text-muted-foreground leading-relaxed text-[15px] sm:text-base";

export function LandingHowItWorks({ categoryCount }: LandingHowItWorksProps) {
  return (
    <section className="pb-8 sm:pb-20">
      <div className="max-w-3xl mx-auto px-4 sm:px-6">
        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-5 sm:mb-6 text-balance">
          What actually happens when you hit scan
        </h2>

        <div className={PROSE}>
          <p>
            The request leaves our servers, not your browser. No session
            cookies, no VPN, no corporate proxy in the path. What comes back is
            what an unauthenticated stranger on the internet sees, which is
            usually the thing you actually wanted to know.
          </p>
          <p>
            From there the response fans out to {categoryCount} independent
            modules at once. One reads the headers. One finishes the TLS
            handshake and looks at the certificate chain. One resolves DNS and
            checks SPF, DMARC and CAA. One walks the HTML and the linked
            JavaScript looking for keys people did not mean to ship. None of
            them wait for each other.
          </p>
        </div>

        <blockquote className="my-6 sm:my-8 border-l-2 border-primary pl-5 sm:pl-6">
          <p className="text-lg sm:text-xl font-medium tracking-tight text-foreground text-balance">
            No model decides your severity. The same URL produces the same
            finding IDs and the same ratings on every run, which is the only
            reason a diff between two scans means anything.
          </p>
        </blockquote>

        {/* Two paragraphs of detail: a phone gets them behind one row, a wide
            screen reads them in line. */}
        <PhoneDisclosure
          summary={<span>Evidence and timing</span>}
          summaryClassName="text-sm font-semibold text-primary sm:hidden"
        >
          <div className={`${PROSE} max-sm:pb-2 max-sm:pt-2`}>
            <p>
              Every finding carries the raw evidence it was derived from, so you
              can check our work rather than take it on faith. If you disagree
              with a call, the check ID tells you exactly which rule fired, and
              the rule is in the public repo.
            </p>
            <p>
              How long a scan takes depends on the target. Slow DNS or a long
              certificate chain sets the pace, and the report tells you how long
              yours took.
            </p>
          </div>
        </PhoneDisclosure>
      </div>
    </section>
  );
}
