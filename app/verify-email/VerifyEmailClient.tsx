"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  VerifyEmailLoading,
  VerifyEmailSuccess,
  VerifyEmailError,
  VerifyEmailExpired,
  VerifyEmailAlready,
} from "@/components/auth";
import type { VerifyEmailErrorReason } from "@/components/auth/verify-email-error";
import { AuthLayout } from "@/components/auth/auth-layout";
import {
  readPostVerifyRedirect,
  rememberPostVerifyRedirect,
} from "@/components/auth/redirect-target";
import { API, ROUTES } from "@/lib/config/client-constants";

type VerifyStatus =
  "loading" | "success" | "error" | "expired" | "already-verified";

export default function VerifyEmailClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const verificationAttempted = useRef(false);

  const [status, setStatus] = useState<VerifyStatus>("loading");
  const [errorReason, setErrorReason] =
    useState<VerifyEmailErrorReason>("unrecognised");
  const [changedTo, setChangedTo] = useState<string | undefined>();

  useEffect(() => {
    if (!token) {
      // oxlint-disable-next-line react/set-state-in-effect -- derives initial UI state from a URL param read once on mount, guarded by verificationAttempted below from ever re-firing
      setStatus("error");
      setErrorReason("no-token");
      return;
    }

    // Prevent double-execution in React strict mode
    if (verificationAttempted.current) return;
    verificationAttempted.current = true;

    async function verify() {
      try {
        const res = await fetch(API.AUTH.VERIFY_EMAIL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });

        const data = await res.json();

        if (data.alreadyVerified) {
          setStatus("already-verified");
          return;
        }

        // Without this, an expired link read as an invalid one, with no way to
        // ask for a new one.
        if (data.expired) {
          setStatus("expired");
          return;
        }

        if (!res.ok) {
          setStatus("error");
          setErrorReason(res.status === 409 ? "address-taken" : "unrecognised");
          return;
        }

        setStatus("success");
        if (data.emailChanged && typeof data.user?.email === "string") {
          setChangedTo(data.user.email);
        }

        // Read now rather than when the timer fires: the cookie is scoped to
        // this page, and anyone who clicked the button has already left it.
        const target = readPostVerifyRedirect(ROUTES.DASHBOARD);
        setTimeout(() => {
          // Cleared after one use, or an email change verified later in this
          // browser would land on the target of an unrelated signup.
          rememberPostVerifyRedirect(null);
          router.push(target);
          router.refresh();
        }, 2000);
      } catch {
        setStatus("error");
        setErrorReason("unreachable");
      }
    }

    verify();
  }, [token, router]);

  function renderContent() {
    switch (status) {
      case "loading":
        return <VerifyEmailLoading />;
      case "success":
        return <VerifyEmailSuccess changedTo={changedTo} />;
      case "error":
        return <VerifyEmailError reason={errorReason} />;
      case "expired":
        return <VerifyEmailExpired />;
      case "already-verified":
        return <VerifyEmailAlready />;
      default:
        return <VerifyEmailLoading />;
    }
  }

  return <AuthLayout>{renderContent()}</AuthLayout>;
}
