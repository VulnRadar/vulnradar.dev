/**
 * The three modals the scan actions menu opens on demand, as loaders.
 *
 * They are code-split so a result page does not ship them, which left a click
 * on Verify with AI, Summarize or Share with nothing on screen until the chunk
 * arrived. The menu calls preloadMenuModals() the first time it opens, so by the
 * time an item is picked the chunk is usually already in, and the dynamic()
 * wrappers share these same loaders so a preload is the load, not a second one.
 */
export const loadShareModal = () =>
  import("./share-modal").then((m) => ({ default: m.ShareModal }));

export const loadAiVerifyModal = () =>
  import("./ai-verify-result-modal").then((m) => ({
    default: m.AiVerifyResultModal,
  }));

export const loadAiSummaryModal = () =>
  import("./ai-summary-modal").then((m) => ({ default: m.AiSummaryModal }));

export function preloadMenuModals(): void {
  // A chunk that fails to load is reported by dynamic() when the modal is
  // actually wanted; a preload that fails has nothing to say.
  for (const load of [loadShareModal, loadAiVerifyModal, loadAiSummaryModal]) {
    load().catch(() => {});
  }
}
