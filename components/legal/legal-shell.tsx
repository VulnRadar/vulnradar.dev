import { LandingNav } from "@/components/landing/landing-nav";
import { Footer } from "@/components/scanner/footer";
import { LegalNav } from "./legal-nav";

// Split out of app/legal/layout.tsx so that file can be a server component
// and export metadata, which a "use client" layout cannot do. Mirrors the
// docs shell split (components/docs/docs-shell.tsx) for the same reason.
//
// The pages render their own <article> (header, intro, contents, clauses), so
// the two-column reading layout is set from here, on that article, rather
// than in six page files: from lg the article becomes a grid with the clauses
// in the first column and the contents rail (LegalToc, marked data-legal-toc)
// in the second, starting at the row under the page header and intro. Every
// other child keeps column 1, and the rail spans every row after its start so
// it can stick for the whole length of the document.
const READING_LAYOUT = [
  "lg:[&>article]:grid",
  "lg:[&>article]:grid-cols-[minmax(0,1fr)_240px]",
  "lg:[&>article]:gap-x-16",
  "lg:[&>article>*:not([data-legal-toc])]:col-start-1",
].join(" ");

export function LegalShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <LandingNav />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10"
      >
        <LegalNav />
        <div className={`mt-7 ${READING_LAYOUT}`}>{children}</div>
      </main>
      <Footer />
    </div>
  );
}
