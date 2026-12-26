import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { ROUTES } from "@/lib/config/client-constants";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { Button } from "@/components/ui/button";
import {
  SkeletonBlock,
  SkeletonPanel,
  SkeletonRegion,
} from "@/components/shared/skeleton";

const BUBBLE_WIDTHS = ["66%", "50%", "60%", "40%"];

/**
 * The page's own title block. It needs no data, so it lives here rather than
 * in the page: the route fallback and the page then render the same element
 * instead of two copies that can disagree.
 */
export function ConversationHeader() {
  const t = useTranslations("adminActivity.chats");
  return (
    <div className="mb-6">
      <Button
        asChild
        variant="outline"
        size="sm"
        className="h-8 gap-1.5 mb-3 border-border/60 bg-muted/40"
      >
        <Link href={`${ROUTES.ADMIN}?tab=ai-chats`}>
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {t("back")}
        </Link>
      </Button>
      <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
        {t("conversation")}
      </h1>
      <p className="text-sm text-muted-foreground mt-1">
        {t("conversationIntro")}
      </p>
    </div>
  );
}

/**
 * The route fallback for app/admin/ai-chats/[id].
 *
 * Without one this segment inherited app/admin/loading.tsx, which draws the
 * admin console: a tab rail over a stat strip and a data table. So opening a
 * conversation from the AI Chats tab drew the console a second time and then
 * replaced it with a transcript, which is a different page. Same shape as what
 * the page itself renders while its fetch is in flight.
 */
export function ConversationRouteSkeleton() {
  return (
    <AppPageShell maxWidth="max-w-4xl" padding="py-8">
      <ConversationHeader />
      <ConversationSkeleton />
    </AppPageShell>
  );
}

/**
 * Mirrors AdminConversationPage's loaded layout (the user info card, then
 * alternating message bubbles) so the loading state doesn't reflow into a
 * differently-shaped page once the conversation fetch resolves.
 *
 * The user card is the quieter nested panel tone at p-4, as the loaded one is.
 * Its name line is text-sm (20px) over a text-xs email line (16px) with no gap
 * between them, which is the avatar's 36px; the right column is the three
 * text-xs lines (Started, Last message, Session id) at gap-1.
 */
export function ConversationSkeleton() {
  const t = useTranslations("adminActivity.chats");
  return (
    <SkeletonRegion label={t("loadingConversation")}>
      <div className="space-y-6">
        <div data-skeleton-section="user">
          <SkeletonPanel
            nested
            className="flex flex-col gap-4 sm:flex-row sm:items-center sm:p-4"
          >
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <SkeletonBlock width={36} height={36} className="rounded-full" />
              <div className="flex min-w-0 flex-col">
                <SkeletonBlock width={128} height={20} />
                <SkeletonBlock width={160} height={16} />
              </div>
            </div>
            <div className="flex min-w-0 flex-col items-start gap-1 sm:items-end">
              <SkeletonBlock width={144} height={16} />
              <SkeletonBlock width={160} height={16} />
              <SkeletonBlock width={112} height={16} />
            </div>
          </SkeletonPanel>
        </div>

        <div data-skeleton-section="messages" className="flex flex-col gap-3">
          {BUBBLE_WIDTHS.map((width, i) => (
            <div
              key={i}
              // A transcript always opens with the user's question, so the
              // alternation starts on the right.
              className={`flex ${i % 2 === 0 ? "justify-end" : "justify-start"}`}
            >
              <SkeletonBlock
                width={width}
                height={56}
                className={`max-w-[85%] rounded-lg sm:max-w-[70%] ${
                  i % 2 === 0 ? "rounded-tr-sm" : "rounded-tl-sm"
                }`}
              />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}
