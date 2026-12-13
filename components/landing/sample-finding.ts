/**
 * The one example finding the home page shows twice: as the hero's result
 * card and, in full, as "This is a finding, in full". It lives here so the two
 * cannot disagree about the check id, the evidence or the fix.
 *
 * The words around it (title, one-line summary, category label) live in the
 * landing namespace, so they are translated; the ids, header name, evidence
 * and fix below are what the product prints and stay as they are.
 *
 * A generic host on purpose, so nothing reads as a live claim about a real
 * site. The counts match the API example's response sample.
 */
export const SAMPLE_FINDING = {
  host: "example.com",
  grade: "C",
  headerName: "Strict-Transport-Security",
  checkId: "hsts-missing",
  category: "headers",
  severity: "medium",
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
