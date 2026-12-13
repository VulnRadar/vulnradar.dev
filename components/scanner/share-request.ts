/**
 * Asks the scan actions menu on this page to open its share flow. The menu owns
 * creating the link and the confirmed listing switch in the share modal, so a
 * line elsewhere on the page only names the scan and lets the menu do the rest.
 */
export const OPEN_SHARE_EVENT = "vulnradar:open-share";

export function requestShareModal(scanId: string | number): void {
  window.dispatchEvent(
    new CustomEvent(OPEN_SHARE_EVENT, { detail: { scanId: String(scanId) } }),
  );
}
