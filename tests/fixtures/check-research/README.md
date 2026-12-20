# Check research fixtures

Recorded public responses from the three advisory sources check research
reads, trimmed to the records and fields the parsers use. Recorded on
2026-12-20.

| File                                         | Request                                                                                                                                                                                                                                             |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nvd/php-window.json`                        | NVD CVE API, `virtualMatchString=cpe:2.3:a:php:php`, lastModified 2026-08-22 to 2026-12-20 (4 of 23 records: an exact-version CPE list, `versionEndIncluding`, start and `versionEndExcluding`, CVSS 4.0 beside 3.1, and a record with only CVSS 2) |
| `nvd/nginx-CVE-2021-23017.json`              | NVD CVE API, `cveId=CVE-2021-23017`                                                                                                                                                                                                                 |
| `nvd/apache-http-server-CVE-2021-41773.json` | NVD CVE API, `cveId=CVE-2021-41773` (an exact-version CPE, 2.4.49)                                                                                                                                                                                  |
| `nvd/openssl-CVE-2022-0778.json`             | NVD CVE API, `cveId=CVE-2022-0778` (three ranges, one ending at 1.0.2zd)                                                                                                                                                                            |
| `osv/bootstrap.json`                         | OSV `/v1/query` for npm `bootstrap` (3 of 11: `last_affected`, a versions-only advisory, two ranges)                                                                                                                                                |
| `osv/werkzeug.json`                          | OSV `/v1/query` for PyPI `werkzeug` (4 of 29: a CVSS 4.0-only advisory, a GHSA with its PYSEC mirror, a PYSEC record with a GIT range)                                                                                                              |
| `osv/jquery.json`                            | OSV `/v1/query` for npm `jquery` (2 of 8, one of them in KEV)                                                                                                                                                                                       |
| `kev/catalog.json`                           | The CISA KEV feed, 7 of 1861 entries, without `requiredAction` and `notes`                                                                                                                                                                          |

`nvd/edited-forms.json` is not a recording. It is the CVE-2021-23017 record
copied four times and edited, for forms no recorded response here contained:
a wildcard-only CPE, an exclusive start bound, a Rejected status, and hostile
text (a bidi override, Unicode tag characters, an ANSI escape, a fake result
tag and non-https references).
