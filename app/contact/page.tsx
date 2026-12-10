"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import {
  ContactQuickLinks,
  ContactCategorySelector,
  ContactForm,
  ContactReach,
  ContactSuccess,
  ContactTicketEntry,
  CATEGORIES,
} from "@/components/contact";
import { useAuth } from "@/components/providers/auth-provider";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { ROUTES } from "@/lib/config/client-constants";
import {
  CONTACT_NAME_MAX,
  CONTACT_SUBJECT_MAX,
} from "@/lib/support/contact-limits";
import {
  getQueryParam,
  getQueryParamInt,
  setQueryParam,
} from "@/lib/ui/url-state";

const VALID_CATEGORIES = CATEGORIES.map((c) => c.id);

export default function ContactPage() {
  const [category, setCategory] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [_error, setError] = useState<string | null>(null);
  const { contactMessageMaxLength } = useClientConfig();
  const { me, isLoading } = useAuth();
  const router = useRouter();

  // /contact?category=bug opens that category.
  useEffect(() => {
    const initial = getQueryParam("category");
    if (initial && VALID_CATEGORIES.includes(initial)) {
      // oxlint-disable-next-line react/set-state-in-effect -- reads the URL's query string (an external system) to seed initial state
      setCategory(initial);
    }
  }, []);

  // /contact?ticket=N is the link every ticket email and notification carries
  // from before tickets had a page of their own. A signed-in visitor goes to
  // the thread; a signed-out one lands on the Support Ticket category, which
  // asks them to sign in.
  useEffect(() => {
    if (isLoading) return;
    const ticketId = getQueryParamInt("ticket");
    if (!ticketId || ticketId <= 0) return;
    if (me) router.replace(`${ROUTES.SUPPORT}?ticket=${ticketId}`);
    else {
      // oxlint-disable-next-line react/set-state-in-effect -- reads the URL's query string (an external system) to seed initial state
      setCategory("ticket");
    }
  }, [isLoading, me, router]);

  // Update URL query param when category changes
  function handleCategoryChange(newCategory: string | null) {
    setCategory(newCategory);
    setQueryParam("category", newCategory, { replace: true });
  }

  function handleReset() {
    setSubmitted(false);
    setCategory(null);
    setError(null);
    setQueryParam("category", null, { replace: true });
  }

  return (
    <PublicPageShell maxWidth="max-w-6xl" padding="py-8 sm:py-12">
      {/* Tier A, verbatim: this page is the whole reason a visitor is here.
          The trailing text-foreground the heading used to carry belongs to
          Tier B, where the wrapper is muted; nothing mutes this one. */}
      <header className={submitted ? "mb-8" : "mb-4"}>
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance">
          Contact
        </h1>
        <p className="max-w-[62ch] text-muted-foreground leading-relaxed">
          Bugs, false positives, feature ideas, security disclosures, or
          enterprise deployments: pick a category and it goes to the right
          place.
        </p>
      </header>

      {submitted ? (
        <div className="mx-auto max-w-2xl">
          <ContactSuccess category={category} onReset={handleReset} />
        </div>
      ) : (
        /* Two columns on a desktop, deliberately not three stacked blocks: the
           question on the left, the form that answers it on the right. The
           quick links are a sentence attached to the intro above. Below md
           the list becomes a select and the form sits under it. */
        <>
          <div className="max-w-[62ch]">
            <ContactQuickLinks />
          </div>
          <div className="mt-7 grid grid-cols-1 items-start gap-5 md:grid-cols-[340px_minmax(0,1fr)] md:gap-8">
            <ContactCategorySelector
              selected={category}
              onSelect={handleCategoryChange}
            />
            <div className="min-w-0">
              {/* "Support Ticket" opens the tracked, two-way thread with staff
                  (the new-ticket dialog of /support, or a sign-in prompt).
                  Every other category is the fire-and-forget contact form. */}
              {category === "ticket" ? (
                <ContactTicketEntry />
              ) : category ? (
                <ContactForm
                  category={category}
                  limits={{
                    name: CONTACT_NAME_MAX,
                    subject: CONTACT_SUBJECT_MAX,
                    message: contactMessageMaxLength,
                  }}
                  onSuccess={() => setSubmitted(true)}
                  onError={setError}
                />
              ) : (
                <p className="rounded-xl border border-dashed border-border px-5 py-10 text-center text-sm text-muted-foreground">
                  Pick a category and the form opens here.
                </p>
              )}
            </div>
          </div>
          <ContactReach />
        </>
      )}
    </PublicPageShell>
  );
}
