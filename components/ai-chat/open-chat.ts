"use client";

import { AI_CHAT_ASK_EVENT, type AiChatAskDetail } from "@/lib/ai/chat-bridge";

/**
 * Opens the AI chat from anywhere, with nothing to send.
 *
 * Below 640px there is no floating launcher (components/ai-chat/chat-launcher.tsx),
 * so the chat has to be reachable from somewhere else: the More sheet in the
 * app, and the phone menu on public pages (components/landing/landing-nav.tsx).
 * Both call this.
 *
 * It is the same event "Ask about this" uses (lib/ai/chat-bridge.ts), with an
 * empty prompt, because that is the one signal both halves of the widget
 * already handle: ChatWidgetMount imports the widget on it when it has not
 * loaded yet and replays it once the widget is listening, and the widget opens
 * and sends nothing when there is no prompt. A second event name would need the
 * same two listeners again.
 */
export function openAiChat(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<AiChatAskDetail>(AI_CHAT_ASK_EVENT, {
      detail: { prompt: "" },
    }),
  );
}
