import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  APP_NAME,
  BILLING_HISTORY_RETENTION,
  LEGAL_ENTITY,
  ROUTES,
} from "@/lib/config/client-constants";
import { historyLabel } from "./plan-words";

const FREE_RETENTION = BILLING_HISTORY_RETENTION.free;

/** The questions, in order. The words are the pricing catalog's `faq.<id>`. */
export const PRICING_FAQ_IDS = [
  "cancel",
  "trial",
  "monitored",
  "switching",
  "detectMore",
  "concurrency",
  "browserMinutes",
  "refunds",
  "payment",
  "downgrade",
  "selfHost",
] as const;

type FaqId = (typeof PRICING_FAQ_IDS)[number];

/** Two answers read the retention config, so they have a version per case. */
function answerKey(id: FaqId, trialDays?: number): string {
  const forever = FREE_RETENTION === -1;
  if (id === "trial" && trialDays) return "faq.trial.aOn";
  if (id === "trial") return forever ? "faq.trial.a" : "faq.trial.aDays";
  if (id === "downgrade") {
    return forever ? "faq.downgrade.a" : "faq.downgrade.aDays";
  }
  return `faq.${id}.a`;
}

/**
 * `trialDays` is the length of the trial program while it is on, whoever is
 * looking: a member the server will not give one still reads that paid plans
 * have a trial, because they do.
 */
export function PricingFaq({ trialDays }: { trialDays?: number } = {}) {
  const t = useTranslations("pricing");
  return (
    // The page surface again, between the alt table above and the contrast CTA
    // below, so neither neighbour needs a rule to mark where it starts.
    <section>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-20">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] lg:gap-14">
          <div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-2 text-balance">
              {t("faqTitle")}
            </h2>
            <p className="text-sm text-muted-foreground max-w-[30ch] leading-relaxed">
              {t("faqCount", { count: PRICING_FAQ_IDS.length })}
            </p>
            <p className="mt-6 text-sm text-muted-foreground max-w-[30ch] leading-relaxed">
              {t("fairUseNote")}
            </p>
            <p className="mt-3 text-sm text-muted-foreground max-w-[30ch] leading-relaxed">
              {LEGAL_ENTITY.billedBy && (
                <>
                  {LEGAL_ENTITY.billedBy}
                  <br />
                </>
              )}
              <Link
                href={ROUTES.LEGAL_REFUNDS}
                className="-my-1.5 inline-block rounded-sm py-1.5 underline underline-offset-4 decoration-border transition-colors hover:text-foreground hover:decoration-foreground"
              >
                {t("refundPolicyLink")}
              </Link>
            </p>
          </div>

          {/* Collapsed questions: native <details>, so they work without
              script and every answer is still in the HTML. */}
          <div className="border-b border-border/70">
            {PRICING_FAQ_IDS.map((id) => (
              <details key={id} className="group border-t border-border/70">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-sm py-3 text-[15px] font-semibold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  <span className="text-balance">{t(`faq.${id}.q`)}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-muted-foreground group-open:rotate-180"
                  />
                </summary>
                <p className="max-w-[68ch] pb-4 text-sm leading-relaxed text-muted-foreground">
                  {t(answerKey(id, trialDays), {
                    app: APP_NAME,
                    retention: historyLabel(FREE_RETENTION, t),
                    trialDays: trialDays ?? 0,
                  })}
                </p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
