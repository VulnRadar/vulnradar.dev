import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// break-all (word-break: break-all) splits any word at any letter, so a plain
// sentence in a narrow box wrapped as "u / nder". wrap-anywhere
// (overflow-wrap: anywhere) breaks between words and splits a long token such
// as a hash or a URL only when it would overflow, which is the job break-all
// was being used for. Comments that say why it is wrong are allowed.
describe("no break-all in the UI", () => {
  it("is used nowhere outside a comment", () => {
    let out = "";
    try {
      out = execFileSync(
        "git",
        ["grep", "-n", "-E", "break-all", "--", "app", "components", "lib"],
        { encoding: "utf8" },
      );
    } catch {
      // git grep exits 1 when nothing matches.
    }
    const hits = out
      .split("\n")
      .filter(Boolean)
      .filter((line) => {
        const text = line.split(":").slice(2).join(":").trim();
        return !/^(\/\/|\*|\/\*|\{\/\*)/.test(text);
      });
    expect(hits).toEqual([]);
  });
});
