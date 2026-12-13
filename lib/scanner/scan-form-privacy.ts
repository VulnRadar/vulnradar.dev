/**
 * What the scan form's "Keep this scan private" switch shows and sends.
 *
 * An authenticated scan sees whatever the logged-in area of the target renders,
 * so POST /scan/authenticated and an authenticated crawl publish one only when
 * the request explicitly asks. Sending `!keepPrivate` asked on behalf of every
 * public-by-default account that had never touched the switch, which is the one
 * thing those routes exist to rule out. So while a login is attached the switch
 * reads as on and the request says `isPublic: false` outright, until the person
 * turns it off themselves. Omitting it was not enough once the routes defaulted
 * to private: the form should not rely on a default it cannot see (owner
 * decision D25).
 */
export interface ScanFormPrivacy {
  /** What the switch shows. Null while the account default is still unknown. */
  keepPrivate: boolean | null;
  /** Omitted when nobody has decided, so the server's own default applies.
   *  Never omitted for a signed-in scan. */
  isPublic: boolean | undefined;
  /** True when the switch reads as on only because a login is attached and
   *  nobody has touched it. The form says so beside the switch. */
  forcedByLogin: boolean;
}

export function scanFormPrivacy(input: {
  hasLogin: boolean;
  chosen: boolean;
  keepPrivate: boolean | null;
}): ScanFormPrivacy {
  if (input.hasLogin && !input.chosen) {
    return { keepPrivate: true, isPublic: false, forcedByLogin: true };
  }
  return {
    keepPrivate: input.keepPrivate,
    isPublic: input.keepPrivate === null ? undefined : !input.keepPrivate,
    forcedByLogin: false,
  };
}
