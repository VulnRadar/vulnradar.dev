import { PhoneDisclosure } from "./phone-disclosure";

const SUPPORTING = [
  {
    title: "Nothing to install",
    desc: "No agent, no sidecar container, no YAML. The scanner runs on our infrastructure against a URL you give it. A browser extension exists if you want one, but nothing has to be installed.",
  },
  {
    title: "Fixes, not lectures",
    desc: "Each finding comes with fix steps and a copyable snippet in the language the fix needs: server config for a header, code for a code bug, a record for DNS. Copy it, deploy, rescan, watch it disappear.",
  },
  {
    title: "The report an auditor asks for",
    desc: "Export the same scan as SARIF for the GitHub Security tab, or as a PCI DSS, SOC 2, ISO 27001, ASVS, HIPAA and GDPR crosswalk. Both on the free tier, and the crosswalk says which findings it could not map rather than forcing them into a control.",
  },
  {
    title: "The UI has no special API",
    desc: "The scan form calls the same scan endpoint your pipeline does, and the report it shows is the JSON that endpoint returns. Webhooks and scheduled scans are set up in the app.",
  },
];

export function LandingFeatures() {
  return (
    <section className="tile-contrast py-8 sm:py-24">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] gap-6 lg:gap-14 items-start">
          {/* rounded-xl, not rounded-2xl: the radius ladder in STYLE.md tops
              out at xl for a page-level panel. */}
          <div className="rounded-xl border border-primary/20 bg-primary/10 p-5 sm:p-8">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance">
              Run it twice, get the same answer twice
            </h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              Every check is deterministic. Same URL, same finding IDs, same
              severities, same evidence. There is no model in the detection path
              deciding today that something is medium when yesterday it was low.
            </p>
            <p className="text-muted-foreground leading-relaxed">
              That is what makes the diff between Tuesday and Friday readable,
              and it is what lets you fail a build on a specific ID without
              chasing false alarms every other week.
            </p>
          </div>

          {/* Four short claims: tap-to-open rows on a phone, the full text
              in a column from sm up. */}
          <div className="divide-y divide-border/50">
            {SUPPORTING.map((item) => (
              <PhoneDisclosure
                key={item.title}
                className="sm:py-5 sm:first:pt-0 sm:last:pb-0"
                summary={
                  <h3 className="text-sm font-semibold text-foreground sm:mb-1.5">
                    {item.title}
                  </h3>
                }
                summaryClassName="sm:block"
              >
                <p className="text-sm text-muted-foreground leading-relaxed max-sm:pb-4">
                  {item.desc}
                </p>
              </PhoneDisclosure>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
