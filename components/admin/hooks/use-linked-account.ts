import { useCallback, useState } from "react";

/**
 * Whether /admin?user=N is still opening the account it names, so the directory
 * is not drawn in its place. Read once from the first URL and only ever turned
 * off: following the address bar flashed it again while an account closed.
 */
export function useLinkedAccount(
  userParam: string | null | undefined,
): [opening: boolean, settled: () => void] {
  // The same test handleQueryChange makes before it asks for the account: an
  // id it will not fetch must never be waited for.
  const [opening, setOpening] = useState(
    () => Number.parseInt(userParam ?? "", 10) > 0,
  );
  const settled = useCallback(() => setOpening(false), []);
  return [opening, settled];
}
