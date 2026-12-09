/* global WebSocket */
// Minimal CDP client over an installed Chrome (headless, throwaway profile).
// Chrome comes from CHROME_PATH, else the usual install path of the platform,
// else `google-chrome` on the PATH. The debugging port comes from CDP_PORT.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const PORT = Number(process.env.CDP_PORT || 9341);

export function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const known =
    process.platform === "win32"
      ? [
          "C:/Program Files/Google/Chrome/Application/chrome.exe",
          "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
        ]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
        : [];
  return known.find((p) => existsSync(p)) ?? "google-chrome";
}

async function portBusy() {
  try {
    await fetch(`http://127.0.0.1:${PORT}/json/version`, {
      signal: AbortSignal.timeout(800),
    });
    return true;
  } catch {
    return false;
  }
}

export async function launch(attempt = 1) {
  for (let i = 0; i < 40 && (await portBusy()); i++)
    await new Promise((r) => setTimeout(r, 500));
  try {
    return await launchOnce();
  } catch (e) {
    // A missing binary will not appear on the second try.
    if (e.fatal || attempt >= 3) throw e;
    await new Promise((r) => setTimeout(r, 3000));
    return launch(attempt + 1);
  }
}

async function launchOnce() {
  const profile = mkdtempSync(join(tmpdir(), "vr-mobile-"));
  const binary = chromePath();
  const flags = [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--hide-scrollbars=false",
  ];
  // A GitHub runner has no user namespaces for Chrome's sandbox to use.
  if (process.env.CI) flags.push("--no-sandbox");
  const chrome = spawn(binary, [...flags, "about:blank"], { stdio: "ignore" });
  let spawnError = null;
  chrome.on("error", (e) => {
    spawnError = e;
  });
  let wsUrl = null;
  let version = null;
  for (let i = 0; i < 60 && !spawnError; i++) {
    try {
      const v = await (
        await fetch(`http://127.0.0.1:${PORT}/json/version`)
      ).json();
      version = v;
      const list = await (
        await fetch(`http://127.0.0.1:${PORT}/json/list`)
      ).json();
      const page = list.find((t) => t.type === "page");
      if (page) {
        wsUrl = page.webSocketDebuggerUrl;
        break;
      }
    } catch {
      // Chrome is still starting.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!wsUrl) {
    chrome.kill();
    const err = new Error(
      spawnError
        ? `could not start ${binary}: ${spawnError.message}. Set CHROME_PATH to a Chrome binary.`
        : "chrome did not start",
    );
    err.fatal = Boolean(spawnError);
    throw err;
  }
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else if (msg.method) for (const l of listeners) l(msg);
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const n = ++id;
      pending.set(n, resolve);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const on = (fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  };
  const waitFor = (method, ms = 45000) =>
    new Promise((resolve) => {
      const t = setTimeout(() => {
        off();
        resolve(null);
      }, ms);
      const off = on((m) => {
        if (m.method === method) {
          clearTimeout(t);
          off();
          resolve(m);
        }
      });
    });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.result?.exceptionDetails) {
      throw new Error(
        "evaluate: " + JSON.stringify(r.result.exceptionDetails).slice(0, 600),
      );
    }
    return r.result?.result?.value;
  };
  const close = async () => {
    try {
      ws.close();
    } catch {
      // Already closed.
    }
    chrome.kill();
    await new Promise((r) => setTimeout(r, 1500));
    try {
      rmSync(profile, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 400,
      });
    } catch {
      // The profile is in the temp folder; the OS clears it.
    }
  };
  return { send, on, waitFor, evaluate, close, version };
}
