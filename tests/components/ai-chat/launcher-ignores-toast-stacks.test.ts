import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Both toast stacks sit at the launcher's own bottom. If the launcher's
// action-bar probe reads one as a bar, it lifts, the stack follows, the probe
// misses it and both drop back: the toast bobbed up and down non-stop.
describe("the launcher's bar probe and the toast stacks", () => {
  it.each([
    "components/ui/toast.tsx",
    "components/shared/site-notifications.tsx",
  ])("%s marks its stack as riding the launcher", (file) => {
    expect(readFileSync(file, "utf8")).toContain('data-rides-launcher=""');
  });

  it("skips a stack that rides the launcher", () => {
    expect(readFileSync("components/ai-chat/chat-widget.tsx", "utf8")).toMatch(
      /dataset\.ridesLauncher !== undefined\) continue;/,
    );
  });
});
