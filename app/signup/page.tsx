import { Suspense } from "react";
import { cookies } from "next/headers";
import { AuthSplitLayout } from "@/components/auth/auth-split-layout";
import { SignupFormSkeleton } from "@/components/auth/auth-form-skeleton";
import {
  referralCookieName,
  signupReferral,
} from "@/lib/referrals/attribution";
import { SignupPageContent } from "@/app/signup/signup-page-content";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function SignupPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <Suspense
      fallback={
        <AuthSplitLayout>
          <SignupFormSkeleton />
        </AuthSplitLayout>
      }
    >
      <SignupBody searchParams={searchParams} />
    </Suspense>
  );
}

// The fallback is prerendered into the static HTML, so it is the first paint
// on a phone and the whole of what a crawler sees for /signup.

// The referral line is decided on the server: its percent is an admin setting,
// and its code may sit in an HttpOnly cookie.
async function SignupBody({ searchParams }: { searchParams: SearchParams }) {
  const referral = await signupReferral(
    (await searchParams).ref,
    (await cookies()).get(referralCookieName())?.value,
  );
  return <SignupPageContent referral={referral} />;
}
