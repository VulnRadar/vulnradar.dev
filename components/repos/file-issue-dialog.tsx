"use client";

import { PHONE_SHEET_PANEL } from "./phone-sheet";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InlineAlert } from "@/components/shared/inline-alert";
import { SignInLink, signInHrefOf } from "@/components/shared/sign-in-link";
import { apiPost, ApiError } from "@/lib/api/client";
import { API } from "@/lib/config/client-constants";
import { safeHref } from "@/lib/ui/utils";

const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/**
 * "File as GitHub issue" for a repo scan: the same dialog, request and outcome
 * a saved URL scan gets from its actions menu (components/scanner/
 * scan-actions-menu.tsx), with the scanned repo filled in. The dialog is the
 * confirmation: nothing is filed until Create issue is pressed. Mount it while
 * open so each opening starts from the scanned repo.
 */
export function FileRepoIssueDialog({
  onOpenChange,
  scanId,
  defaultRepo,
}: {
  onOpenChange: (open: boolean) => void;
  scanId: string;
  defaultRepo: string;
}) {
  const [repo, setRepo] = useState(defaultRepo);
  const [filing, setFiling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signInHref, setSignInHref] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  async function fileIssue() {
    if (filing) return;
    const target = repo.trim();
    if (!REPO_RE.test(target)) {
      setError("Enter a repository as owner/name (e.g. octocat/site).");
      return;
    }
    setFiling(true);
    setError(null);
    setSignInHref(null);
    try {
      const data = await apiPost<{ url: string }>(API.SCAN_GITHUB_ISSUE, {
        scanId,
        repo: target,
      });
      setCreated(data.url);
    } catch (err) {
      setSignInHref(signInHrefOf(err));
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not file the issue. Try again.",
      );
    } finally {
      setFiling(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !filing && onOpenChange(next)}>
      <DialogContent variant="shell" size="sm" className={PHONE_SHEET_PANEL}>
        <DialogHeader>
          <DialogTitle>File as GitHub issue</DialogTitle>
          <DialogDescription>
            Opens an issue listing this scan&apos;s findings by severity and
            title. If the repository is public, anyone can read it.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          {created ? (
            <InlineAlert tone="success">
              <p className="text-foreground">Issue created.</p>
              <a
                href={safeHref(created)}
                target="_blank"
                rel="noreferrer"
                className="text-primary hover:underline break-all"
              >
                {created}
              </a>
            </InlineAlert>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="repo-issue-target">Repository</Label>
              <Input
                id="repo-issue-target"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="owner/name"
                autoComplete="off"
                spellCheck={false}
              />
              {error && (
                <InlineAlert tone="error">
                  {error}
                  <SignInLink href={signInHref} />
                </InlineAlert>
              )}
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          {created ? (
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          ) : (
            <>
              <Button
                variant="ghost"
                onClick={() => onOpenChange(false)}
                disabled={filing}
              >
                Cancel
              </Button>
              <Button onClick={fileIssue} disabled={filing} className="gap-2">
                {filing && (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                )}
                {filing ? "Filing..." : "Create issue"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
