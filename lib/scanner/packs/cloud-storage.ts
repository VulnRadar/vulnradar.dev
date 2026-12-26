import type { CheckHit } from "../check-types";
import type { PageContext } from "../page-context";
import type {
  CheckPack,
  PackCheckMeta,
  ProbeResponse,
  ReferencedResourceCheck,
} from "./types";

/**
 * Check pack: cloud storage the page references.
 *
 * Every check here is a referenced-resource check: the page names a storage
 * URL, the probe runner (lib/scanner/probe-runner.ts) fetches the bucket's
 * root once with a GET on the hosts the check names, and the check reads the
 * answer. Nothing sends a body or a credential, and nothing reaches a host the
 * page does not itself reference.
 *
 * What the older checks already cover and this pack does not repeat: AWS S3,
 * Google Cloud Storage (path style) and Azure Blob listings
 * (checkBucketListing in async-checks.ts), and the passive NoSuchBucket text
 * in a page (aws-s3-nosuchbucket-error). This pack adds the providers they do
 * not know, the Google vhost form they cannot see, and the question none of
 * them asks: does a bucket the page loads code from still exist?
 *
 * shortcut: an Azure storage account that no longer resolves is not built
 * here. The runner reaches verify() only when the request got an answer, and
 * a name that does not resolve never does; it needs a DNS check over names the
 * page references, which the DNS pack context does not offer.
 */

// A bucket name as every provider here writes it: 3 to 63 characters.
const BUCKET_NAME = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const MAX_REFS = 3;
const MAX_NAMES_SHOWN = 3;
const MAX_NAME_CHARS = 60;

interface BucketRef {
  provider: string;
  bucket: string;
  /** The URL whose answer says whether the bucket lists or exists. */
  root: string;
}

interface Endpoint {
  provider: string;
  /** The provider's own host, with no bucket in front of it. */
  host: RegExp;
}

/**
 * Split a URL into a bucket and the provider's endpoint, for both address
 * forms: the bucket as the first path segment on the endpoint host, or as the
 * leading label(s) of the host. A bucket may contain dots, so every dot is
 * tried as the end of the bucket name.
 */
function bucketRef(
  host: string,
  firstSegment: string | null,
  endpoints: readonly Endpoint[],
): { endpoint: Endpoint; bucket: string; pathStyle: boolean } | null {
  for (const endpoint of endpoints) {
    if (endpoint.host.test(host)) {
      const bucket = firstSegment?.toLowerCase() ?? "";
      return BUCKET_NAME.test(bucket)
        ? { endpoint, bucket, pathStyle: true }
        : null;
    }
    for (
      let dot = host.indexOf(".");
      dot !== -1;
      dot = host.indexOf(".", dot + 1)
    ) {
      if (!endpoint.host.test(host.slice(dot + 1))) continue;
      const bucket = host.slice(0, dot);
      return BUCKET_NAME.test(bucket)
        ? { endpoint, bucket, pathStyle: false }
        : null;
    }
  }
  return null;
}

function firstSegmentOf(pathname: string): string | null {
  return pathname.split("/")[1] || null;
}

function parseUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

// ── S3-compatible providers (not AWS) ───────────────────────────────────────

const SPACES: Endpoint = {
  provider: "DigitalOcean Spaces",
  host: /^[a-z0-9-]{2,30}\.digitaloceanspaces\.com$/,
};
const WASABI: Endpoint = {
  provider: "Wasabi",
  host: /^s3(?:\.[a-z0-9-]{2,30})?\.wasabisys\.com$/,
};
const OTHER_S3_COMPATIBLE: readonly Endpoint[] = [
  { provider: "Backblaze B2", host: /^s3\.[a-z0-9-]{2,30}\.backblazeb2\.com$/ },
  {
    provider: "Linode Object Storage",
    host: /^[a-z0-9-]{2,30}\.linodeobjects\.com$/,
  },
  {
    provider: "Vultr Object Storage",
    host: /^[a-z0-9-]{2,30}\.vultrobjects\.com$/,
  },
  {
    provider: "Scaleway Object Storage",
    host: /^s3\.[a-z0-9-]{2,30}\.scw\.cloud$/,
  },
];
const ALL_S3_COMPATIBLE = [SPACES, WASABI, ...OTHER_S3_COMPATIBLE];

const S3_COMPATIBLE_HOSTS = [
  "digitaloceanspaces.com",
  "wasabisys.com",
  "backblazeb2.com",
  "linodeobjects.com",
  "vultrobjects.com",
  "scw.cloud",
] as const;

// Scheme-less on purpose: "//host/..." and a JSON-escaped "https:\/\/host" are
// both written that way in scripts. The host is bounded, so a long run of
// letters costs a fixed amount per "//" and the scan stays linear.
const S3_COMPATIBLE_IN_TEXT =
  /\\?\/\\?\/([a-z0-9][a-z0-9.-]{2,150}\.(?:digitaloceanspaces\.com|wasabisys\.com|backblazeb2\.com|linodeobjects\.com|vultrobjects\.com|scw\.cloud))(?:\\?\/([a-z0-9][a-z0-9._-]{2,62}))?/gi;

function s3CompatibleRef(
  host: string,
  firstSegment: string | null,
  endpoints: readonly Endpoint[],
): BucketRef | null {
  // A Spaces CDN address is the same bucket on the CDN edge, which does not list.
  const origin = host
    .toLowerCase()
    .replace(/\.cdn\.digitaloceanspaces\.com$/, ".digitaloceanspaces.com");
  const found = bucketRef(origin, firstSegment, endpoints);
  if (!found) return null;
  return {
    provider: found.endpoint.provider,
    bucket: found.bucket,
    root: found.pathStyle
      ? `https://${origin}/${found.bucket}`
      : `https://${origin}/`,
  };
}

function s3CompatibleInText(
  page: PageContext,
  endpoints: readonly Endpoint[],
): string[] {
  const roots = new Set<string>();
  for (const m of page.body.matchAll(S3_COMPATIBLE_IN_TEXT)) {
    const ref = s3CompatibleRef(m[1]!, m[2] ?? null, endpoints);
    if (ref) roots.add(ref.root);
    if (roots.size >= MAX_REFS) break;
  }
  return [...roots];
}

// ── Amazon S3 ───────────────────────────────────────────────────────────────

// s3.amazonaws.com, s3.us-west-2, s3-us-west-2, s3.dualstack.us-west-2,
// s3-website-us-west-2, s3-accelerate: the website form is where takeovers are.
const S3: Endpoint = {
  provider: "Amazon S3",
  host: /^s3(?:[.-][a-z0-9.-]{1,40})?\.amazonaws\.com$/,
};

function s3Ref(url: URL): BucketRef | null {
  const found = bucketRef(
    url.hostname.toLowerCase(),
    firstSegmentOf(url.pathname),
    [S3],
  );
  if (!found) return null;
  const host = url.hostname.toLowerCase();
  return {
    provider: S3.provider,
    bucket: found.bucket,
    root: found.pathStyle
      ? `https://${host}/${found.bucket}`
      : `https://${host}/`,
  };
}

// ── Google Cloud Storage ────────────────────────────────────────────────────

const GCS: Endpoint = {
  provider: "Google Cloud Storage",
  host: /^storage\.googleapis\.com$/,
};
const GCS_VHOST_IN_TEXT =
  /\\?\/\\?\/([a-z0-9][a-z0-9_.-]{1,61}[a-z0-9])\.storage\.googleapis\.com(?![a-z0-9.-])/gi;

function gcsRef(url: URL): BucketRef | null {
  const found = bucketRef(
    url.hostname.toLowerCase(),
    firstSegmentOf(url.pathname),
    [GCS],
  );
  return found
    ? {
        provider: GCS.provider,
        bucket: found.bucket,
        root: `https://storage.googleapis.com/${found.bucket}`,
      }
    : null;
}

// ── Firebase ────────────────────────────────────────────────────────────────

// A Firebase Realtime Database host: <name>.firebaseio.com or
// <name>.<region>.firebasedatabase.app. wss:// long-poll hosts never match.
const FIREBASE_RTDB_IN_TEXT =
  /https?:\\?\/\\?\/([a-z0-9][a-z0-9-]{1,62}(?:\.[a-z0-9-]{3,30}\.firebasedatabase\.app|\.firebaseio\.com))(?![a-z0-9.-])/gi;
const FIREBASE_STORAGE_URL_IN_TEXT =
  /firebasestorage\.googleapis\.com\\?\/v0\\?\/b\\?\/([a-z0-9][a-z0-9._-]{1,61}[a-z0-9])(?=\\?\/|["'?#\s]|$)/gi;
const FIREBASE_STORAGE_CONFIG =
  /storageBucket["']?\s*[:=]\s*["']([a-z0-9][a-z0-9._-]{1,61}[a-z0-9])["']/gi;

// ── Resources the page loads ────────────────────────────────────────────────

/**
 * The addresses the page loads code or styling from: scripts, stylesheets and
 * frames. An <img> or a link in prose is not here, and neither is a bucket
 * named in text, so a docs page that shows a bucket URL as an example is not a
 * page that loads from it.
 */
function loadedUrls(page: PageContext): URL[] {
  const raw = [
    ...page.scripts.map((s) => s.resolved),
    ...page.stylesheets.map((s) => s.resolved),
    ...page.frames.map((f) => f.resolved),
  ];
  const urls: URL[] = [];
  for (const entry of raw) {
    const url = entry ? parseUrl(entry) : null;
    if (url) urls.push(url);
  }
  return urls;
}

function distinct(roots: Iterable<string>): string[] {
  return [...new Set(roots)].slice(0, MAX_REFS);
}

// ── Reading the answers ─────────────────────────────────────────────────────

/**
 * The bucket an answer came from, as the finding's component: findings in one
 * dedupeGroup merge unless their components differ, and two buckets on one page
 * are two findings.
 */
function bucketComponent(url: string): string {
  const parsed = parseUrl(url);
  return parsed ? `${parsed.hostname}${parsed.pathname}`.toLowerCase() : url;
}

const LISTING_ROOT = /^\s*(?:<\?xml[^>]{0,200}>\s*)?<ListBucketResult[\s>]/;

function listing(response: ProbeResponse): CheckHit | null {
  if (response.status !== 200 || !LISTING_ROOT.test(response.body)) return null;
  const keys = [...response.body.matchAll(/<Key>([^<]{1,200})<\/Key>/g)].map(
    (m) => m[1]!,
  );
  const shown = keys
    .slice(0, MAX_NAMES_SHOWN)
    .map((k) =>
      k.length > MAX_NAME_CHARS ? `${k.slice(0, MAX_NAME_CHARS)}...` : k,
    );
  const seen =
    keys.length === 0
      ? "an empty listing"
      : `${keys.length} object ${keys.length === 1 ? "key" : "keys"} in the first 32 KB, such as ${shown.join(", ")}`;
  return {
    evidence: `GET ${response.url} answered 200 with a bucket listing: ${seen}.`,
    component: bucketComponent(response.url),
  };
}

interface NoSuchBucketAnswer {
  /** The bucket the provider says it could not find, when it says. */
  named: string | null;
}

function noSuchBucket(response: ProbeResponse): NoSuchBucketAnswer | null {
  if (response.status !== 404) return null;
  const { body } = response;
  // The XML error of the API, and the HTML error page of an S3 website endpoint.
  if (
    !/<Code>\s*NoSuchBucket\s*<\/Code>/i.test(body) &&
    !/<li>\s*Code:\s*NoSuchBucket\s*<\/li>/i.test(body)
  )
    return null;
  const named =
    /<BucketName>\s*([^<\s]{1,63})\s*<\/BucketName>/i.exec(body)?.[1] ??
    /<li>\s*BucketName:\s*([^<\s]{1,63})\s*<\/li>/i.exec(body)?.[1] ??
    null;
  return { named: named?.toLowerCase() ?? null };
}

/** An unclaimed bucket: NoSuchBucket for the bucket the request named. */
function unclaimed(
  response: ProbeResponse,
  refOf: (url: URL) => BucketRef | null,
): { ref: BucketRef } | null {
  const answer = noSuchBucket(response);
  const url = parseUrl(response.url);
  const ref = url ? refOf(url) : null;
  if (!answer || !ref) return null;
  // A provider that names the bucket must name the one the page asked for.
  if (answer.named && answer.named !== ref.bucket) return null;
  return { ref };
}

// ── Shared write-ups ────────────────────────────────────────────────────────

const LISTING_EVIDENCE_NOTE =
  "The scanner asked the bucket for its object list and the provider sent it, which is the exposure itself.";

type ListingMeta = Pick<
  PackCheckMeta,
  | "title"
  | "category"
  | "severity"
  | "description"
  | "riskImpact"
  | "explanation"
  | "fixSteps"
  | "codeExamples"
  | "references"
  | "cwe"
  | "owasp"
  | "evidenceClass"
  | "evidenceNote"
  | "dedupeGroup"
  | "tier"
>;

function listingMeta(options: {
  provider: string;
  /** The provider's name in the title, when the full one would not fit a search result. */
  shortName?: string;
  noun: string;
  fixSteps: string[];
  codeExample: ListingMeta["codeExamples"][number];
  references: string[];
}): ListingMeta {
  const { provider, noun } = options;
  return {
    title: `Referenced ${options.shortName ?? provider} ${noun} is publicly listable`,
    category: "information-disclosure",
    severity: "high",
    description: `The page references ${provider.startsWith("S3") ? "an" : "a"} ${provider} ${noun}, and a plain GET on it returned a list of the objects inside.`,
    riskImpact: `Anyone can list every object in the ${noun}, find the ones nobody linked to (backups, exports, uploads, internal documents) and download them. The listing is how a stray file becomes a breach.`,
    explanation: `An object store serves a file to anyone who knows its address, which is fine for a public asset. Listing is a different permission: when it is open, the ${noun} also tells a stranger the address of every other object in it. The scanner sent one GET to the ${noun}'s root, with no credential, and read the object list the provider answered with. It reports the count and a few names and downloads nothing. Severity is high because what an attacker can do with exactly this answer is read the full inventory and fetch any object in it. The ${noun} may belong to a third party the page embeds, so the owner named in the evidence may not be the site's own team.`,
    fixSteps: options.fixSteps,
    codeExamples: [options.codeExample],
    references: options.references,
    cwe: "CWE-548",
    owasp: "A05:2021",
    evidenceClass: "proof",
    evidenceNote: LISTING_EVIDENCE_NOTE,
    dedupeGroup: "public-bucket-listing",
  };
}

const AWS_LIST_DOC =
  "https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html";
const CWE_548 = "https://cwe.mitre.org/data/definitions/548.html";

const S3_COMPATIBLE_POLICY_EXAMPLE = {
  label:
    "Allow reading objects, not listing them (S3-compatible bucket policy)",
  language: "json",
  code: `{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": "*",
    "Action": "s3:GetObject",
    "Resource": "arn:aws:s3:::BUCKET/public/*"
  }]
}`,
};

const UNCLAIMED_NOTE =
  "The provider answered that no bucket has this name while the page loads code from it; only registering the name would prove a takeover.";

function unclaimedMeta(options: {
  provider: string;
  shortName?: string;
  claim: string;
  fixSteps: string[];
  codeExample: ListingMeta["codeExamples"][number];
  references: string[];
}): ListingMeta {
  const { provider } = options;
  return {
    title: `Page loads code from a missing ${options.shortName ?? provider} bucket`,
    category: "supply-chain",
    severity: "high",
    description: `The page loads a script, stylesheet or frame from a bucket on ${provider}, and the provider answered that no bucket has that name.`,
    riskImpact:
      "Whoever registers the bucket name can serve their own JavaScript to every visitor of this page, which is a full compromise of the page: session theft, form hijacking, payment skimming. Nothing on the site itself has to be broken for this to work.",
    explanation: `The page includes a resource from an address on ${provider}, but the bucket behind it was deleted or never created. ${options.claim} The scanner sent one GET to the bucket's root and the provider answered NoSuchBucket for exactly the name in the page's address. Severity is high because the resource is loaded as code or styling, so the person who claims the name controls what runs on the page; an image from a missing bucket would be a lesser problem and is not reported here. The scanner did not register the name: this is observed from the provider's answer, and only claiming the bucket would prove the takeover.`,
    fixSteps: options.fixSteps,
    codeExamples: [options.codeExample],
    references: options.references,
    cwe: "CWE-829",
    owasp: "A08:2021",
    evidenceClass: "observed",
    evidenceNote: UNCLAIMED_NOTE,
    dedupeGroup: "unclaimed-storage-bucket",
    // The same takeover class as takeover-proof's claimable names, rated alike.
    tier: "exploitable",
  };
}

const SRI_EXAMPLE = {
  label: "Pin a third-party script with Subresource Integrity",
  language: "html",
  code: `<script
  src="https://cdn.example.com/widget.js"
  integrity="sha384-REPLACE_WITH_THE_FILE_HASH"
  crossorigin="anonymous"></script>`,
};
const SRI_DOC =
  "https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity";

// ── The pack ────────────────────────────────────────────────────────────────

/**
 * Candidates for a bucket listing, for the providers an S3-compatible API
 * serves: every address in the page's text, not only loaded ones, because a
 * public listing is a finding wherever the page mentions the bucket.
 */
function s3CompatibleListing(
  endpoints: readonly Endpoint[],
  hosts: readonly string[],
): Pick<ReferencedResourceCheck, "hosts" | "method" | "extract" | "verify"> {
  return {
    hosts,
    method: "GET",
    extract: (page) => s3CompatibleInText(page, endpoints),
    verify: listing,
  };
}

const s3CompatibleFix = (provider: string) => [
  `Remove the public list permission from the ${provider} bucket: keep read access on the objects that must be public and take away listing for everyone.`,
  "Move anything that was never meant to be public out of the bucket, and treat what the listing showed as exposed: rotate any credential or link it held.",
  "Serve public assets through the provider's CDN or your own, so the bucket itself can stay private.",
];

export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [
    {
      title: "Referenced Firebase database is readable by anyone",
      category: "information-disclosure",
      severity: "high",
      description:
        "The page references a Firebase Realtime Database, and a GET on its root without a login returned data.",
      riskImpact:
        "Anyone on the internet can read the database, and a database whose read rule is open is very often open to writes as well. User records, orders, messages or tokens stored in it are public the moment they are saved.",
      explanation:
        "A Firebase web config, with its databaseURL, is public by design: it names the database, it does not unlock it. What keeps the data private is the database's security rules. The scanner sent one GET to /.json?shallow=true on the database named in the page. The shallow flag makes the database return only the names of its top-level nodes, never their contents. A database with rules that deny reads answers 401 Permission denied; this one answered with its node names, so the rule on the root allows reads for everyone. Severity is high because what an attacker can do with that answer is read every node, and a rule that open usually allows writes too. A database that answers with null is readable but empty, which is reported as medium.",
      fixSteps: [
        'Change the Realtime Database rules so ".read" and ".write" on the root are false, then open access only on the paths that need it and only to authenticated users.',
        "Read the database yourself with the scanner's request (GET /.json?shallow=true with no auth) after the change and confirm it answers 401.",
        "Treat what was readable as exposed: check the audit trail, rotate any token or link stored in it and tell affected users if personal data was there.",
      ],
      codeExamples: [
        {
          label: "Realtime Database rules: deny by default, allow the owner",
          language: "json",
          code: `{
  "rules": {
    ".read": false,
    ".write": false,
    "users": {
      "$uid": {
        ".read": "auth != null && auth.uid === $uid",
        ".write": "auth != null && auth.uid === $uid"
      }
    }
  }
}`,
        },
      ],
      references: [
        "https://firebase.google.com/docs/database/security",
        "https://firebase.google.com/docs/database/rest/retrieve-data",
        "https://cwe.mitre.org/data/definitions/284.html",
      ],
      cwe: "CWE-284",
      owasp: "A01:2021",
      seoDescription:
        "Finds a Firebase Realtime Database that a page references and that answers a plain GET on its root with data, because its security rules allow reads.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner asked the database for its top-level node names with no login and it answered, which is the exposure itself.",
      id: "cloud-firebase-rtdb-open-read",
      hosts: ["firebaseio.com", "firebasedatabase.app"],
      method: "GET",
      extract(page) {
        const roots = new Set<string>();
        for (const m of page.body.matchAll(FIREBASE_RTDB_IN_TEXT)) {
          roots.add(`https://${m[1]!.toLowerCase()}/.json?shallow=true`);
          if (roots.size >= MAX_REFS) break;
        }
        return [...roots];
      },
      verify(response) {
        if (response.status !== 200) return null;
        const text = response.body.trim();
        // A rule that allows the read but a database with nothing in it.
        if (text === "null")
          return {
            severity: "medium",
            evidence: `GET ${response.url} answered 200 with null: the root is readable by anyone, and nothing is stored there yet.`,
          };
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          return null;
        }
        if (
          typeof parsed !== "object" ||
          parsed === null ||
          Array.isArray(parsed)
        )
          return null;
        const entries = Object.entries(parsed as Record<string, unknown>);
        // A shallow read only ever holds the names, with true for each branch
        // and a scalar for a leaf. Anything nested is not a Firebase answer.
        if (
          entries.length === 0 ||
          entries.some(([, v]) => typeof v === "object" && v !== null)
        )
          return null;
        const names = entries
          .slice(0, 8)
          .map(([k]) => (k.length > 40 ? `${k.slice(0, 40)}...` : k));
        return {
          evidence: `GET ${response.url} answered 200 with ${entries.length} top-level ${entries.length === 1 ? "node" : "nodes"} (${names.join(", ")}) and no login.`,
        };
      },
    },
    {
      title: "Referenced Firebase Storage bucket lists its files",
      category: "information-disclosure",
      severity: "high",
      description:
        "The page references a Firebase Storage bucket, and the list request without a login returned file or folder names.",
      riskImpact:
        "Anyone can list the bucket, learn the path of every upload (user photos, documents, exports) and download the ones whose rules also allow reads. Listing turns guessing paths into reading an index.",
      explanation:
        "A Firebase web config names the storage bucket on purpose, and uploading or downloading a known path is governed by Storage security rules. Listing is its own rule, allow list, separate from allow read. The scanner sent one GET to the bucket's object list with a limit of five entries and no credential. This bucket answered with names, so its rules allow listing for everyone. Severity is high because what an attacker can do with that answer is enumerate every stored file and open the ones readable by the same rule. The evidence counts what was returned and shows no file contents.",
      fixSteps: [
        "In the Storage rules, remove allow list (and a bare allow read, which grants it) for unauthenticated users.",
        "Grant read and list only on the paths that need them, and only to the signed-in owner where the files are personal.",
        "Check what the listing showed: files that were meant to be private should be moved or have their access reviewed.",
      ],
      codeExamples: [
        {
          label: "Storage rules: public downloads of one folder, no listing",
          language: "text",
          code: `rules_version = '2';
service firebase.storage {
  match /b/{bucket}/o {
    match /public/{file} {
      allow get: if true;
      allow list: if false;
    }
    match /users/{uid}/{file=**} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}`,
        },
      ],
      references: [
        "https://firebase.google.com/docs/storage/security",
        "https://firebase.google.com/docs/storage/security/rules-conditions",
        "https://cwe.mitre.org/data/definitions/284.html",
      ],
      cwe: "CWE-284",
      owasp: "A01:2021",
      seoDescription:
        "Finds a Firebase Storage bucket that a page references and whose rules let anyone list its files without signing in.",
      evidenceClass: "proof",
      evidenceNote: LISTING_EVIDENCE_NOTE,
      id: "cloud-firebase-storage-listing",
      hosts: ["firebasestorage.googleapis.com"],
      method: "GET",
      extract(page) {
        const buckets = new Set<string>();
        for (const re of [
          FIREBASE_STORAGE_URL_IN_TEXT,
          FIREBASE_STORAGE_CONFIG,
        ]) {
          for (const m of page.body.matchAll(re)) {
            const bucket = m[1]!.toLowerCase();
            if (BUCKET_NAME.test(bucket)) buckets.add(bucket);
            if (buckets.size >= MAX_REFS) break;
          }
        }
        return [...buckets]
          .slice(0, MAX_REFS)
          .map(
            (b) =>
              `https://firebasestorage.googleapis.com/v0/b/${b}/o?maxResults=5&delimiter=%2F`,
          );
      },
      verify(response) {
        if (response.status !== 200) return null;
        let parsed: unknown;
        try {
          parsed = JSON.parse(response.body);
        } catch {
          return null;
        }
        if (typeof parsed !== "object" || parsed === null) return null;
        const { items, prefixes } = parsed as {
          items?: unknown;
          prefixes?: unknown;
        };
        const files = Array.isArray(items) ? items.length : 0;
        const folders = Array.isArray(prefixes) ? prefixes.length : 0;
        if (files + folders === 0) return null;
        return {
          evidence: `GET ${response.url} answered 200 with ${files} ${files === 1 ? "file" : "files"} and ${folders} ${folders === 1 ? "folder" : "folders"} at the top level, with no login.`,
        };
      },
    },
    {
      ...listingMeta({
        provider: "Google Cloud Storage",
        shortName: "Google Cloud",
        noun: "bucket",
        fixSteps: [
          "Remove the allUsers and allAuthenticatedUsers bindings that grant storage.objects.list (a role such as Storage Legacy Bucket Reader or Storage Object Viewer on the bucket carries it).",
          "Turn on uniform bucket-level access and public access prevention, then grant public read on single objects only where needed.",
          "Serve public assets through Cloud CDN or a load balancer so the bucket itself stays private, and review what the listing showed.",
        ],
        codeExample: {
          label: "Take listing away from everyone",
          language: "bash",
          code: `gcloud storage buckets remove-iam-policy-binding gs://BUCKET \\
  --member=allUsers --role=roles/storage.legacyBucketReader
gcloud storage buckets update gs://BUCKET --public-access-prevention`,
        },
        references: [
          "https://cloud.google.com/storage/docs/access-control/making-data-public",
          "https://cloud.google.com/storage/docs/public-access-prevention",
          CWE_548,
        ],
      }),
      seoDescription:
        "Finds a Google Cloud Storage bucket that a page references by its bucket.storage.googleapis.com address and that lists its objects to anyone.",
      id: "cloud-gcs-vhost-bucket-listing",
      hosts: ["storage.googleapis.com"],
      method: "GET",
      extract(page) {
        // The older GCS check reads storage.googleapis.com/<bucket> only; this
        // is the bucket.storage.googleapis.com form it cannot see.
        const roots = new Set<string>();
        for (const m of page.body.matchAll(GCS_VHOST_IN_TEXT)) {
          roots.add(`https://storage.googleapis.com/${m[1]!.toLowerCase()}`);
          if (roots.size >= MAX_REFS) break;
        }
        return [...roots];
      },
      verify: listing,
    },
    {
      ...listingMeta({
        provider: "DigitalOcean",
        noun: "Space",
        fixSteps: s3CompatibleFix("Spaces"),
        codeExample: {
          label: "Set the Space to Restricted File Listing (s3cmd)",
          language: "bash",
          code: `s3cmd setacl s3://BUCKET --acl-private
s3cmd setacl s3://BUCKET/public/ --acl-public --recursive`,
        },
        references: [
          "https://docs.digitalocean.com/products/spaces/how-to/manage-access/",
          AWS_LIST_DOC,
          CWE_548,
        ],
      }),
      seoDescription:
        "Finds a DigitalOcean Space that a page references and that lists every file in it to anyone who asks, with no login.",
      id: "cloud-digitalocean-spaces-listing",
      ...s3CompatibleListing([SPACES], ["digitaloceanspaces.com"]),
    },
    {
      ...listingMeta({
        provider: "Wasabi",
        noun: "bucket",
        fixSteps: s3CompatibleFix("Wasabi"),
        codeExample: S3_COMPATIBLE_POLICY_EXAMPLE,
        references: ["https://docs.wasabi.com/", AWS_LIST_DOC, CWE_548],
      }),
      seoDescription:
        "Finds a Wasabi bucket that a page references and that lists every object in it to anyone who asks, with no login.",
      id: "cloud-wasabi-bucket-listing",
      ...s3CompatibleListing([WASABI], ["wasabisys.com"]),
    },
    {
      ...listingMeta({
        provider: "S3-compatible",
        noun: "bucket",
        fixSteps: s3CompatibleFix("object storage"),
        codeExample: S3_COMPATIBLE_POLICY_EXAMPLE,
        references: [
          "https://www.backblaze.com/docs/cloud-storage-s3-compatible-api",
          AWS_LIST_DOC,
          CWE_548,
        ],
      }),
      seoDescription:
        "Finds a Backblaze B2, Linode, Vultr or Scaleway bucket that a page references and that lists its objects to anyone, with no login.",
      id: "cloud-s3-compatible-bucket-listing",
      ...s3CompatibleListing(OTHER_S3_COMPATIBLE, [
        "backblazeb2.com",
        "linodeobjects.com",
        "vultrobjects.com",
        "scw.cloud",
      ]),
    },
    {
      ...unclaimedMeta({
        provider: "Amazon S3",
        claim:
          "S3 bucket names are global and free to register, so anyone with an AWS account can create a bucket with that name and fill it.",
        fixSteps: [
          "Remove the reference, or point it at a bucket your team owns today, and redeploy.",
          "If the bucket is yours and was deleted by mistake, recreate it now, in the same region, and keep it private behind CloudFront.",
          "Add Subresource Integrity to third-party scripts and stylesheets so a changed file is refused by the browser, and audit the rest of the site for other buckets it loads from.",
        ],
        codeExample: SRI_EXAMPLE,
        references: [
          "https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucketnamingrules.html",
          SRI_DOC,
          "https://cwe.mitre.org/data/definitions/829.html",
        ],
      }),
      seoDescription:
        "Finds a page that loads a script or stylesheet from an Amazon S3 bucket that no longer exists, which anyone could register to run code on the page.",
      id: "cloud-s3-bucket-unclaimed",
      hosts: ["amazonaws.com"],
      method: "GET",
      extract(page) {
        // Only loaded code or styling: a bucket named in prose is not a risk to the page.
        return distinct(
          loadedUrls(page).flatMap((url) => {
            const ref = s3Ref(url);
            return ref ? [ref.root] : [];
          }),
        );
      },
      verify(response) {
        const found = unclaimed(response, s3Ref);
        return found
          ? {
              evidence: `GET ${response.url} answered 404 NoSuchBucket: no ${found.ref.provider} bucket named ${found.ref.bucket} exists, and this page loads code or styling from it.`,
              component: bucketComponent(response.url),
            }
          : null;
      },
    },
    {
      ...unclaimedMeta({
        provider: "Google Cloud Storage",
        shortName: "Google Cloud",
        claim:
          "A Google Cloud Storage bucket name without dots is global and free to register, so anyone with a Google Cloud project can create it. Names with dots are tied to a verified domain, and the scanner leaves those out.",
        fixSteps: [
          "Remove the reference, or point it at a bucket your team owns today, and redeploy.",
          "If the bucket is yours and was deleted by mistake, recreate it now with the same name and keep it behind Cloud CDN with public access prevention on.",
          "Add Subresource Integrity to third-party scripts and stylesheets so a changed file is refused by the browser.",
        ],
        codeExample: SRI_EXAMPLE,
        references: [
          "https://cloud.google.com/storage/docs/buckets#naming",
          SRI_DOC,
          "https://cwe.mitre.org/data/definitions/829.html",
        ],
      }),
      seoDescription:
        "Finds a page that loads a script or stylesheet from a Google Cloud Storage bucket that no longer exists, so anyone could register it.",
      id: "cloud-gcs-bucket-unclaimed",
      hosts: ["storage.googleapis.com"],
      method: "GET",
      extract(page) {
        return distinct(
          loadedUrls(page).flatMap((url) => {
            const ref = gcsRef(url);
            // A name with a dot is a domain-verified bucket: only the domain's owner can create it.
            return ref && !ref.bucket.includes(".") ? [ref.root] : [];
          }),
        );
      },
      verify(response) {
        const found = unclaimed(response, gcsRef);
        return found && !found.ref.bucket.includes(".")
          ? {
              evidence: `GET ${response.url} answered 404 NoSuchBucket: no ${found.ref.provider} bucket named ${found.ref.bucket} exists, and this page loads code or styling from it.`,
              component: bucketComponent(response.url),
            }
          : null;
      },
    },
    {
      ...unclaimedMeta({
        provider: "S3-compatible storage",
        shortName: "S3-compatible",
        claim:
          "Bucket names on DigitalOcean Spaces, Wasabi, Backblaze B2, Linode, Vultr and Scaleway are free to register within a region or account namespace, so anyone with an account can create the missing one.",
        fixSteps: [
          "Remove the reference, or point it at a bucket your team owns today, and redeploy.",
          "If the bucket is yours and was deleted by mistake, recreate it now in the same region and keep it private behind a CDN.",
          "Add Subresource Integrity to third-party scripts and stylesheets so a changed file is refused by the browser.",
        ],
        codeExample: SRI_EXAMPLE,
        references: [
          "https://docs.digitalocean.com/products/spaces/how-to/create/",
          SRI_DOC,
          "https://cwe.mitre.org/data/definitions/829.html",
        ],
      }),
      seoDescription:
        "Finds a page that loads a script or stylesheet from a DigitalOcean, Wasabi, Backblaze, Linode, Vultr or Scaleway bucket that no longer exists.",
      id: "cloud-s3-compatible-bucket-unclaimed",
      hosts: S3_COMPATIBLE_HOSTS,
      method: "GET",
      extract(page) {
        return distinct(
          loadedUrls(page).flatMap((url) => {
            const ref = s3CompatibleRef(
              url.hostname,
              firstSegmentOf(url.pathname),
              ALL_S3_COMPATIBLE,
            );
            return ref ? [ref.root] : [];
          }),
        );
      },
      verify(response) {
        const found = unclaimed(response, (url) =>
          s3CompatibleRef(
            url.hostname,
            firstSegmentOf(url.pathname),
            ALL_S3_COMPATIBLE,
          ),
        );
        return found
          ? {
              evidence: `GET ${response.url} answered 404 NoSuchBucket: no ${found.ref.provider} bucket named ${found.ref.bucket} exists, and this page loads code or styling from it.`,
              component: bucketComponent(response.url),
            }
          : null;
      },
    },
  ],
};
