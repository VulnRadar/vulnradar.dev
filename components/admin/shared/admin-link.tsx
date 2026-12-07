"use client";

import * as React from "react";

/**
 * A link to another admin destination (`/admin?tab=users&user=7`) that does
 * not reload the page. The admin page listens to popstate only, so a bare
 * next/link would change the URL and leave the tab where it was; the page
 * provides `navigate`, which writes history and re-reads the query itself.
 *
 * Outside the provider, and for ctrl, meta, shift, alt and middle clicks or a
 * `target`, it is the plain anchor it renders, so "open in a new tab" works
 * and a panel rendered on its own (a test, a standalone page) still links.
 */
const AdminNavContext = React.createContext<((href: string) => void) | null>(
  null,
);

export const AdminNavProvider = AdminNavContext.Provider;

export function AdminLink({
  href,
  onClick,
  target,
  children,
  ...rest
}: React.ComponentPropsWithoutRef<"a"> & { href: string }) {
  const navigate = React.useContext(AdminNavContext);
  return (
    <a
      href={href}
      target={target}
      onClick={(e) => {
        onClick?.(e);
        if (
          !navigate ||
          e.defaultPrevented ||
          target ||
          e.button !== 0 ||
          e.ctrlKey ||
          e.metaKey ||
          e.shiftKey ||
          e.altKey
        ) {
          return;
        }
        e.preventDefault();
        navigate(href);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
