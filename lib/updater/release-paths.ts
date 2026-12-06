/**
 * Which paths in a release survive an update, and which do not.
 *
 * Its own module, with no imports, because these lists are read by the update
 * job AND by the guard that checks the repository root against them. Left in
 * apply.ts they could not be read without pulling in the database pool
 * through the release client, so the guard could not exist.
 */
/**
 * PROTECTED: never copied over and never pruned. User data and expensive
 * build/dependency output that MUST survive an update untouched. .env and
 * .env.* (but not .env.example, the release's template) are always protected
 * by copy-with-excludes' own DOTENV rule, so they don't need listing here.
 *   - names (any depth): the dependency tree and git metadata.
 *   - root prefixes: build output (.next), the DB backup directory (which also
 *     holds the updater's backups of edited files, under backups/updater),
 *     the legacy on-disk avatar dir + any other runtime data, and caches.
 *   - public/local: the operator's own static files (a logo, a favicon), served
 *     at /local/... and documented as the place for them. No release ships a
 *     file there, so the copy can never overwrite one.
 */
export const PROTECTED_NAMES = ["node_modules", ".git"];

export const PROTECTED_PREFIXES = [
  ".next",
  "data",
  "backups",
  ".npm",
  ".cache",
  "logs",
  "uploads",
  "public/local",
];

/**
 * Files operators are told to edit. The update merges their edits into the
 * release's copy instead of overwriting them (operator-edits.ts).
 */
export const OPERATOR_EDITED_FILES = ["lib/config/config-values.ts"];

/**
 * STRIP: paths that ship in the release tarball and that a running install
 * has no reason to hold. Excluded from the copy AND pruned from the
 * destination, so an install that predates an entry loses it on the next
 * update.
 *
 * Root-level prefixes only, so a legitimately-needed path deeper in the tree
 * that happens to share a name is never at risk: "tests" removes ./tests and
 * never lib/scanner/tests.
 *
 * The bar is "nothing npm run build, npm start, or an operator command reads
 * it", which is why several things that look strippable are not. README.md
 * and SECURITY.md stay because the self-hosting docs send operators to them
 * by name at the install root. .env.example stays because it is the template
 * those docs tell you to copy. .gitignore stays because deleting it from an
 * install that was git cloned turns .env into an untracked file someone can
 * commit. docker-compose.yml stays because it is a documented way to run the
 * database, and scripts/ stays because npm run build compiles the knowledge
 * files with it and half the operator tooling lives there.
 */
export const STRIP_PREFIXES = [
  // Test suites and the config that runs them.
  "tests",
  "vitest.config.ts",
  // Separate products that are not this app. They have their own
  // repositories now (VulnRadar/vulnradar-extension, VulnRadar/vulnradar-cli),
  // but the release tarball of every tag from before the move still carries
  // them. The CLI is published to npm as `vulnradar`, so `npx vulnradar` keeps
  // working with the bundled copy gone.
  "extension",
  "cli",
  // Repository plumbing: CI workflows, agent config, audit records.
  ".github",
  ".claude",
  "audits",
  // The configuration of CI's secret scan, image scan and Dockerfile lint.
  // Only those CI jobs read them.
  ".gitleaks.toml",
  ".gitleaksignore",
  ".grype.yaml",
  ".hadolint.yaml",
  // Developer tooling. `next build` does not lint at all since Next 16, and
  // nothing at runtime reads any of these.
  "eslint.config.mjs",
  ".oxlintrc.json",
  ".prettierignore",
  "components.json",
  // Inputs for building the container image. An install updated by this flow
  // builds no image, and an install that came FROM one never runs this code.
  "Dockerfile",
  ".dockerignore",
  // Repository documents the app never reads. SECURITY-POSTURE.md describes
  // how vulnradar.dev itself is deployed, which is not a fact about anyone
  // else's install. THIRD_PARTY_NOTICES.md goes with LICENSE: it credits the
  // typeface the wordmark's outlines were drawn from, ships no font, and
  // nothing at runtime reads it.
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "CONTRIBUTING.md",
  "CODE_OF_CONDUCT.md",
  "SECURITY-POSTURE.md",
  // The design rules. Read by people changing the code, never by the app.
  "STYLE.md",
];
