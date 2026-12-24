"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import {
  isUntrustedLink,
  outsideLink,
  trustedHosts,
} from "@/components/shared/outside-link";

const loadNotice = () =>
  import("@/components/shared/leaving-notice").then((m) => ({
    default: m.LeavingNotice,
  }));
const LeavingNotice = dynamic(loadNotice, { ssr: false });

export interface Leaving {
  url: URL;
  untrusted: boolean;
}

/**
 * Says where a link goes before it leaves the site. One listener on the
 * document, so a link added anywhere later is covered without knowing about
 * this. Without JavaScript the links simply work.
 */
export function LeavingNoticeMount() {
  const [leaving, setLeaving] = useState<Leaving | null>(null);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      // auxclick is every other button; the right one opens a menu, not a link.
      if (event.button > 1 || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.hasAttribute("data-leaving-confirmed")) return;
      const url = outsideLink(link.href, window.location.href);
      if (!url) return;
      const untrusted = isUntrustedLink(link, window.location.pathname);
      if (!untrusted && trustedHosts().includes(url.host)) return;
      event.preventDefault();
      loadNotice().then(
        () => setLeaving({ url, untrusted }),
        // The notice could not be loaded: the link still has to work.
        () => window.open(url.href, "_blank", "noopener,noreferrer"),
      );
    }
    // Capturing, so a component that stops the click does not skip the notice.
    document.addEventListener("click", onClick, true);
    document.addEventListener("auxclick", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("auxclick", onClick, true);
    };
  }, []);

  return leaving ? (
    <LeavingNotice {...leaving} onClose={() => setLeaving(null)} />
  ) : null;
}
