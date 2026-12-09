import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * No other project's repository is linked or named anywhere in the tree.
 *
 * Two unrelated GitHub projects share this product's name, and search engines
 * have answered a query for it with one of them. A link to either, in a
 * README, a doc page, a changelog line or a metadata field, would tell a
 * crawler the wrong repository is ours. This reads every tracked text file
 * outside tests/ and fails, naming the file and line, on:
 *
 *   - a github.com/<owner>/<repo> URL whose repo is VulnRadar or vulnradar.dev
 *     under any owner other than VulnRadar (any case), and
 *   - the owner names of the two other projects, anywhere.
 *
 * tests/ is left out because its guards have to name the other projects
 * (tests/components/seo/repository-identity.test.tsx names the one search
 * results showed, and tests/repo/release-identities.test.ts holds a forged
 * signer identity it must refuse). That also means a changelog line for this
 * work names neither project: lib/changelog/data.ts and the generated
 * knowledge files are read here like everything else.
 */

const ROOT = path.resolve(__dirname, "../..");
const OWNER = "VulnRadar";

const REPO_URL = /github\.com\/([\w.-]+)\/(vulnradar(?:\.dev)?)(?![\w-])/gi;
const OTHER_PROJECTS = /wtfadi|adixnet|rogolabs/i;

interface Hit {
  line: number;
  text: string;
}

function findForeignRepoLinks(source: string): Hit[] {
  const hits: Hit[] = [];
  source.split(/\r?\n/).forEach((text, i) => {
    const foreignOwner = [...text.matchAll(REPO_URL)].some(
      (m) => m[1].toLowerCase() !== OWNER.toLowerCase(),
    );
    if (foreignOwner || OTHER_PROJECTS.test(text)) {
      hits.push({ line: i + 1, text: text.trim().slice(0, 120) });
    }
  });
  return hits;
}

function trackedFilesOutsideTests(): string[] {
  return execFileSync("git", ["ls-files", "-z", ":!tests"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter(Boolean);
}

describe("the matcher", () => {
  it("fails a link to another owner's VulnRadar repository, in any case", () => {
    for (const text of [
      "https://github.com/someone/VulnRadar",
      "see github.com/someone/vulnradar.dev/issues",
      "git+https://github.com/SOMEONE/VULNRADAR.git",
      "[x](https://github.com/someone/vulnradar#readme)",
    ]) {
      expect(findForeignRepoLinks(text), text).toHaveLength(1);
    }
  });

  it("passes this project's own repositories, in any case", () => {
    for (const text of [
      "https://github.com/VulnRadar/vulnradar.dev",
      "https://github.com/vulnradar/VulnRadar.dev/issues/new",
      "https://github.com/VulnRadar/vulnradar-extension",
      "git+https://github.com/VulnRadar/vulnradar.dev.git",
      "https://github.com/someone/else",
    ]) {
      expect(findForeignRepoLinks(text), text).toEqual([]);
    }
  });

  it("fails the other projects' owner names anywhere, on the line it is on", () => {
    const hits = findForeignRepoLinks("ok\nsee Wtfadi here\nok\nRogoLabs\n");
    expect(hits.map((h) => h.line)).toEqual([2, 4]);
    expect(findForeignRepoLinks("adixnet")).toHaveLength(1);
  });
});

describe("the tracked tree", () => {
  it("links no other project's repository and names neither of them", () => {
    const problems: string[] = [];
    for (const file of trackedFilesOutsideTests()) {
      let buffer: Buffer;
      try {
        buffer = fs.readFileSync(path.join(ROOT, file));
      } catch {
        continue; // tracked but absent in this checkout
      }
      if (buffer.includes(0)) continue; // binary
      for (const hit of findForeignRepoLinks(buffer.toString("utf8"))) {
        problems.push(`${file}:${hit.line}: ${hit.text}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("package.json names the real repository", () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
  );

  it("has the repository, homepage and bugs fields", () => {
    expect(pkg.repository).toEqual({
      type: "git",
      url: "git+https://github.com/VulnRadar/vulnradar.dev.git",
    });
    expect(pkg.homepage).toBe("https://vulnradar.dev");
    expect(pkg.bugs).toBe("https://github.com/VulnRadar/vulnradar.dev/issues");
  });
});
