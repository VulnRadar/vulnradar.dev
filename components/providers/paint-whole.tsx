const END = "page-drawn";

/**
 * Holds the first paint until the HTML of the page inside has arrived.
 *
 * On a slow device the browser paints a page it has half of, and a row that
 * sits on the right (the history filters, an admin panel's buttons) slides
 * left as the rest of it comes in. For the app's own pages, whose first HTML
 * is short. Not for a long public page, which should show its top at once.
 *
 * A browser that does not know rel="expect" ignores it.
 */
export function PaintWhole({ children }: { children: React.ReactNode }) {
  return (
    <>
      <link rel="expect" href={`#${END}`} blocking="render" />
      {children}
      <span id={END} hidden />
    </>
  );
}
