/**
 * Today's fixed table of exposed-file paths (/.git/config, /.env and the
 * rest), and how one answer is judged.
 *
 * It lives apart from async-checks.ts so the table can run with any fetch:
 * the scan hands it the pinned origin, and the false-positive corpus hands it
 * stored answers, with no network and no database behind it.
 */

import {
  ASYNC_CHECKS as A,
  asyncCheckVariant,
  type AsyncCheckDef,
} from "@/lib/scanner/async-check-catalog";
import { makeVuln } from "@/lib/scanner/async-finding";
import { CheckQueue, inputCharsOf, wasCutOff } from "@/lib/scanner/check-guard";
import { matchesBaseline, type Soft404Baseline } from "@/lib/scanner/soft-404";
import type { ProbeResponse } from "@/lib/scanner/packs/types";
import type { Severity, Vulnerability } from "@/lib/scanner/types";
import { pluralize } from "@/lib/ui/plural";

/**
 * The scanned origin, pinned once, and what it answers for a path that does
 * not exist (lib/scanner/soft-404.ts). The exposed-file table and the packs'
 * path probes share both, so a scan reads the baseline once.
 */
export interface ProbeSite {
  fetch: (url: string) => Promise<ProbeResponse>;
  baseline: Soft404Baseline<ProbeResponse> | null;
}

/** Bytes of a probe answer the exposed-file table and the baseline read. */
export const EXPOSED_FILE_BODY_BYTES = 8192;

interface FileProbe {
  path: string;
  verify: (status: number, body: string, ct: string) => string | null;
  /** Per-hit severity for a probe whose exposure depends on what the file holds. */
  severityFor?: (body: string) => Severity;
  def: AsyncCheckDef;
  description: string;
  riskImpact: string;
  fixSteps: string[];
}

function exposedFileProbes(): FileProbe[] {
  const envPattern =
    /(?:DATABASE_URL|SECRET|API_KEY|PASSWORD|TOKEN|PRIVATE_KEY|ACCESS_KEY|AUTH_)\s*=/i;

  /**
   * An .env file is not HTML.
   *
   * Every other probe in this table verifies a content signature that only
   * the real file has, which is what keeps them quiet against a single-page
   * app that answers 200 with its shell for any unknown path. The two .env
   * probes verified a word list that ordinary markup satisfies: a login page
   * whose form has name="password" and an input with API_KEY in a data
   * attribute is enough. On a catch-all SPA, which is most of them, that was
   * a critical finding reported against every path that does not exist.
   */
  const looksLikeEnvFile = (body: string, contentType: string): boolean =>
    !/text\/html/i.test(contentType) &&
    !/^\s*<(?:!doctype|html|\?xml)/i.test(body) &&
    envPattern.test(body);

  /**
   * A web.config is an XML document whose root element is <configuration>.
   *
   * The probe used to accept any 200 whose body merely contained
   * "<configuration>", "<system.web>" or "<connectionStrings>" somewhere,
   * which an HTML page documenting IIS satisfies, as does a catch-all that
   * echoes the request. Requiring the root element, after an optional BOM, XML
   * declaration and comments, and refusing an HTML content type, is what a
   * real file passes and a page about one does not.
   */
  const looksLikeWebConfig = (body: string, contentType: string): boolean => {
    if (/text\/html/i.test(contentType)) return false;
    // Walked by index rather than with one regex: a repeated lazy comment
    // group backtracks exponentially on a body of many "<!--" and "-->" pairs,
    // and the body is whatever the target chose to send.
    const skipSpace = (from: number): number => {
      let i = from;
      while (i < body.length && /[\s\uFEFF]/.test(body[i])) i++;
      return i;
    };
    let at = skipSpace(0);
    if (body.startsWith("<?xml", at)) {
      const close = body.indexOf("?>", at);
      if (close === -1) return false;
      at = skipSpace(close + 2);
    }
    while (body.startsWith("<!--", at)) {
      const close = body.indexOf("-->", at + 4);
      if (close === -1) return false;
      at = skipSpace(close + 3);
    }
    return /^<configuration[\s>]/i.test(body.slice(at, at + 15));
  };

  // A credential, a key, or at least one setting inside <appSettings>. The
  // bare element name is not enough: most files carry an empty one.
  const webConfigHoldsSecrets = (body: string): boolean =>
    /connectionString|password|machineKey|<appSettings\b[^>]*>\s*<add\b/i.test(
      body,
    );

  return [
    {
      // The magic bytes, not the status code. A catch-all server answers 200
      // with its SPA shell for every path, which is what makes most .DS_Store
      // scanners useless: they report the shell as a finding on every site.
      path: "/.DS_Store",
      verify: (status, body) =>
        // The .DS_Store magic number: three zero bytes, 0x01, then Bud1.
        status === 200 && body.startsWith("\x00\x00\x00\x01Bud1")
          ? "Bud1 magic header present"
          : null,
      def: A.dsStoreExposed,
      description:
        "A .DS_Store file is publicly accessible. macOS writes one into every directory it displays, and it records the name of every file that was in that directory, including the ones that are not linked from anywhere.",
      riskImpact:
        "It is a directory listing for a server that has directory listing switched off. Backups, old versions, admin pages, staging copies and anything else somebody left in the deployed folder are named in it, which turns guessing at paths into reading them off a list.",
      fixSteps: [
        "Delete the file, and add .DS_Store to .gitignore so the next one is not committed.",
        "Block it at the web server: `location ~ /\\.DS_Store { deny all; return 404; }`.",
        "Look at what it named. A file it lists is a file that was deployed, whether or not anything links to it.",
      ],
    },
    {
      path: "/server-status",
      verify: (status, body) =>
        status === 200 &&
        /<title>Apache Status<\/title>|Apache Server Status for/i.test(body)
          ? body.slice(0, 300)
          : null,
      def: A.apacheServerStatusExposed,
      description:
        "Apache's mod_status page is publicly reachable, which publishes the requests the server is handling right now.",
      riskImpact:
        "The page lists in-flight request lines with their query strings, so any session token, reset token or API key that travels in a URL appears on it as those requests happen. It also gives up client IP addresses, every virtual host name the server answers for, and the server's uptime and load, which together map the deployment for anyone who reloads the page a few times.",
      fixSteps: [
        "Restrict the handler to localhost: `<Location /server-status> Require local </Location>`.",
        "Or remove mod_status entirely if nothing is scraping it.",
        "Check /server-info as well, which discloses the loaded module and configuration layout.",
      ],
    },
    {
      // "mcpServers" is the key the config format is defined around, so it
      // separates a real config from a .well-known service manifest that
      // happens to share the filename.
      path: "/.mcp.json",
      verify: (status, body) =>
        status === 200 && /"mcpServers"\s*:\s*\{/.test(body)
          ? body
              .slice(0, 400)
              .replace(
                /("(?:[A-Z_]*(?:TOKEN|KEY|SECRET|PASSWORD)[A-Z_]*)"\s*:\s*")[^"]*/gi,
                "$1[MASKED]",
              )
          : null,
      def: A.mcpConfigExposed,
      description:
        "An MCP server configuration file is publicly accessible. These declare the tools an AI agent may call, and they routinely carry the provider tokens for those tools inline in an env block.",
      riskImpact:
        "The tokens in one of these are usually not scoped to anything: a GitHub personal access token, a database URL, a cloud key, whatever the agent needed. They are also the class of secret nobody rotates, because the file was created by an editor rather than by a deployment. Beyond the credentials, the file names every internal service the team wired up, which is a map of the estate.",
      fixSteps: [
        "Remove the file from the deployed output, and add .mcp.json and .cursor/ to .gitignore.",
        "Treat every token in it as compromised and rotate it.",
        "Move tool credentials out of the config and into the environment, so the file can be committed without carrying secrets.",
      ],
    },
    {
      path: "/.git/config",
      verify: (status, body) => {
        if (status !== 200 || !/\[core\]/i.test(body)) return null;
        return body.slice(0, 400);
      },
      def: A.gitRepositoryConfigExposed,
      description:
        "The .git/config file is publicly accessible, exposing Git repository metadata, remote URLs (which may contain credentials), and branch names.",
      riskImpact:
        "Source code extraction possible by enumerating /.git/objects/. Credentials in remote URLs may be leaked.",
      fixSteps: [
        "Block access to /.git/ in your web server configuration.",
        "Nginx: `location ~ /\\.git { deny all; return 404; }`",
        "Apache: `RedirectMatch 404 /\\.git`",
        "Never deploy .git directories to production web roots.",
      ],
    },
    {
      path: "/.git/HEAD",
      verify: (status, body) => {
        if (status !== 200 || !/^ref:\s*refs\/heads\//m.test(body)) return null;
        return body.slice(0, 100).trim();
      },
      def: A.gitHeadFileExposed,
      description:
        "The .git/HEAD file is publicly accessible, confirming a Git repository is exposed in the web root.",
      riskImpact:
        "Source code extraction possible by enumerating /.git/objects/. Credentials in remote URLs may be leaked.",
      fixSteps: [
        "Block access to /.git/ in your web server configuration.",
        "Nginx: `location ~ /\\.git { deny all; return 404; }`",
        "Remove .git directories from the web root during deployment.",
      ],
    },
    {
      path: "/.env",
      verify: (status, body, ct) => {
        if (status !== 200 || !looksLikeEnvFile(body, ct)) return null;
        return body
          .slice(0, 500)
          .replace(/=([^\n]+)/g, "=[MASKED]")
          .slice(0, 300);
      },
      def: A.environmentFileExposed,
      description:
        "The .env file is publicly accessible. This file typically contains database credentials, API keys, and other application secrets.",
      riskImpact:
        "Full credential compromise: database passwords, API keys, and application secrets are exposed to any attacker.",
      fixSteps: [
        "Never store .env files in the web root.",
        "Configure your web server to deny access to dotfiles: `location ~ /\\. { deny all; }`",
        "Rotate all credentials found in the file immediately.",
        "Use environment variables injected at runtime instead of .env files in production.",
      ],
    },
    {
      path: "/.env.local",
      verify: (status, body, ct) => {
        if (status !== 200 || !looksLikeEnvFile(body, ct)) return null;
        return body
          .slice(0, 500)
          .replace(/=([^\n]+)/g, "=[MASKED]")
          .slice(0, 300);
      },
      def: A.environmentFileExposedEnvLocal,
      description:
        "The .env.local file is publicly accessible and contains application secrets.",
      riskImpact:
        "Full credential compromise: database passwords, API keys, and application secrets exposed.",
      fixSteps: [
        "Never store .env files in the web root.",
        "Configure your web server to deny access to dotfiles.",
        "Rotate all credentials found in the file immediately.",
      ],
    },
    {
      path: "/.htpasswd",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (!/\$apr1\$|\{SHA\}|\$2y\$/.test(body)) return null;
        return "htpasswd entry detected. File contains password hashes. Values: [MASKED]";
      },
      def: A.htpasswdFileExposed,
      description:
        "The .htpasswd file is publicly accessible. This file contains hashed credentials used for HTTP Basic Authentication.",
      riskImpact:
        "Password hashes exposed. Offline cracking with hashcat or john is trivial for weak passwords.",
      fixSteps: [
        "Move .htpasswd outside the web root.",
        "Apache: `<Files .htpasswd> Require all denied </Files>`",
        "Rotate all credentials immediately.",
      ],
    },
    {
      path: "/phpinfo.php",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (!/<title>phpinfo\(\)/i.test(body) || !body.includes("PHP Version"))
          return null;
        const m = body.match(/PHP Version\s+([\d.]+)/);
        return m
          ? `PHP Version ${m[1]} disclosed via phpinfo()`
          : "phpinfo() output exposed";
      },
      def: A.phpinfoPageExposed,
      description:
        "A phpinfo() page is publicly accessible, revealing PHP configuration, enabled extensions, environment variables, and server paths.",
      riskImpact:
        "Server configuration, PHP settings, enabled extensions, and path disclosure visible to attackers. Environment variables including secrets may be shown.",
      fixSteps: [
        "Remove phpinfo.php, info.php, and test.php from production servers.",
        "Restrict access to these files with IP allowlisting if needed for debugging.",
        "Set `expose_php = Off` in php.ini.",
      ],
    },
    {
      path: "/info.php",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (!/<title>phpinfo\(\)/i.test(body) || !body.includes("PHP Version"))
          return null;
        const m = body.match(/PHP Version\s+([\d.]+)/);
        return m
          ? `PHP Version ${m[1]} disclosed via info.php`
          : "phpinfo() output exposed";
      },
      def: A.phpinfoPageExposedInfoPhp,
      description:
        "A phpinfo() page (info.php) is publicly accessible, revealing PHP and server configuration details.",
      riskImpact:
        "Server configuration, PHP settings, and path disclosure visible to attackers.",
      fixSteps: [
        "Remove info.php from production servers.",
        "Restrict access with IP allowlisting if needed for debugging.",
        "Set `expose_php = Off` in php.ini.",
      ],
    },
    {
      path: "/docker-compose.yml",
      verify: (status, body, ct) => {
        if (status !== 200 || ct.includes("text/html")) return null;
        if (!/^services:/m.test(body)) return null;
        const services = (body.match(/^\s{0,2}(\w[\w-]+):/gm) ?? [])
          .map((s) => s.trim().replace(/:$/, ""))
          .filter((s) => s !== "services" && s.length < 40)
          .slice(0, 8);
        const hasEnv = /environment:|env_file:|\.env/i.test(body);
        return `docker-compose.yml confirmed. Services: ${services.join(", ") || "(none detected)"}${hasEnv ? ". Contains environment/secrets references (values masked)." : "."}`;
      },
      def: A.dockerComposeFileExposed,
      description:
        "The docker-compose.yml file is publicly accessible, revealing infrastructure topology, service names, port mappings, and environment variable names.",
      riskImpact:
        "Infrastructure topology, service names, port mappings, and environment variable names disclosed. May reveal internal hostnames and credentials.",
      fixSteps: [
        "Remove docker-compose.yml from the web root.",
        "Store infrastructure config files outside the document root.",
        "Use .dockerignore to exclude these files from deployments.",
      ],
    },
    {
      path: "/phpmyadmin/",
      verify: (status, body) => {
        if (status !== 200) return null;
        // The old gate matched "phpMyAdmin" anywhere in the body, which
        // false-positives on any SPA that serves its normal app shell (200 +
        // HTML) for an unmatched route, if its bundled JS happens to contain
        // the substring anywhere. Real phpMyAdmin puts its name in the page
        // <title>; a bundler's minified output does not.
        const m = body.match(/<title>([^<]{1,80})<\/title>/i);
        if (!m || !/phpMyAdmin/i.test(m[1])) return null;
        return `phpMyAdmin interface accessible. Page title: "${m[1]}"`;
      },
      def: A.phpmyadminAdminPanelExposed,
      description:
        "phpMyAdmin is accessible without authentication or with default credentials. This grants direct database administration access.",
      riskImpact:
        "Full database read/write/delete access. Can be used to dump all data, drop tables, or execute OS commands via SELECT INTO OUTFILE.",
      fixSteps: [
        "Restrict phpMyAdmin to trusted IP ranges only.",
        "Enable authentication with a strong password.",
        "Move phpMyAdmin to a non-default path.",
        "Disable phpMyAdmin entirely on production servers.",
      ],
    },
    {
      path: "/adminer.php",
      verify: (status, body) => {
        if (status !== 200) return null;
        // Same SPA-collision risk as phpMyAdmin below: require the name in
        // the page <title> (real Adminer's login page is "Login - Adminer"),
        // not just anywhere in the body.
        const m = body.match(/<title>([^<]{1,80})<\/title>/i);
        if (!m || !/Adminer/i.test(m[1])) return null;
        return "Adminer database management interface is accessible.";
      },
      def: A.adminerDatabaseAdminPanelExposed,
      description:
        "Adminer (formerly phpMinAdmin) database management tool is publicly accessible.",
      riskImpact:
        "Direct database administration access. Adminer supports MySQL, PostgreSQL, SQLite, MS SQL, Oracle, and more.",
      fixSteps: [
        "Remove adminer.php from the production web root.",
        "Restrict access to trusted IP addresses.",
        "Use authentication if Adminer is needed.",
      ],
    },
    {
      path: "/backup.sql",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (
          !/CREATE TABLE|INSERT INTO|-- MySQL dump|-- PostgreSQL database dump/i.test(
            body,
          )
        )
          return null;
        const keywords = [
          "CREATE TABLE",
          "INSERT INTO",
          "-- MySQL dump",
          "-- PostgreSQL database dump",
        ].filter((k) => body.includes(k));
        return `SQL database dump confirmed at /backup.sql. Detected SQL keywords: ${keywords.join(", ")}. Raw content omitted to prevent credential exposure in scan results.`;
      },
      def: A.databaseDumpFileExposed,
      description:
        "A SQL database dump file is publicly accessible at /backup.sql. This exposes the full database schema and data.",
      riskImpact:
        "Complete data breach: all database records, user credentials (even hashed), business logic, and application secrets are exposed.",
      fixSteps: [
        "Move database backup files outside the web root.",
        "Store backups in a non-public directory or cloud storage with access controls.",
        "Delete /backup.sql from the web root immediately.",
        "Review your backup process to ensure dumps are never written to the web root.",
      ],
    },
    {
      path: "/terraform.tfstate",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (!/"terraform_version"|"format_version"/.test(body)) return null;
        try {
          const data = JSON.parse(body.slice(0, 16384)) as Record<
            string,
            unknown
          >;
          const version = data.terraform_version ?? "unknown";
          return `Terraform state file exposed. Terraform version: ${version}. Contains infrastructure configuration and may include secrets.`;
        } catch {
          return "Terraform state file exposed at /terraform.tfstate.";
        }
      },
      def: A.terraformStateFileExposed,
      description:
        "A Terraform state file is publicly accessible. Terraform state files contain the full infrastructure topology and often include plaintext secrets such as database passwords, API keys, and access credentials.",
      riskImpact:
        "Full infrastructure topology disclosure. Terraform state frequently contains plaintext secrets: database connection strings, cloud provider credentials, SSH keys, and API tokens.",
      fixSteps: [
        "Remove terraform.tfstate from the web root immediately.",
        "Store Terraform state remotely using Terraform Cloud, S3 with encryption, or another secure backend.",
        "Rotate all credentials found in the state file.",
        "Add *.tfstate and *.tfstate.backup to .gitignore and .dockerignore.",
      ],
    },
    {
      path: "/wp-json/wp/v2/users",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (!ct.includes("json") && !ct.includes("javascript")) return null;
        try {
          const data = JSON.parse(body) as unknown[];
          if (!Array.isArray(data) || data.length === 0) return null;
          const firstUser = data[0] as Record<string, unknown>;
          if (!firstUser.slug && !firstUser.name) return null;
          const usernames = data
            .slice(0, 5)
            .map(
              (u) =>
                (u as Record<string, unknown>).slug ??
                (u as Record<string, unknown>).name ??
                "unknown",
            )
            .filter(Boolean);
          return `WordPress REST API exposes ${pluralize(data.length, "user")}. Usernames/slugs: ${usernames.join(", ")}`;
        } catch {
          if (!/"slug"\s*:/.test(body)) return null;
          return "WordPress REST API users endpoint is accessible, exposing user account information.";
        }
      },
      def: A.wordpressUserEnumerationViaRestApi,
      description:
        "The WordPress REST API exposes a list of user accounts including usernames and display names. This information can be used for credential stuffing and targeted phishing attacks.",
      riskImpact:
        "Username enumeration enables targeted brute-force attacks, credential stuffing, and social engineering. Combined with weak passwords, full account takeover is likely.",
      fixSteps: [
        "Disable the REST API for unauthenticated users if not needed: add `add_filter('rest_authentication_errors', ...)` to restrict access.",
        "Install a WordPress security plugin (e.g., Wordfence) that can restrict REST API access.",
        "Hide login usernames by setting author archives to 404.",
        "Ensure all user accounts use strong, unique passwords.",
      ],
    },
    {
      path: "/metrics",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (ct.includes("text/html")) return null;
        if (!body.includes("# HELP") || !body.includes("# TYPE")) return null;
        const metricNames: string[] = [];
        const re = /^# HELP (\S+)/gm;
        let m: RegExpExecArray | null;
        while ((m = re.exec(body)) !== null && metricNames.length < 5) {
          metricNames.push(m[1]);
        }
        return `Prometheus metrics endpoint exposed. Sample metrics: ${metricNames.join(", ")}. ${body.split("\n").length} lines of telemetry data accessible.`;
      },
      def: A.prometheusMetricsEndpointExposed,
      description:
        "A Prometheus metrics endpoint (/metrics) is publicly accessible. This endpoint exposes internal application metrics, resource usage, error rates, and may reveal internal service names and infrastructure details.",
      riskImpact:
        "Internal application telemetry, service names, database connection counts, error rates, and system resource usage disclosed. Attackers can identify high-value targets from metric names.",
      fixSteps: [
        "Restrict the /metrics endpoint to internal networks or Prometheus server IPs only.",
        "Add authentication to the metrics endpoint.",
        "In Kubernetes: use Network Policies to restrict metrics access.",
        "Consider a reverse proxy with basic authentication in front of the metrics endpoint.",
      ],
    },
    {
      path: "/.npmrc",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (ct.includes("text/html")) return null;
        // Registry-scoped auth lines in .npmrc look like
        // `//<host>/:_authToken=...`. Require a domain boundary
        // (path separator, colon, quote, whitespace, or end of string)
        // right after the host so a lookalike host embedded elsewhere in
        // the file (e.g. "//npm.pkg.github.com.attacker.example/") can't
        // be mistaken for the real GitHub Packages registry.
        const isGitHub = /\/\/npm\.pkg\.github\.com(?:[/:\s"']|$)/.test(body);
        if (
          !body.includes("//registry.npmjs.org/:_authToken") &&
          !body.includes("_authToken") &&
          !isGitHub
        )
          return null;
        const registry = isGitHub ? "GitHub Packages" : "npmjs.org";
        return `npm configuration file exposed with ${registry} registry auth token. Token value omitted from evidence.`;
      },
      def: A.npmConfigurationFileExposedNpmrc,
      description:
        "The .npmrc file is publicly accessible and contains npm registry authentication tokens. These tokens can be used to publish malicious packages under the organization's npm account.",
      riskImpact:
        "An attacker with a valid npm auth token can publish packages to the registry under the organization's namespace, enabling supply chain attacks that affect all downstream users.",
      fixSteps: [
        "Remove .npmrc from the web root immediately.",
        "Revoke the exposed npm token at npmjs.com → Access Tokens.",
        "Use CI/CD environment variables (NPM_TOKEN) instead of .npmrc files.",
        "Add .npmrc to .gitignore and configure the web server to deny access to dotfiles.",
      ],
    },
    {
      path: "/.env.production",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (ct.includes("text/html")) return null;
        const sensitiveKeys =
          /DATABASE_URL|SECRET|API_KEY|PASSWORD|TOKEN|PRIVATE_KEY|ACCESS_KEY|STRIPE|AWS_/i;
        if (!sensitiveKeys.test(body)) return null;
        const keys = body.match(/^[A-Z0-9_]+=.+/gm) ?? [];
        const sensitiveFound = keys
          .filter((k) => sensitiveKeys.test(k))
          .slice(0, 5);
        return `Production environment file exposed. Sensitive variables: ${sensitiveFound.map((k) => k.split("=")[0]).join(", ")}`;
      },
      def: A.productionEnvironmentFileExposedEnvProduction,
      description:
        "The .env.production file containing production credentials, API keys, and secrets is publicly accessible. This is among the most severe exposures possible in a web application.",
      riskImpact:
        "Full production credential exposure: database passwords, third-party API keys, session secrets, and payment processor keys. Immediate unauthorized access to all connected systems is likely.",
      fixSteps: [
        "Remove .env.production from the web root immediately.",
        "Rotate all credentials and API keys referenced in the file.",
        "Configure the web server to deny access to all dotfiles (files beginning with a period).",
        "Use a secrets manager (AWS Secrets Manager, HashiCorp Vault) instead of environment files.",
      ],
    },
    {
      path: "/web.config",
      verify: (status, body, ct) => {
        if (status !== 200 || !looksLikeWebConfig(body, ct)) return null;
        return `IIS web.config exposed${webConfigHoldsSecrets(body) ? " containing connection strings or application settings" : ""}. Server configuration and potentially credentials are readable.`;
      },
      // Rewrite rules and MIME maps are readable but hand an attacker
      // nothing to log in with; connection strings and keys are.
      severityFor: (body) => (webConfigHoldsSecrets(body) ? "high" : "low"),
      def: A.iisWebConfigFileExposed,
      description:
        "The IIS web.config file is publicly accessible. This file may contain database connection strings, application settings, authentication configuration, and other sensitive server directives.",
      riskImpact:
        "Database credentials, API keys, encryption keys, and internal network topology may be exposed. Attackers can also learn about disabled security features to plan further attacks.",
      fixSteps: [
        "IIS should block direct requests to web.config by default: check that this handler is still registered.",
        "Check for misconfigured reverse proxy rules that may be bypassing IIS protections.",
        "Rotate any credentials found in the file.",
        "Move sensitive configuration to environment variables or Windows credential store.",
      ],
    },
    {
      path: "/debug.log",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (ct.includes("text/html")) return null;
        const logIndicators =
          /\[(ERROR|WARN|INFO|DEBUG|FATAL|EXCEPTION|Traceback|Stack trace)\]/i;
        const pathIndicators =
          /\/var\/www|\/home\/\w+|C:\\|\/app\/|node_modules|at Object\.|at Function\./;
        if (!logIndicators.test(body) && !pathIndicators.test(body))
          return null;
        const lines = body.split("\n").length;
        return `Debug log file exposed with ${lines} lines of application log data. May contain internal paths, stack traces, or sensitive request data.`;
      },
      def: A.debugLogFilePubliclyAccessible,
      description:
        "A debug.log file is publicly accessible. Debug logs frequently contain internal file paths, stack traces, database query details, user data from requests, and application secrets logged during errors.",
      riskImpact:
        "Internal architecture disclosure, user data leakage, session tokens or credentials logged during errors, and detailed error information that helps attackers craft targeted exploits.",
      fixSteps: [
        "Remove or restrict access to all log files from the web root.",
        "Store logs outside the web-accessible directory.",
        "Configure the web server to deny requests to .log files.",
        "Review log levels: debug logging should never be enabled in production.",
      ],
    },
    {
      path: "/package-lock.json",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (ct.includes("text/html")) return null;
        if (
          !body.includes('"lockfileVersion"') &&
          !body.includes('"node_modules"') &&
          !body.includes('"packages"')
        )
          return null;
        const pkgMatch = body.match(/"name"\s*:\s*"([^"]+)"/);
        const versionMatch = body.match(/"lockfileVersion"\s*:\s*(\d+)/);
        return `npm lockfile exposed. Package name: ${pkgMatch?.[1] ?? "unknown"}, lockfile version: ${versionMatch?.[1] ?? "unknown"}. Full dependency tree with versions is readable.`;
      },
      def: A.npmLockfileExposedPackageLockJson,
      description:
        "The package-lock.json file is publicly accessible. This file reveals the complete dependency tree with exact version numbers, enabling attackers to identify vulnerable package versions in use.",
      riskImpact:
        "Attackers can identify exact versions of all dependencies and cross-reference against CVE databases to find applicable exploits without any guessing.",
      fixSteps: [
        "Remove package-lock.json from the web root.",
        "Ensure Node.js project files are not served as static assets.",
        "Configure the web server to deny access to JSON files in the root directory.",
      ],
    },
    {
      path: "/jenkins/",
      verify: (status, body, ct) => {
        if (status !== 200 && status !== 403) return null;
        if (!ct.includes("text/html")) return null;
        // "Jenkins" is also a common surname; matching it anywhere in the
        // body false-positives on any unrelated page that mentions one (a
        // team bio, a byline) or on an SPA's app-shell bundle. Real Jenkins
        // suffixes every page title with " [Jenkins]" and ships a
        // jenkins-head-icon element -- both are Jenkins-specific, not
        // generic word matches.
        if (
          !/\[Jenkins\]<\/title>/i.test(body) &&
          !body.includes("jenkins-head-icon")
        )
          return null;
        const isOpen =
          status === 200 &&
          (body.includes("Dashboard") ||
            body.includes("New Item") ||
            body.includes("Build"));
        return isOpen
          ? "Jenkins CI panel is accessible without authentication. Full CI/CD pipeline access including job history, build logs, and environment variable injection."
          : "Jenkins login panel detected at /jenkins/. Exposed CI/CD panel is a high-value target.";
      },
      def: A.jenkinsCiPanelExposed,
      description:
        "A Jenkins continuous integration server panel is publicly accessible. Unauthenticated access allows attackers to enumerate jobs, read build logs (which may contain secrets), trigger builds, and execute arbitrary commands through the Groovy script console.",
      riskImpact:
        "Full CI/CD pipeline compromise: read environment secrets, inject malicious build steps, exfiltrate source code, and potentially pivot to production environments.",
      fixSteps: [
        "Restrict Jenkins access to internal networks or VPN only.",
        "Enable Jenkins security (Manage Jenkins → Configure Global Security).",
        "Disable the Groovy script console for non-admin users.",
        "Use a reverse proxy with authentication in front of Jenkins.",
      ],
    },
    {
      path: "/consul/",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (!ct.includes("text/html")) return null;
        // "consul" is also an ordinary English word (a diplomatic consul),
        // and matching it anywhere in the body false-positives on an SPA's
        // app-shell bundle for an unmatched route. Real Consul's UI titles
        // its pages "Consul" specifically.
        const m = body.match(/<title>([^<]{1,80})<\/title>/i);
        if (!m || !/Consul/i.test(m[1])) return null;
        return "HashiCorp Consul UI is publicly accessible. Service registry, health checks, and potentially KV store data are readable without authentication.";
      },
      def: A.hashicorpConsulUiExposed,
      description:
        "The HashiCorp Consul service mesh UI is publicly accessible. Consul stores service discovery data, health check results, and key-value configuration that may include secrets.",
      riskImpact:
        "Full service registry disclosure (all microservices, their IPs and ports), KV store contents (often contains credentials and configuration), and the ability to deregister services causing outages.",
      fixSteps: [
        "Restrict Consul UI access to internal networks using ACLs or firewall rules.",
        "Enable Consul ACLs and require tokens for all API and UI access.",
        "Bind Consul to localhost or internal interface, not 0.0.0.0.",
        "Use a reverse proxy with authentication in front of the Consul UI.",
      ],
    },
    {
      path: "/minio/",
      verify: (status, body, ct) => {
        if (status !== 200 && status !== 403) return null;
        if (!ct.includes("text/html")) return null;
        // "minio" is a short, generic-looking substring (also a common
        // fragment inside unrelated minified identifiers), so matching it
        // anywhere in the body false-positives on an SPA's app-shell bundle
        // for an unmatched route. Real MinIO's console titles its page
        // "MinIO Console" specifically.
        const m = body.match(/<title>([^<]{1,80})<\/title>/i);
        if (!m || !/MinIO/i.test(m[1])) return null;
        return `MinIO object storage console detected at /minio/. ${status === 200 ? "Console is accessible" : "Login panel exposed"}. S3-compatible storage system is reachable from the internet.`;
      },
      def: A.minioObjectStorageConsoleExposed,
      description:
        "A MinIO object storage console is publicly accessible. MinIO is an S3-compatible storage system that may contain application data, backups, user uploads, and internal files.",
      riskImpact:
        "Unauthorized access to all stored objects including backups, user data, and application assets. MinIO access keys, if obtainable through the console, grant full storage access.",
      fixSteps: [
        "Restrict MinIO console access to internal networks.",
        "Configure MinIO access policies to deny public access by default.",
        "Enable TLS and strong authentication for the MinIO console.",
        "Consider using MinIO's built-in bucket policies to restrict access to specific objects.",
      ],
    },
    {
      path: "/rabbitmq/",
      verify: (status, body, ct) => {
        if (status !== 200 && status !== 401) return null;
        if (!ct.includes("text/html")) return null;
        // Matching "rabbitmq" anywhere in the body false-positives on an
        // SPA's app-shell bundle for an unmatched route. Real RabbitMQ's
        // management UI titles its page "RabbitMQ Management" specifically.
        const titleMatch = body.match(/<title>([^<]{1,80})<\/title>/i);
        if (!titleMatch || !/RabbitMQ/i.test(titleMatch[1])) return null;
        const isOpen = status === 200 && body.includes("Overview");
        return isOpen
          ? "RabbitMQ management UI is accessible without authentication. Message queue contents, vhosts, and credentials may be exposed."
          : "RabbitMQ management interface login panel is publicly accessible. Default credentials (guest/guest) may grant full access.";
      },
      def: A.rabbitmqManagementInterfaceExposed,
      description:
        "A RabbitMQ message broker management interface is publicly accessible. This interface can expose message queue contents, connection details, vhosts, and user credentials.",
      riskImpact:
        "Message queue inspection allows reading application events and potentially sensitive data in transit. Default credentials (guest/guest) are commonly left unchanged, granting full administrative access.",
      fixSteps: [
        "Restrict RabbitMQ management plugin access to internal networks.",
        "Change the default guest/guest credentials immediately.",
        "Disable the management plugin if not needed: rabbitmq-plugins disable rabbitmq_management.",
        "Use TLS for RabbitMQ connections and management interface.",
      ],
    },
    {
      // Importing net/http/pprof registers these handlers on the default mux
      // as a side effect, so a Go service that serves its app from that mux
      // publishes them on the public port without anyone deciding to. The
      // index page's own heading and its goroutine link are what only the
      // real handler serves.
      path: "/debug/pprof/",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (!/Types of profiles available/i.test(body)) return null;
        if (!/href=['"]?(?:\/debug\/pprof\/)?goroutine\?debug=1/i.test(body))
          return null;
        return "The Go pprof index is served without authentication, with links to heap, goroutine, CPU profile and cmdline endpoints.";
      },
      def: A.goPprofDebugEndpointsExposed,
      description:
        "The Go runtime profiler (net/http/pprof) is reachable on the public site. Its endpoints return heap dumps, full goroutine stack traces, the process command line, and on-demand CPU and execution traces.",
      riskImpact:
        "A heap profile holds whatever the process had in memory, which routinely includes API keys, session tokens and database credentials, and the command line often carries secrets passed as flags. The profile and trace endpoints make the process do expensive work for as long as the caller asks, which is a denial-of-service lever needing no credentials.",
      fixSteps: [
        "Stop importing net/http/pprof in production builds, or register it on a separate mux served only on a localhost or internal-network listener.",
        "If profiling is needed in production, put the handlers behind authentication at the application or proxy layer.",
        "Block /debug/pprof/ at the reverse proxy until the handlers are moved.",
      ],
    },
    {
      // Symfony's WebProfilerBundle, which belongs in require-dev. The
      // symfony-debug-token header check sees the header that points here;
      // this confirms the profiler UI itself answers.
      path: "/_profiler/",
      verify: (status, body, ct) => {
        if (status !== 200 || !/text\/html/i.test(ct)) return null;
        const title = body.match(/<title>([^<]{1,120})<\/title>/i)?.[1] ?? "";
        if (!/Symfony Profiler/i.test(title)) return null;
        return "The Symfony profiler search page is served without authentication.";
      },
      def: A.symfonyProfilerExposed,
      description:
        "Symfony's web profiler is reachable in production. It records every request the application handles and lets anyone browse them.",
      riskImpact:
        "Each stored profile shows the full request and response, including session cookies and authorization headers from other visitors, every database query with its parameters, logged exceptions, and the application's configuration and environment. The phpinfo panel adds server paths and settings. This has been used to take over sessions and recover application secrets directly.",
      fixSteps: [
        "Set APP_ENV=prod and APP_DEBUG=0 in production.",
        "Move symfony/web-profiler-bundle to require-dev and deploy with composer install --no-dev.",
        "Block /_profiler and /_wdt at the reverse proxy until the deploy is fixed, then rotate any secret the profiler could have shown.",
      ],
    },
    {
      // Grafana answers /api/search with 401 unless anonymous access is on.
      // The shape is checked strictly, because an empty array or some other
      // application's JSON on the same path is not Grafana.
      path: "/api/search?limit=5",
      verify: (status, body, ct) => {
        if (status !== 200 || !/json/i.test(ct)) return null;
        let items: unknown;
        try {
          items = JSON.parse(body);
        } catch {
          return null;
        }
        if (!Array.isArray(items)) return null;
        const dashboards = items.filter(
          (item): item is { uid: string; title?: string; type: string } =>
            typeof item === "object" &&
            item !== null &&
            typeof (item as { uid?: unknown }).uid === "string" &&
            ["dash-db", "dash-folder"].includes(
              String((item as { type?: unknown }).type),
            ),
        );
        if (dashboards.length === 0) return null;
        return `Grafana's search API listed ${dashboards.length} dashboard or folder entr${dashboards.length === 1 ? "y" : "ies"} to an unauthenticated request. Titles omitted.`;
      },
      def: A.grafanaDashboardsReadableWithoutLogin,
      description:
        "Grafana's anonymous access is enabled: its API lists dashboards to a visitor who has not signed in.",
      riskImpact:
        "Dashboards are usually internal telemetry: hostnames, service names, error rates, customer counts and query text against the data sources behind them. Anonymous viewers can also run a dashboard's panel queries, so the data sources are readable to the extent those panels allow. This is sometimes intended for a public status board, which is why it is reported at medium rather than higher.",
      fixSteps: [
        "If no dashboard is meant to be public, set [auth.anonymous] enabled = false in grafana.ini.",
        "For a deliberate public board, use Grafana's public dashboards feature for that one board instead of anonymous access to the whole instance.",
        "Check which organization and role [auth.anonymous] grants, and that no data source is shared with it.",
      ],
    },
  ];
}

/** The check ids the exposed-file table can report, for the corpus. */
export function exposedFileCheckIds(): string[] {
  return exposedFileProbes().map((p) => p.def.checkId);
}

/**
 * Today's fixed table of exposed-file paths, judged against the site's
 * soft-404 baseline before any probe's own signature: a catch-all that
 * answers /.env with the same page it gives a random path has shown nothing
 * about /.env.
 */
export async function runExposedFileTable(
  origin: string,
  site: ProbeSite,
  /** Called when a check was stopped for taking too long. */
  onCutOff?: () => void,
): Promise<Vulnerability[]> {
  const probes = exposedFileProbes();
  const queue = new CheckQueue();

  const runProbe = async (probe: FileProbe): Promise<Vulnerability | null> => {
    const probeUrl = new URL(probe.path, origin).href;
    const res = await site.fetch(probeUrl);
    if (matchesBaseline(res, site.baseline)) return null;
    const body = res.body;
    const ct = res.headers.get("content-type") ?? "";
    const evidence = await queue.run(
      () => probe.verify(res.status, body, ct),
      inputCharsOf(probeUrl, res.headers, body),
    );
    if (!evidence) return null;
    return makeVuln(
      origin,
      probe.severityFor
        ? asyncCheckVariant(probe.def, { severity: probe.severityFor(body) })
        : probe.def,
      probe.description,
      `Fetched ${probeUrl}: HTTP ${res.status}\n${evidence}`,
      probe.riskImpact,
      probe.description,
      probe.fixSteps,
    );
  };

  // Bounded fan-out. Every probe above used to be dispatched at once, so a
  // single scan opened 23 simultaneous connections to one origin, on top of
  // whatever robots.txt/security.txt/bucket-listing and the DNS, TLS,
  // reputation and OSV branches were doing at the same moment. That reads as
  // a burst to any rate limiter or WAF in front of the target, and the
  // responses it provokes (429s, blocks) are indistinguishable here from
  // "the file is not exposed", so the impolite version was also the less
  // accurate one. Six in flight keeps the whole sweep inside the same
  // wall-clock budget (each probe's own 5s timeout still bounds it) at a
  // request rate a normal site does not notice. ref: AUDIT-012#perf-21
  //
  // Same index-slot worker-queue shape as execute-crawl-scan.ts's page pool:
  // workers pull the next index off a shared counter, results are written
  // back by index, so probe order in the output is unchanged.
  const PROBE_CONCURRENCY = 6;
  const slots: Array<Vulnerability | null> = Array.from(
    { length: probes.length },
    () => null,
  );
  let nextProbeIndex = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = nextProbeIndex++;
      if (index >= probes.length) return;
      try {
        slots[index] = await runProbe(probes[index]);
      } catch (err) {
        if (wasCutOff(err)) onCutOff?.();
        // A probe that throws (connection refused, timeout, a redirect off
        // the registered domain) is simply "not exposed" for this path, the
        // same outcome Promise.allSettled's rejected branch produced before.
        slots[index] = null;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PROBE_CONCURRENCY, probes.length) }, worker),
  );

  return slots.filter((v): v is Vulnerability => v !== null);
}
