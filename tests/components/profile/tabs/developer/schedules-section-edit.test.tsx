/**
 * The recurring-scans list shows why a schedule is not running and edits one
 * in a dialog instead of deleting and recreating it, which lost its team and
 * its history. No DOM here, so React state is stood in for by a slot per
 * useState call, as in webhooks-section-edit-dialog.test.tsx.
 */
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("./_mock-next-intl")).mockNextIntl(
    await importOriginal<typeof import("next-intl")>(),
  ),
);
import { renderToStaticMarkup } from "react-dom/server";

const slots: unknown[] = [];
let cursor = 0;

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const at = cursor++;
      if (!(at in slots)) {
        slots[at] = typeof initial === "function" ? initial() : initial;
      }
      return [
        slots[at],
        (next: unknown) => {
          slots[at] = typeof next === "function" ? next(slots[at]) : next;
        },
      ];
    },
  };
});

vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Dialog: Pass,
    DialogBody: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});

type ButtonProps = {
  "aria-label"?: string;
  className?: string;
  onClick?: () => void;
};
const buttons: ButtonProps[] = [];

vi.mock("@/components/ui/button", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/ui/button")>();
  return {
    ...actual,
    Button: (props: React.ComponentProps<typeof actual.Button>) => {
      buttons.push(props as ButtonProps);
      return <actual.Button {...props} />;
    },
  };
});

type BoxProps = { onCheckedChange?: (on: boolean) => void };
const boxes: BoxProps[] = [];

vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: (props: BoxProps) => {
    boxes.push(props);
    return null;
  },
}));

type CapturedProps = {
  title: ReactNode;
  dirty?: boolean;
  canSave?: boolean;
  onSave: () => unknown;
};
const captured: CapturedProps[] = [];

vi.mock("@/components/shared/edit-dialog", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/shared/edit-dialog")>();
  return {
    ...actual,
    EditDialog: (props: CapturedProps) => {
      captured.push(props);
      return (actual.EditDialog as (p: CapturedProps) => ReactNode)(props);
    },
  };
});

const { ScheduleEditDialog, SchedulesSection } =
  await import("@/components/profile/tabs/developer/schedules-section");
const { editDraftOf } =
  await import("@/components/profile/tabs/developer/schedule-form-utils");
type ScheduleRow =
  import("@/components/profile/tabs/developer/schedule-form-utils").ScheduleRow;

const ROW: ScheduleRow = {
  id: 5,
  url: "https://example.com",
  frequency: "weekly",
  active: true,
  created_at: "2026-11-01T00:00:00.000Z",
  last_run: null,
  next_run: null,
  preferred_hour_utc: 9,
  preferred_day_of_week: 1,
  preferred_day_of_month: 12,
  user_id: 7,
  team_id: null,
};

function render(node: ReactNode): string {
  cursor = 0;
  return renderToStaticMarkup(<>{node}</>);
}

function last(): CapturedProps {
  const props = captured.at(-1);
  if (!props) throw new Error("EditDialog was never rendered");
  return props;
}

/** What useConfirm is holding open, read from its state slot. */
function askedFor() {
  return slots.find(
    (slot) =>
      typeof slot === "object" &&
      slot !== null &&
      "confirmLabel" in slot &&
      "onConfirm" in slot,
  ) as
    | { title: string; confirmLabel: string; onConfirm: () => Promise<void> }
    | undefined;
}

const NOOP = () => {};
const TEAMS = { all: [], assignable: [], loaded: true };

function section(
  schedules: ScheduleRow[],
  extra: Partial<React.ComponentProps<typeof SchedulesSection>> = {},
) {
  return (
    <SchedulesSection
      schedules={schedules}
      scheduleUrl=""
      onScheduleUrlChange={NOOP}
      scheduleFreq="weekly"
      onScheduleFreqChange={NOOP}
      scheduleHourLocal={9}
      onScheduleHourLocalChange={NOOP}
      scheduleDayOfWeekLocal={1}
      onScheduleDayOfWeekLocalChange={NOOP}
      scheduleDayOfMonthLocal={1}
      onScheduleDayOfMonthLocalChange={NOOP}
      addingSchedule={false}
      onAddSchedule={NOOP}
      onRequestConfirm={NOOP}
      scheduleTimestamp={() => null}
      userPlan="business"
      minIntervalHours={1}
      onToggleSchedule={NOOP}
      togglingScheduleId={null}
      onRunSchedule={NOOP}
      startingScheduleId={null}
      currentUserId={7}
      teams={TEAMS}
      assigningTeamScheduleId={null}
      onAssignScheduleTeam={async () => null}
      {...extra}
    />
  );
}

beforeEach(() => {
  slots.length = 0;
  captured.length = 0;
  buttons.length = 0;
  boxes.length = 0;
  cursor = 0;
});

describe("the add form", () => {
  it("says a quick schedule scans the start page only, and offers visibility, scope and options", () => {
    const html = render(section([]));
    expect(html).toContain("Scans the start page only.");
    expect(html).toContain('for="schedule-visibility"');
    expect(html).toContain("Private, only you and your team");
    expect(html).toContain('for="schedule-mode"');
    expect(html).toContain("Crawl the site");
    expect(html).toContain("Capture a screenshot");
    expect(html).toContain("Scan common ports");
  });
});

describe("keep only the newest result", () => {
  it("asks before it is turned on, and not before it is turned off", () => {
    const onAddSchedule = vi.fn();
    /** What Add would send as the form stands now. */
    const keeps = () => {
      boxes.length = 0;
      buttons.length = 0;
      render(section([], { onAddSchedule, scheduleUrl: "https://a.example" }));
      buttons.find((b) => b.className === "shrink-0")?.onClick?.();
      return onAddSchedule.mock.calls.at(-1)?.[0].keepLatestOnly;
    };
    // Screenshot, ports, then this one.
    const toggle = (on: boolean) => boxes[2].onCheckedChange?.(on);

    expect(keeps()).toBe(false);
    toggle(true);
    const request = askedFor();
    expect(request?.title).toBe("Delete older results of this site?");
    expect(keeps()).toBe(false);

    void request?.onConfirm();
    expect(keeps()).toBe(true);

    toggle(false);
    expect(keeps()).toBe(false);
  });
});

describe("a row", () => {
  it("shows why a plan-gated schedule is not running, linking to its history", () => {
    const html = render(
      section([
        {
          ...ROW,
          frequency: "hourly",
          last_outcome: "plan_gated",
          last_outcome_reason: "Hourly needs Business. Switch to Every 6 hours",
        },
      ]),
    );
    expect(html).toContain(
      "Not running: Hourly needs Business. Switch to Every 6 hours",
    );
    expect(html).toContain('href="/history?q=https%3A%2F%2Fexample.com"');
  });

  it("shows a failure streak", () => {
    const html = render(
      section([
        {
          ...ROW,
          last_outcome: "failed",
          last_outcome_reason: "site unreachable",
          consecutive_failures: 3,
        },
      ]),
    );
    expect(html).toContain("Last run failed: site unreachable, 3 in a row");
  });

  it.each([
    ["pauses a running schedule", true, "Pause", false],
    ["resumes a paused one", false, "Resume", true],
  ])("%s", (_, active, verb, asksFor) => {
    const onToggleSchedule = vi.fn();
    render(section([{ ...ROW, active }], { onToggleSchedule }));
    const button = buttons.find((b) => b["aria-label"]?.startsWith(verb));
    button?.onClick?.();
    expect(onToggleSchedule).toHaveBeenCalledWith(ROW.id, asksFor);
  });

  it("badges visibility, and a stored null is private", () => {
    const html = render(
      section([ROW, { ...ROW, id: 6, is_public: true, mode: "deep" }]),
    );
    expect(html).toContain("Private");
    expect(html).toContain("Public");
    expect(html).toContain("Crawls site");
  });

  it("has an Edit control for a writable row, and none without a save handler", () => {
    const withEdit = render(
      section([ROW], { onSaveScheduleEdit: async () => null }),
    );
    expect(withEdit).toContain(
      'aria-label="Edit scheduled scan for https://example.com"',
    );
    expect(render(section([ROW]))).not.toContain("Edit scheduled scan for");
  });

  it("has no Edit control for a schedule the viewer cannot write", () => {
    const html = render(
      section([{ ...ROW, user_id: 99, team_id: 3 }], {
        onSaveScheduleEdit: async () => null,
      }),
    );
    expect(html).not.toContain("Edit scheduled scan for");
  });
});

describe("the edit dialog", () => {
  const onClose = vi.fn();

  it("opens on the saved values with Cancel and Save", () => {
    const html = render(
      <ScheduleEditDialog
        schedule={ROW}
        isOwner
        userPlan="business"
        minIntervalHours={1}
        onSave={async () => null}
        onClose={onClose}
      />,
    );
    expect(html).toContain("Edit recurring scan");
    expect(html).toContain('id="edit-schedule-url"');
    expect(html).toContain('value="https://example.com"');
    expect(html).toContain('for="edit-schedule-freq"');
    expect(html).toContain('for="edit-schedule-visibility"');
    expect(html).toContain("Scans the start page only.");
    expect(html).toContain(">Cancel<");
    expect(last().dirty).toBe(false);
    expect(last().canSave).toBe(false);
  });

  it("saves only what changed", async () => {
    const onSave = vi.fn(async () => null);
    const dialog = (
      <ScheduleEditDialog
        schedule={ROW}
        isOwner
        userPlan="business"
        minIntervalHours={1}
        onSave={onSave}
        onClose={onClose}
      />
    );
    render(dialog);
    slots[0] = { ...editDraftOf(ROW), frequency: "daily" };
    render(dialog);

    expect(last().dirty).toBe(true);
    expect(last().canSave).toBe(true);
    await last().onSave();
    expect(onSave).toHaveBeenCalledWith(5, { frequency: "daily" });
  });

  it("asks before making a private schedule public, and saves only once confirmed", async () => {
    const onSave = vi.fn(async () => null);
    const onClosed = vi.fn();
    const dialog = (
      <ScheduleEditDialog
        schedule={ROW}
        isOwner
        userPlan="business"
        minIntervalHours={1}
        onSave={onSave}
        onClose={onClosed}
      />
    );
    render(dialog);
    const draft = editDraftOf(ROW);
    slots[0] = { ...draft, options: { ...draft.options, isPublic: true } };
    render(dialog);

    const outcome = await last().onSave();
    const { KEEP_OPEN } = await import("@/components/shared/edit-dialog");
    expect(outcome).toBe(KEEP_OPEN);
    expect(onSave).not.toHaveBeenCalled();

    const request = askedFor();
    expect(request?.confirmLabel).toBe("Make public");
    await request?.onConfirm();
    expect(onSave).toHaveBeenCalledWith(5, { isPublic: true });
    expect(onClosed).toHaveBeenCalled();
  });

  it("does not ask when the change keeps the schedule private", async () => {
    const onSave = vi.fn(async () => null);
    const dialog = (
      <ScheduleEditDialog
        schedule={ROW}
        isOwner
        userPlan="business"
        minIntervalHours={1}
        onSave={onSave}
        onClose={onClose}
      />
    );
    render(dialog);
    slots[0] = { ...editDraftOf(ROW), frequency: "daily" };
    render(dialog);

    await last().onSave();
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("holds Save closed on a cadence the plan does not include", () => {
    const dialog = (
      <ScheduleEditDialog
        schedule={ROW}
        isOwner
        userPlan="team"
        minIntervalHours={6}
        onSave={async () => null}
        onClose={onClose}
      />
    );
    render(dialog);
    slots[0] = { ...editDraftOf(ROW), frequency: "hourly" };
    render(dialog);

    expect(last().dirty).toBe(true);
    expect(last().canSave).toBe(false);
  });

  it("gives a teammate the timing only", () => {
    const html = render(
      <ScheduleEditDialog
        schedule={ROW}
        isOwner={false}
        userPlan="business"
        minIntervalHours={1}
        onSave={async () => null}
        onClose={onClose}
      />,
    );
    expect(html).not.toContain('id="edit-schedule-url"');
    expect(html).not.toContain("edit-schedule-visibility");
    expect(html).toContain("Only the person who created this schedule");
  });
});
