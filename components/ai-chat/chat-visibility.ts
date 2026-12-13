/**
 * Where the floating AI chat does not appear. One list for both halves of the
 * widget: ChatWidgetMount (components/shared/chat-widget-mount.tsx) uses it to
 * skip downloading the widget at all, and ChatWidget uses it to stand down
 * after a client-side navigation into one of these areas.
 *
 * - /browser/: the live session viewer has its own focused UI, and a floating
 *   chat button on top of it is a distraction.
 * - /docs: the docs have their own floating "Contents" trigger in the same
 *   bottom-right corner (components/docs/docs-mobile-nav.tsx), and readers
 *   digging through reference material are already self-serving.
 * - /admin: staff operating the platform are not the audience this support
 *   widget is built for.
 */
export function chatHiddenOn(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return (
    pathname.startsWith("/browser/") ||
    pathname.startsWith("/docs") ||
    pathname.startsWith("/admin")
  );
}
