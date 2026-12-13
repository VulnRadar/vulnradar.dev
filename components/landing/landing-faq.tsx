import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";

export interface FaqItem {
  question: string;
  answer: string;
}

interface LandingFaqProps {
  items: FaqItem[];
}

/**
 * Collapsed questions, native <details> so they work without script and the
 * answers stay in the HTML for search and answer engines. The heading sits
 * left and the list right on a wide screen, the shape /pricing's FAQ shares.
 */
export function LandingFaq({ items }: LandingFaqProps) {
  const t = useTranslations("landing");

  return (
    <section className="py-8 sm:py-20">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] lg:gap-14">
          <div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-2 text-balance">
              {t("faq.heading")}
            </h2>
            <p className="text-sm text-muted-foreground max-w-[32ch] leading-relaxed">
              {t("faq.hint", { count: items.length })}
            </p>
          </div>

          <div className="border-b border-border/70">
            {items.map((item) => (
              <details
                key={item.question}
                className="group border-t border-border/70"
              >
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-sm py-3 text-[15px] font-semibold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  <span className="text-balance">{item.question}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-muted-foreground group-open:rotate-180"
                  />
                </summary>
                <p className="max-w-[68ch] pb-4 text-sm leading-relaxed text-muted-foreground">
                  {item.answer}
                </p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
