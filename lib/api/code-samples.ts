/**
 * Copy-pasteable request snippets for the API playground, generated from the
 * exact (method, url, headers, body) a live "Send" would use, in the most
 * common languages. Pure and dependency-free so it unit-tests without a
 * network or a DOM.
 *
 * The body is always embedded as a single-line JSON string (compacted from
 * whatever the user typed) and sent as the raw request body with a
 * Content-Type of application/json, exactly what the browser fetch does, so
 * the snippets never have to translate JSON into each language's object syntax.
 * Every value that lands inside a string literal goes through that language's
 * own escaper, because a body is arbitrary JSON: it routinely holds quotes,
 * backslashes and newlines, and a snippet that does not survive them is a
 * snippet that fails the first time someone pastes it.
 */

export interface CodeLanguage {
  id: string;
  label: string;
  /** Highlighter hint for the code block. */
  highlight: string;
}

export const CODE_LANGUAGES: CodeLanguage[] = [
  { id: "curl", label: "cURL", highlight: "bash" },
  { id: "javascript", label: "JavaScript", highlight: "javascript" },
  { id: "python", label: "Python", highlight: "python" },
  { id: "go", label: "Go", highlight: "go" },
  { id: "php", label: "PHP", highlight: "php" },
  { id: "java", label: "Java", highlight: "java" },
  { id: "ruby", label: "Ruby", highlight: "ruby" },
  { id: "csharp", label: "C#", highlight: "csharp" },
];

/** Who may call an operation: a key, a signed-in session only, or anyone. */
export type OperationAuth = "key" | "session" | "public";

export interface RequestShape {
  method: string;
  /** Fully built request URL, query string included. */
  url: string;
  /** Raw JSON body the user would send, or undefined/empty for none. */
  body?: string;
  /** The pasted key, or undefined to render a placeholder instead. */
  apiKey?: string;
  /** Defaults to "key", which is what every sample was before there was a choice. */
  auth?: OperationAuth;
}

const KEY_PLACEHOLDER = "YOUR_API_KEY";
const COOKIE_PLACEHOLDER = "YOUR_SESSION_COOKIE";
const SESSION_NOTE =
  "Session only: sign in to the web app and paste your session cookie (name=value) below. An API key is not accepted here.";

type Header = [name: string, value: string];

function keyValue(apiKey?: string): string {
  const trimmed = apiKey?.trim();
  return trimmed ? trimmed : KEY_PLACEHOLDER;
}

/** Compact the body to one line; fall back to the trimmed raw text if it is
 *  not valid JSON (the user is mid-edit), so a snippet is always producible. */
function compactBody(body: string | undefined): string | null {
  if (!body || !body.trim()) return null;
  try {
    return JSON.stringify(JSON.parse(body));
  } catch {
    return body.trim().replace(/\s+/g, " ");
  }
}

/** A double-quoted literal. A JSON string is also a valid literal in JavaScript,
 *  Python, Go, Java and C#, which is why one function serves all five. */
const dq = (s: string): string => JSON.stringify(s);

/** A single-quoted literal in a language where only backslash and the quote are
 *  special inside it: shell, PHP and Ruby. */
const sqEscapeBackslash = (s: string): string =>
  `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

/** Shell single quotes cannot hold a quote or take an escape, so close, emit an
 *  escaped quote, and reopen. */
const shq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function headersFor(r: RequestShape, body: string | null): Header[] {
  const auth = r.auth ?? "key";
  const headers: Header[] = [];
  if (auth === "key") {
    headers.push(["Authorization", `Bearer ${keyValue(r.apiKey)}`]);
  } else if (auth === "session") {
    headers.push(["Cookie", COOKIE_PLACEHOLDER]);
    // A cookie-authenticated write is refused without a matching Origin, and a
    // browser sends one by itself where a script does not.
    const origin = originOf(r.url);
    if (origin && r.method.toUpperCase() !== "GET") {
      headers.push(["Origin", origin]);
    }
  }
  if (body) headers.push(["Content-Type", "application/json"]);
  return headers;
}

function curl(r: RequestShape, body: string | null): string {
  const parts = [
    `curl -X ${r.method.toUpperCase()} ${shq(r.url)}`,
    ...headersFor(r, body).map(([n, v]) => `-H ${shq(`${n}: ${v}`)}`),
  ];
  if (body) parts.push(`-d ${shq(body)}`);
  return parts.join(" \\\n  ");
}

function javascript(r: RequestShape, body: string | null): string {
  const headers = headersFor(r, body).map(([n, v]) => {
    const key = /^[A-Za-z_$][\w$]*$/.test(n) ? n : dq(n);
    return `    ${key}: ${dq(v)},`;
  });
  const opts = [
    `  method: ${dq(r.method.toUpperCase())},`,
    `  headers: {`,
    ...headers,
    `  },`,
  ];
  if (body) opts.push(`  body: JSON.stringify(${body}),`);
  return [
    `const res = await fetch(${dq(r.url)}, {`,
    ...opts,
    `});`,
    `const data = await res.json();`,
    `console.log(data);`,
  ].join("\n");
}

function python(r: RequestShape, body: string | null): string {
  const headers = headersFor(r, body)
    .map(([n, v]) => `${dq(n)}: ${dq(v)}`)
    .join(", ");
  const args = [`    ${dq(r.url)},`, `    headers={${headers}},`];
  if (body) args.push(`    data=${dq(body)},`);
  return [
    `import requests`,
    ``,
    `resp = requests.${r.method.toLowerCase()}(`,
    ...args,
    `)`,
    `print(resp.status_code, resp.json())`,
  ].join("\n");
}

function go(r: RequestShape, body: string | null): string {
  const imports = [`\t"fmt"`, `\t"io"`, `\t"net/http"`];
  if (body) imports.push(`\t"strings"`);
  const lines = [
    `package main`,
    ``,
    `import (`,
    ...imports,
    `)`,
    ``,
    `func main() {`,
  ];
  if (body) lines.push(`\tbody := strings.NewReader(${dq(body)})`);
  lines.push(
    `\treq, _ := http.NewRequest(${dq(r.method.toUpperCase())}, ${dq(r.url)}, ${body ? "body" : "nil"})`,
    ...headersFor(r, body).map(
      ([n, v]) => `\treq.Header.Set(${dq(n)}, ${dq(v)})`,
    ),
    `\tresp, err := http.DefaultClient.Do(req)`,
    `\tif err != nil {`,
    `\t\tpanic(err)`,
    `\t}`,
    `\tdefer resp.Body.Close()`,
    `\tout, _ := io.ReadAll(resp.Body)`,
    `\tfmt.Println(string(out))`,
    `}`,
  );
  return lines.join("\n");
}

function php(r: RequestShape, body: string | null): string {
  const lines = [
    `<?php`,
    `$ch = curl_init(${sqEscapeBackslash(r.url)});`,
    `curl_setopt($ch, CURLOPT_CUSTOMREQUEST, ${sqEscapeBackslash(r.method.toUpperCase())});`,
    `curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);`,
    `curl_setopt($ch, CURLOPT_HTTPHEADER, [`,
    ...headersFor(r, body).map(
      ([n, v]) => `    ${sqEscapeBackslash(`${n}: ${v}`)},`,
    ),
    `]);`,
  ];
  if (body) {
    lines.push(
      `curl_setopt($ch, CURLOPT_POSTFIELDS, ${sqEscapeBackslash(body)});`,
    );
  }
  lines.push(
    `$response = curl_exec($ch);`,
    `curl_close($ch);`,
    `echo $response;`,
  );
  return lines.join("\n");
}

function java(r: RequestShape, body: string | null): string {
  const publisher = body
    ? `HttpRequest.BodyPublishers.ofString(${dq(body)})`
    : `HttpRequest.BodyPublishers.noBody()`;
  return [
    `import java.net.URI;`,
    `import java.net.http.*;`,
    ``,
    `HttpClient client = HttpClient.newHttpClient();`,
    `HttpRequest request = HttpRequest.newBuilder()`,
    `    .uri(URI.create(${dq(r.url)}))`,
    ...headersFor(r, body).map(([n, v]) => `    .header(${dq(n)}, ${dq(v)})`),
    `    .method(${dq(r.method.toUpperCase())}, ${publisher})`,
    `    .build();`,
    `HttpResponse<String> response =`,
    `    client.send(request, HttpResponse.BodyHandlers.ofString());`,
    `System.out.println(response.body());`,
  ].join("\n");
}

function ruby(r: RequestShape, body: string | null): string {
  const methodCap =
    r.method.charAt(0).toUpperCase() + r.method.slice(1).toLowerCase();
  const lines = [
    `require "net/http"`,
    `require "uri"`,
    ``,
    `uri = URI(${sqEscapeBackslash(r.url)})`,
    `http = Net::HTTP.new(uri.host, uri.port)`,
    `http.use_ssl = uri.scheme == "https"`,
    `request = Net::HTTP::${methodCap}.new(uri)`,
    ...headersFor(r, body).map(
      ([n, v]) => `request[${sqEscapeBackslash(n)}] = ${sqEscapeBackslash(v)}`,
    ),
  ];
  if (body) lines.push(`request.body = ${sqEscapeBackslash(body)}`);
  lines.push(`response = http.request(request)`, `puts response.body`);
  return lines.join("\n");
}

function csharp(r: RequestShape, body: string | null): string {
  const lines = [`using System;`, `using System.Net.Http;`];
  if (body) lines.push(`using System.Text;`);
  lines.push(
    ``,
    `var client = new HttpClient();`,
    `var request = new HttpRequestMessage(`,
    `    new HttpMethod(${dq(r.method.toUpperCase())}), ${dq(r.url)});`,
  );
  // Content-Type belongs to the content object in .NET, not the request headers.
  for (const [n, v] of headersFor(r, body)) {
    if (n !== "Content-Type") {
      lines.push(`request.Headers.Add(${dq(n)}, ${dq(v)});`);
    }
  }
  if (body) {
    lines.push(
      `request.Content = new StringContent(`,
      `    ${dq(body)}, Encoding.UTF8, "application/json");`,
    );
  }
  lines.push(
    `var response = await client.SendAsync(request);`,
    `Console.WriteLine(await response.Content.ReadAsStringAsync());`,
  );
  return lines.join("\n");
}

const GENERATORS: Record<
  string,
  (r: RequestShape, body: string | null) => string
> = {
  curl,
  javascript,
  python,
  go,
  php,
  java,
  ruby,
  csharp,
};

const HASH_COMMENT = new Set(["curl", "python", "ruby"]);

/** The one-line note a session-only sample opens with, in the language's own
 *  comment syntax. PHP's goes after the opening tag, which must stay first. */
function withSessionNote(langId: string, code: string): string {
  const note = `${HASH_COMMENT.has(langId) ? "#" : "//"} ${SESSION_NOTE}`;
  if (!code.startsWith("<?php\n")) return `${note}\n${code}`;
  return `<?php\n${note}\n${code.slice("<?php\n".length)}`;
}

/** Build the snippet for one language. Unknown language ids fall back to cURL. */
export function buildCodeSample(langId: string, req: RequestShape): string {
  const body =
    req.method.toUpperCase() === "GET" ? null : compactBody(req.body);
  const id = GENERATORS[langId] ? langId : "curl";
  const code = GENERATORS[id](req, body);
  return req.auth === "session" ? withSessionNote(id, code) : code;
}
