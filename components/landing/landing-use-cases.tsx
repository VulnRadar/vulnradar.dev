import { BULK_URLS_FREE, BULK_URLS_TOP } from "./plan-facts";
import { PhoneDisclosure } from "./phone-disclosure";

const USE_CASES = [
  {
    audience: "Developers",
    situation:
      "You want to know whether the thing you just shipped has an obvious hole in it, before someone else tells you.",
    detail:
      "Scan a single page during review, quote the finding ID in the PR, paste the fix into your server config, and wire the same endpoint into CI with one curl call.",
  },
  {
    audience: "Security teams",
    situation:
      "You are responsible for every property the company owns, including the four nobody remembers.",
    detail: `Bulk scan a batch of URLs in one request, ${BULK_URLS_FREE} at a time on the free tier and up to ${BULK_URLS_TOP} on the top plan, schedule recurring runs with webhook alerts, and hand out share links that a non-engineer can read without a walkthrough.`,
  },
  {
    audience: "Platform and DevOps",
    situation:
      "You want a security gate in the pipeline that does not become its own piece of infrastructure to maintain.",
    detail:
      "One REST endpoint, bearer token, plain JSON out. Nothing to deploy next to your app, rate limits that survive a monorepo, and a self-host path if the SaaS is a non-starter.",
  },
];

export function LandingUseCases() {
  return (
    <section className="tile-alt py-8 sm:py-20">
      <div className="max-w-5xl mx-auto px-4 sm:px-6">
        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 sm:mb-8 text-balance">
          Who actually runs this
        </h2>

        {/* Three audiences, one row each: a name on the left and the two
            sentences beside it on a wide screen, a tap-to-open row on a
            phone. */}
        <div className="divide-y divide-border/50 border-y border-primary/20">
          {USE_CASES.map((uc) => (
            <PhoneDisclosure
              key={uc.audience}
              className="sm:grid sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)] sm:gap-8 sm:py-6"
              summaryClassName="text-sm font-semibold text-foreground sm:items-start sm:pt-0.5"
              summary={<span>{uc.audience}</span>}
            >
              <div className="space-y-2 max-sm:pb-4">
                <p className="text-foreground leading-relaxed">
                  {uc.situation}
                </p>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {uc.detail}
                </p>
              </div>
            </PhoneDisclosure>
          ))}
        </div>
      </div>
    </section>
  );
}
