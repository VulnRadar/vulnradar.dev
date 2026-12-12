import Link from "next/link";
import { useTranslations } from "next-intl";
import { ApiError } from "@/lib/api/client";

/** Where a failed request says to sign in again: set on a 401 from apiClient. */
export function signInHrefOf(err: unknown): string | null {
  return err instanceof ApiError && err.status === 401
    ? (err.signInHref ?? null)
    : null;
}

/** The "Sign in" link that follows the session-expired message. */
export function SignInLink({ href }: { href: string | null }) {
  if (!href) return null;
  return (
    <>
      {" "}
      <Link href={href} className="font-medium underline underline-offset-2">
        <SignInText />
      </Link>
    </>
  );
}

function SignInText() {
  return useTranslations("common")("signIn");
}
