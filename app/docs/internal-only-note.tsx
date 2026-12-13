import Link from "next/link";

/**
 * What a guide says where it used to list session-only endpoints. Those routes
 * moved under the internal prefix, which carries no contract, so the guide
 * sends the reader to the app and points at the one section of the API
 * reference that names the moved routes.
 */
export function InternalOnlyNote({ extra }: { extra?: string }) {
  return (
    <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
      Manage this in the app. There is no public API for it yet.{" "}
      {extra ? `${extra} ` : null}The routes the app itself calls are{" "}
      <Link
        href="/docs/api#moved-to-internal"
        className="text-primary underline-offset-2 hover:underline"
      >
        internal and unsupported
      </Link>
      : they can change in any release, so do not build on them.
    </p>
  );
}
