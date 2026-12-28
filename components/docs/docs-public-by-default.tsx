import { DocsCallout } from "./docs-callout";
import { InlineCode } from "./docs-inline-code";

/**
 * The privacy default a reader most needs before a first scan, said once so the
 * pages that carry it (the docs home, /docs/quickstart and /docs/sharing)
 * cannot drift apart. The switch names are the ones on
 * the screen, and tests/app/docs/privacy-default-callout.test.ts reads them from
 * the profile tab and the scan form's messages.
 */
export function DocsPublicByDefault() {
  return (
    <DocsCallout variant="info" title="A new account keeps its scans private">
      <p>
        A public scan publishes a read-only page at{" "}
        <InlineCode>/host/&lt;hostname&gt;</InlineCode>.{" "}
        <strong className="text-foreground">
          Profile &gt; Privacy &gt; Scans are public by default
        </strong>{" "}
        turns that on or off for new scans, and{" "}
        <strong className="text-foreground">Keep this scan private</strong> on
        the scan form decides it for one scan. An account made before version
        4.2.8 kept its setting, which was public unless its owner changed it. A
        share link is different: it is private, and it appears in the Public
        Scans directory only if you turn on listing for that link.
      </p>
    </DocsCallout>
  );
}
