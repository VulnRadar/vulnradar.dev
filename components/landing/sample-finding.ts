/**
 * The one example finding the home page shows twice: as the hero's result
 * card and, in full, as "This is a finding, in full". It lives here so the two
 * cannot disagree about the check id, the evidence or the fix.
 *
 * A generic host on purpose, so nothing reads as a live claim about a real
 * site. The counts match the API example's response sample.
 */
export const SAMPLE_FINDING = {
  host: "example.com",
  grade: "C",
  title: "Missing HTTP Strict Transport Security",
  headerName: "Strict-Transport-Security",
  checkId: "hsts-missing",
  category: "headers",
  categoryLabel: "Headers",
  severity: "medium",
  shortDescription: "No Strict-Transport-Security header on the response.",
  counts: [
    { severity: "medium", count: 4 },
    { severity: "low", count: 2 },
    { severity: "info", count: 4 },
  ],
  evidence: `> GET / HTTP/1.1
> Host: example.com

< HTTP/1.1 200 OK
< Content-Type: text/html
< X-Frame-Options: SAMEORIGIN
< (no Strict-Transport-Security header)`,
  fix: `# Nginx
add_header Strict-Transport-Security \\
  "max-age=63072000; includeSubDomains; preload" always;

# Express
res.setHeader('Strict-Transport-Security',
  'max-age=63072000; includeSubDomains');`,
} as const;
