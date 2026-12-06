/**
 * How many ports one sweep probes, for the browser.
 *
 * lib/scanner/port-scan.ts owns the list and its COMMON_PORT_COUNT, but that
 * file opens sockets (node:net), so a client component cannot import it. The
 * scan form printed "~130" by hand while the sweep probed 145. This is the
 * number alone, and tests/lib/scanner/common-port-count.test.ts fails the day
 * it stops matching the list.
 */
export const COMMON_PORT_COUNT = 145;
