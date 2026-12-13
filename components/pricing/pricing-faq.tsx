import { ChevronDown } from "lucide-react";
import {
  BILLING_HISTORY_RETENTION,
  BILLING_PLAN_LIMITS,
} from "@/lib/config/client-constants";

const FREE_SCANS = BILLING_PLAN_LIMITS.free;
const FREE_RETENTION = BILLING_HISTORY_RETENTION.free;
const FREE_RETENTION_LABEL =
  FREE_RETENTION === -1 ? "unlimited" : `${FREE_RETENTION}-day`;

export const PRICING_FAQ: { question: string; answer: string }[] = [
  {
    question: "Can I cancel whenever I want?",
    answer:
      "Yes, from your profile, with no email to write. Your plan stays active until the end of the period you already paid for, then drops back to free.",
  },
  {
    question: "Is there a trial on the paid plans?",
    answer: `No, because the free tier is the trial. ${FREE_SCANS} scans a day with ${FREE_RETENTION_LABEL} history, no card, for as long as you want. Upgrade when you hit the ceiling.`,
  },
  {
    question: "What happens if I switch plans mid-month?",
    answer:
      "The change applies immediately and Stripe prorates the difference. Upgrading raises your daily limit on the spot rather than at the next renewal.",
  },
  {
    question: "Do paid plans detect more than the free one?",
    answer:
      "No. The detection engine is identical on every plan, down to the check IDs. Paying raises daily scan quotas, it does not unlock findings.",
  },
  {
    question: "Why is there a limit on scans running at the same time?",
    answer:
      "VulnRadar runs as one server process, not a fleet of workers, so every scan that's actually in progress right now shares that process with everyone else's. Your daily quota is how many scans you can run in a day; this is how many can be running at once. Queue one up and it starts the moment a slot frees, which is usually seconds.",
  },
  {
    question: "How does the live-browser minute limit work?",
    answer:
      "Live-browser sessions run on a real, metered third-party service, so they're capped separately from ordinary scans: a monthly minute allowance per plan, plus an account-wide cap on how many sessions can be open at once. Hit the concurrency cap and your request queues automatically (paid plans get priority) instead of failing outright. Run out of monthly minutes and you can buy more in Profile > Billing, or wait for next month's reset.",
  },
  {
    question: "Do you give refunds?",
    answer:
      "All purchases are final. The free tier exists so you can find out whether the tool works for you before any money changes hands.",
  },
  {
    question: "What payment methods work?",
    answer:
      "All major cards through Stripe. Card details go straight to Stripe and are never stored on our servers.",
  },
  {
    question: "What happens to my scan history if I downgrade?",
    answer:
      FREE_RETENTION === -1
        ? "Nothing. Every plan keeps scan history forever by default, downgrading doesn't shrink it."
        : `Scans outside your new retention window stop being listed. On the free tier that means anything older than ${FREE_RETENTION} days.`,
  },
  {
    question: "Can I just self-host it instead?",
    answer:
      "Yes. It is GPL-3.0, the detection engine is in the same repo, and a self-hosted instance has no plan limits at all.",
  },
];

export function PricingFaq() {
  return (
    // The page surface again, between the alt table above and the contrast CTA
    // below, so neither neighbour needs a rule to mark where it starts.
    <section>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-20">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] lg:gap-14">
          <div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-2 text-balance">
              Before you enter a card
            </h2>
            <p className="text-sm text-muted-foreground max-w-[30ch] leading-relaxed">
              {PRICING_FAQ.length} of them. Tap one to open it.
            </p>
          </div>

          {/* Collapsed questions: native <details>, so they work without
              script and every answer is still in the HTML. */}
          <div className="border-b border-border/70">
            {PRICING_FAQ.map((faq) => (
              <details
                key={faq.question}
                className="group border-t border-border/70"
              >
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-sm py-3 text-[15px] font-semibold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  <span className="text-balance">{faq.question}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-muted-foreground group-open:rotate-180"
                  />
                </summary>
                <p className="max-w-[68ch] pb-4 text-sm leading-relaxed text-muted-foreground">
                  {faq.answer}
                </p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
