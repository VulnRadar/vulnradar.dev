import Link from "next/link";

import { APP_NAME, APP_REPO, ROUTES } from "@/lib/config/constants";
import { CATEGORIES } from "@/components/contact/contact-types";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsRelated,
  DocsSection,
  DocsStep,
  DocsSteps,
  DocsSubSection,
  DocsTable,
} from "@/components/docs";
import {
  CATEGORY_LABELS,
  LIMIT_ROWS,
  MAX_OPEN_TICKETS_PER_USER,
  statusRows,
} from "./support-data";

const LINK =
  "text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary";

/** The ticket option is the thread; every other option is a message to the inbox. */
const MESSAGE_OPTIONS = CATEGORIES.filter(
  (category) => category.id !== "ticket",
);

export default function SupportDocsPage() {
  return (
    <DocsBody page="support">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Getting help"
        description={`Send a message from the contact form when you have one thing to say, and open a ticket when you want a thread with the ${APP_NAME} team. Bugs and wrong docs pages go to GitHub.`}
      />

      <DocsRelated
        app={
          <Link href={ROUTES.CONTACT} className={LINK}>
            Contact
          </Link>
        }
        api="Manage this in the app. There is no public API for it yet."
        settings={
          <Link href="/docs/config#contact-overrides" className={LINK}>
            Contact and support overrides
          </Link>
        }
      />

      <DocsSection id="choose" title="Contact form or ticket">
        <p>
          Both start on the{" "}
          <Link href={ROUTES.CONTACT} className={LINK}>
            Contact page
          </Link>
          , under &ldquo;What is this about?&rdquo;, and a ticket also opens
          from{" "}
          <Link href={ROUTES.SUPPORT} className={LINK}>
            Support
          </Link>
          . The difference is what comes back.
        </p>
        <DocsTable
          caption="The contact form compared with a support ticket"
          columns={[
            { key: "what", header: "Detail" },
            { key: "form", header: "Contact form" },
            { key: "ticket", header: "Support ticket" },
          ]}
          data={[
            {
              what: "What it is",
              form: "One message into the team's inbox.",
              ticket: "A tracked, two-way thread you can come back to.",
            },
            {
              what: "Account",
              form: "None needed.",
              ticket: "You sign in. Every plan can open one, including free.",
            },
            {
              what: "Use it for",
              form: MESSAGE_OPTIONS.map((option) => option.label).join(", "),
              ticket:
                "Anything where you expect a back and forth: a scan that keeps failing, a billing question, an account problem.",
            },
          ]}
        />
        <p>
          A security vulnerability goes through the Security Issue option on the
          contact form, never into a public issue.
        </p>
      </DocsSection>

      <DocsSection id="tickets" title="Tickets">
        <DocsSubSection id="open-ticket" title="Open a ticket">
          <DocsSteps>
            <DocsStep title="Open Support and sign in">
              <p>
                Go to{" "}
                <Link href={ROUTES.SUPPORT} className={LINK}>
                  Support
                </Link>
                . Your tickets are listed there under Open, Resolved and closed,
                and Shared with me. Choosing Support Ticket on the{" "}
                <Link href={ROUTES.CONTACT} className={LINK}>
                  Contact page
                </Link>{" "}
                opens the same new ticket form.
              </p>
            </DocsStep>
            <DocsStep title="Press New ticket">
              <p>
                Fill in a subject, one of the categories below, and your first
                message. Open ticket stays disabled until the subject and
                message are filled in and the captcha, when one is shown, is
                done.
              </p>
            </DocsStep>
            <DocsStep title="Check the thread opened">
              <p>
                Your ticket appears in the list with the status Open. A reply
                comes back to the thread, by email and in your notifications.
              </p>
            </DocsStep>
          </DocsSteps>
          <p>
            Put the URL you scanned and roughly when you ran it in the first
            message. It saves the question we would otherwise ask first.
          </p>
        </DocsSubSection>

        <DocsSubSection
          id="categories-statuses"
          title="Categories and statuses"
        >
          <p>
            You choose one category when you open the ticket:{" "}
            {CATEGORY_LABELS.join(", ")}. The status then says whose turn it is.
          </p>
          <DocsTable
            caption="Ticket statuses, whose turn each one means, and what you can do"
            columns={[
              { key: "status", header: "Status" },
              { key: "turn", header: "Whose turn" },
              { key: "you", header: "What you can do", className: "w-[45%]" },
            ]}
            data={statusRows()}
          />
          <p>
            You can resolve or close your own ticket. Staff can move it to any
            status. In a thread your own messages read as You and the
            team&rsquo;s as Support: a staff member&rsquo;s name is not shown to
            you, and your identity is shown only to staff.
          </p>
        </DocsSubSection>

        <DocsSubSection id="sharing" title="Share a ticket with a teammate">
          <DocsSteps>
            <DocsStep title="Open the ticket and press Share">
              <p>
                Only the person who opened a ticket sees Share. The dialog lists
                the people who share a team with you and do not have access yet.
              </p>
            </DocsStep>
            <DocsStep title="Add the teammate">
              <p>
                Press Add beside their name and save. If nobody is listed, you
                have no teammates yet: add people to a{" "}
                <Link href="/docs/teams" className={LINK}>
                  team
                </Link>{" "}
                first.
              </p>
            </DocsStep>
            <DocsStep title="Check they can see it">
              <p>
                The teammate sees it under Shared with me on their Support page,
                labelled with who shared it. They can read the thread and reply.
                They cannot resolve, close, reopen or manage sharing: those stay
                with you and staff.
              </p>
            </DocsStep>
          </DocsSteps>
          <p>
            You can remove a teammate at any time, and they can no longer see or
            reply to that ticket. There is no share-with-everyone option and no
            way to share with someone who is not on a team with you.
          </p>
        </DocsSubSection>

        <DocsSubSection id="notifications" title="Replies and notifications">
          <p>
            A reply from the team reaches you twice: in your notifications and
            by email. Both are about a ticket you opened, so they are sent
            whatever your marketing preferences say, and both link straight back
            to the thread. In the other direction, a new ticket or a reply from
            you emails the support inbox.
          </p>
          <p>
            Each reply emails the other side, so replies are rate limited per
            account. Hit it and the reply is refused with a 429 that says how
            long to wait.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="limits" title="Limits">
        <DocsTable
          caption="Support ticket limits and what happens when you hit one"
          columns={[
            { key: "limit", header: "Limit" },
            { key: "value", header: "Value" },
            { key: "happens", header: "What happens", className: "w-[50%]" },
          ]}
          data={LIMIT_ROWS}
        />
        <DocsCallout variant="info" title="The cap counts recent tickets too">
          <p>
            The {MAX_OPEN_TICKETS_PER_USER}-ticket cap is on tickets in flight,
            not on how many you have ever opened. An account that gets answers
            and closes its tickets never meets it.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="bugs" title="Bugs and wrong docs pages">
        <p>
          A scanner bug, a false result you can reproduce, or a mistake in these
          docs belongs in the{" "}
          <a
            href={`https://github.com/${APP_REPO}/issues`}
            target="_blank"
            rel="noopener noreferrer"
            className={LINK}
          >
            GitHub issue tracker
          </a>
          , where anyone can see whether it is already known. Something about
          your own account goes through the contact form or a ticket instead.
        </p>
        <p>
          Every docs page ends with &ldquo;Report a problem with this
          page&rdquo;. It opens a new issue that already names the page and the
          section you were reading.
        </p>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/troubleshooting",
              label: "Troubleshooting Scans",
              reason: "Most failures have a message listed there with its fix.",
            },
            {
              href: "/docs/glossary",
              label: "Glossary",
              reason: "One line for each term the docs use.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
