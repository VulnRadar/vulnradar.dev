import { headers } from "next/headers";

/**
 * The query of the page being rendered, from the x-search header middleware.ts
 * sets. Layouts get no searchParams, and one that seeds a skeleton has to know
 * which scan or tab the page opens on.
 */
export async function requestSearch(): Promise<URLSearchParams> {
  return new URLSearchParams((await headers()).get("x-search") ?? "");
}
