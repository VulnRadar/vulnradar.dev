/**
 * What the browser extension does, as its source said at dcf52f18, the commit
 * it moved to https://github.com/VulnRadar/vulnradar-extension from. The docs
 * page and the privacy policy here state these facts in prose, and the tests
 * that hold them to the extension read this file now that the source is gone.
 *
 * Each value names the file it was read from in that repository. When the
 * extension changes one of them, change it here in the same change that
 * updates /docs/extension or the privacy policy.
 */

const HOUR = 60 * 60 * 1000;

export const EXTENSION_FACTS = {
  /** manifest/chrome.json and manifest/firefox.json, "name": what both store listings are called. */
  storeListingName: "VulnRadar Website Scanner",
  /** src/lib/constants.ts, VULNRADAR.reputationThrottleMs */
  reputationThrottleMs: 45 * 1000,
  /** src/lib/constants.ts, SHOWN_SUPPRESS_MS */
  shownSuppressMs: 4 * HOUR,
  /** src/lib/constants.ts, SNOOZE_DURATION_MS */
  snoozeDurationMs: 24 * HOUR,
  /** src/lib/lookup-url.ts, NON_PUBLIC_SUFFIXES */
  nonPublicSuffixes: [
    ".localhost",
    ".local",
    ".internal",
    ".lan",
    ".test",
    ".home.arpa",
  ],
  /** src/lib/types.ts, DEFAULT_SETTINGS */
  defaultSettings: {
    autoScan: "off",
    autoScanThrottleSeconds: 60,
    autoScanHostCooldownHours: 6,
    showScanResults: true,
    showScanPrompts: true,
  },
  /** Extension 0.2.4: auto-scan does not scan the major search engines. */
  autoScanSkipsSearchEngines: true,
  /**
   * Extension 0.2.4, the data categories declared to Firefox in the manifest
   * (data_collection_permissions), in the privacy policy's plain words.
   */
  firefoxDataCategories: [
    "Browsing activity",
    "Authentication information",
    "Website content",
    "Search terms",
  ],
  /** src/popup/popup.ts: the footer's settings button reads "Settings". */
  popupFooterSettingsLabel: "Settings",
  /** src/options/options.ts: the button that checks and saves the key. */
  optionsTestAndSaveLabel: "Test & Save",
  /** src/onboarding/welcome.ts: the free plan's daily scans, or null when the
   *  page states no number (since vulnradar-extension#30 it says "The free
   *  plan runs every check, with no card."). */
  welcomeFreeDailyScans: null as number | null,
} as const;
