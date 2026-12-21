// @vitest-environment jsdom
/**
 * Admin > Backup > Off-site copies.
 *
 * The routes behind it are mocked (backup-targets-core builds them), so these
 * pin what the panel sends and what it refuses to draw: a stored secret never
 * reaches the page, the destructive and exposing changes ask first, the
 * restore command appears after a fetch, and the controls only a super admin
 * may use are not drawn for an admin.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { API } from "@/lib/config/client-constants";
import {
  answer,
  mockApi,
  RAW_TARGET,
  S3_PRESET_LABELS,
} from "./backup-targets-fixture";

let role = "super_admin";
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: 1, role }, isLoading: false }),
}));

const { BackupTargetsPanel } =
  await import("@/components/admin/features/backup-targets-panel");

const LIST = `GET ${API.ADMIN_BACKUP_TARGETS}`;
const OBJECTS = `GET ${API.ADMIN_BACKUP_TARGET_OBJECTS(RAW_TARGET.id)}`;
const JOB_STATUS = `GET ${API.ADMIN}/backup`;

const REMOTE = [
  {
    key: "backups/vulnradar-backup-2026-12-01T03-00-00-000Z.sql.gz.enc",
    name: "vulnradar-backup-2026-12-01T03-00-00-000Z.sql.gz.enc",
    size: 5_242_880,
    modifiedAt: "2026-12-01T12:00:00.000Z",
  },
];

beforeEach(() => {
  role = "super_admin";
  // Radix switches and dialogs measure themselves; jsdom has no observer.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stub(routes: Parameters<typeof mockApi>[0]) {
  const api = mockApi({ [LIST]: () => ({ body: answer() }), ...routes });
  vi.stubGlobal("fetch", vi.fn(api.fn));
  return api;
}

async function renderPanel() {
  render(<BackupTargetsPanel />);
  await screen.findByText(RAW_TARGET.name);
}

async function openAddDialog() {
  fireEvent.click(screen.getByRole("button", { name: /Add target/ }));
  return screen.findByRole("dialog");
}

describe("the target list", () => {
  it("shows the provider, the last upload and the last error in an alert", async () => {
    stub({
      [LIST]: () => ({
        body: answer({
          targets: [{ ...RAW_TARGET, last_error: "403 from the bucket" }],
        }),
      }),
    });
    await renderPanel();
    expect(screen.getByText("Cloudflare R2")).toBeTruthy();
    expect(screen.getByText(/Last upload/)).toBeTruthy();
    const err = screen.getByText("403 from the bucket");
    expect(err.closest('[role="alert"]')).not.toBeNull();
  });

  it("warns on a target that may reach the private network", async () => {
    stub({
      [LIST]: () => ({
        body: answer({
          targets: [{ ...RAW_TARGET, allow_private_network: true }],
        }),
      }),
    });
    await renderPanel();
    expect(screen.getByText(/Private network allowed/)).toBeTruthy();
  });

  it("says a stored secret that no longer opens needs entering again", async () => {
    stub({
      [LIST]: () => ({
        body: answer({
          targets: [{ ...RAW_TARGET, secret_state: "unreadable" }],
        }),
      }),
    });
    await renderPanel();
    expect(screen.getByText(/cannot be opened with this/)).toBeTruthy();
  });

  it("says why the switches are off when backups are not encrypted", async () => {
    stub({
      [LIST]: () => ({
        body: answer({
          encrypted: false,
          targets: [{ ...RAW_TARGET, enabled: false }],
        }),
      }),
    });
    await renderPanel();
    expect(screen.getByText(/Only encrypted backups are sent/)).toBeTruthy();
    const toggle = screen.getByRole("switch", { name: /Send backups to/ });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    const sync = screen.getByRole("button", { name: /Sync now/ });
    expect((sync as HTMLButtonElement).disabled).toBe(true);
  });

  it("recommends a separate key only while the fallback key is in use", async () => {
    stub({ [LIST]: () => ({ body: answer({ fallbackKey: true }) }) });
    await renderPanel();
    expect(
      screen.getByText(/also locks the saved target passwords/),
    ).toBeTruthy();
    const toggle = screen.getByRole("switch", { name: /Send backups to/ });
    expect((toggle as HTMLButtonElement).disabled).toBe(false);
    cleanup();

    stub({});
    await renderPanel();
    expect(
      screen.queryByText(/also locks the saved target passwords/),
    ).toBeNull();
  });

  it("shows the server's refusal when a fourth target is switched on", async () => {
    stub({
      [LIST]: () => ({
        body: answer({ targets: [{ ...RAW_TARGET, enabled: false }] }),
      }),
      [`PATCH ${API.ADMIN_BACKUP_TARGET(RAW_TARGET.id)}`]: () => ({
        status: 409,
        body: { error: "Only 3 targets can be enabled at once." },
      }),
    });
    await renderPanel();
    fireEvent.click(screen.getByRole("switch", { name: /Send backups to/ }));
    expect(
      await screen.findByText("Only 3 targets can be enabled at once."),
    ).toBeTruthy();
  });

  it("tests a saved target by id and reports the result", async () => {
    const api = stub({
      [`POST ${API.ADMIN_BACKUP_TARGET_TEST}`]: () => ({
        body: { ok: false, error: "403 from the bucket" },
      }),
    });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Test/ }));
    expect(await screen.findByText("403 from the bucket")).toBeTruthy();
    expect(api.calls.find(([k]) => k.startsWith("POST"))?.[1]).toEqual({
      id: RAW_TARGET.id,
    });
  });
});

describe("sync now", () => {
  it("reports a sync target by target", async () => {
    stub({
      [`POST ${API.ADMIN_BACKUP_TARGET_SYNC}`]: () => ({
        body: {
          results: [
            { targetId: 7, name: "Offsite R2", ok: true },
            { targetId: 8, name: "Nextcloud", ok: false, error: "timed out" },
          ],
        },
      }),
    });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Sync now/ }));
    expect(await screen.findByText(/Offsite R2: uploaded/)).toBeTruthy();
    expect(screen.getByText(/Nextcloud: timed out/)).toBeTruthy();
  });

  it("follows the backup job the server starts and reports its off-site lines", async () => {
    stub({
      [`POST ${API.ADMIN_BACKUP_TARGET_SYNC}`]: () => ({
        status: 202,
        body: { jobId: "job-1" },
      }),
      [JOB_STATUS]: () => ({
        body: {
          job: {
            id: "job-1",
            status: "failed",
            error: "An off-site copy failed.",
            log: [
              'Off-site copy: uploaded to "Offsite R2".\n',
              'Off-site copy to "Nextcloud" failed: timed out\n',
              "unrelated line\n",
            ],
          },
        },
      }),
    });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Sync now/ }));
    expect(
      await screen.findByText(
        /uploaded to "Offsite R2"/,
        {},
        { timeout: 4000 },
      ),
    ).toBeTruthy();
    expect(screen.getByText(/to "Nextcloud" failed: timed out/)).toBeTruthy();
    expect(screen.queryByText("unrelated line")).toBeNull();
  });

  it("stops waiting when another backup has taken over the job slot", async () => {
    stub({
      [`POST ${API.ADMIN_BACKUP_TARGET_SYNC}`]: () => ({
        status: 202,
        body: { jobId: "job-1" },
      }),
      [JOB_STATUS]: () => ({
        body: { job: { id: "job-2", status: "running", error: null, log: [] } },
      }),
    });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Sync now/ }));
    expect(
      await screen.findByText(
        /Each target's row shows the result/,
        {},
        { timeout: 4000 },
      ),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: /Sync now/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("shows the server's reason when the sync cannot start", async () => {
    stub({
      [`POST ${API.ADMIN_BACKUP_TARGET_SYNC}`]: () => ({
        status: 409,
        body: { error: "A backup is already running." },
      }),
    });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Sync now/ }));
    expect(
      await screen.findByText("A backup is already running."),
    ).toBeTruthy();
  });
});

describe("by role", () => {
  it("draws no add, edit, delete or enable control for an admin", async () => {
    role = "admin";
    stub({});
    await renderPanel();
    expect(screen.queryByRole("button", { name: /Add target/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByRole("button", { name: /Test/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sync now/ })).toBeTruthy();
  });

  it("offers an admin the remote list without Download", async () => {
    role = "admin";
    stub({ [OBJECTS]: () => ({ body: { objects: REMOTE } }) });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Backups" }));
    await screen.findByText(REMOTE[0].name);
    expect(screen.queryByText("Download")).toBeNull();
    expect(screen.getByText("Fetch to this server")).toBeTruthy();
  });

  it("offers a super admin Download, with the size and date formatted", async () => {
    stub({ [OBJECTS]: () => ({ body: { objects: REMOTE } }) });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Backups" }));
    await screen.findByText(REMOTE[0].name);
    const link = screen.getByText("Download").closest("a");
    expect(link?.getAttribute("href")).toBe(
      `${API.ADMIN_BACKUP_TARGET_DOWNLOAD(RAW_TARGET.id)}?key=${encodeURIComponent(REMOTE[0].key)}`,
    );
    expect(screen.getByText(/5\.0 MB on Dec 1, 2026/)).toBeTruthy();
  });
});

describe("the provider picker", () => {
  it("lists every preset, grouped, and every other provider", async () => {
    stub({});
    await renderPanel();
    const dialog = await openAddDialog();
    const s3 = within(dialog).getByRole("region", { name: "S3-compatible" });
    for (const [, label] of S3_PRESET_LABELS) {
      expect(within(s3).getByText(label)).toBeTruthy();
    }
    expect(
      within(dialog).getByRole("button", { name: "Azure Blob Storage" }),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "SFTP" })).toBeTruthy();
    const webdav = within(dialog).getByRole("region", { name: "WebDAV" });
    // The generic option is the provider itself, so it is not listed twice.
    for (const label of ["WebDAV", "Nextcloud", "ownCloud"]) {
      expect(
        within(webdav).getAllByRole("button", { name: label }),
      ).toHaveLength(1);
    }
    expect(within(webdav).queryByText("Other WebDAV server")).toBeNull();
  });

  it("asks only for what the preset leaves open", async () => {
    stub({});
    await renderPanel();
    const dialog = await openAddDialog();
    fireEvent.click(within(dialog).getByText("Cloudflare R2"));
    expect(within(dialog).getByText(/Cloudflare dashboard, R2/)).toBeTruthy();
    expect(within(dialog).getByLabelText(/^Account ID/)).toBeTruthy();
    expect(within(dialog).queryByLabelText(/^Endpoint/)).toBeNull();
    expect(within(dialog).queryByLabelText(/^Region/)).toBeNull();
    expect(within(dialog).queryByLabelText(/^Path-style/)).toBeNull();
  });

  it("names the preset in the config and sends no secret that was not typed", async () => {
    const api = stub({
      [`POST ${API.ADMIN_BACKUP_TARGETS}`]: () => ({
        body: { target: RAW_TARGET },
      }),
    });
    await renderPanel();
    const dialog = await openAddDialog();
    fireEvent.click(within(dialog).getByText("MinIO"));

    expect(
      (within(dialog).getByLabelText("Name") as HTMLInputElement).value,
    ).toBe("MinIO");
    const save = within(dialog).getByRole("button", { name: "Add target" });
    expect((save as HTMLButtonElement).disabled).toBe(true);

    const type = (label: RegExp, value: string) =>
      fireEvent.change(within(dialog).getByLabelText(label), {
        target: { value },
      });
    type(/^Endpoint/, "http://minio.lan:9000");
    type(/^Bucket/, "backups");
    type(/^Access key ID/, "minio");
    type(/^Secret access key/, "s3cr3t-value");
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);

    await waitFor(() =>
      expect(api.calls.some(([k]) => k.startsWith("POST"))).toBe(true),
    );
    const body = api.calls.find(([k]) => k.startsWith("POST"))?.[1] as {
      provider: string;
      config: Record<string, unknown>;
      secrets: Record<string, string>;
    };
    expect(body.provider).toBe("s3");
    expect(body.config).toMatchObject({
      preset: "minio",
      endpoint: "http://minio.lan:9000",
      bucket: "backups",
    });
    expect(body.secrets).toEqual({ secretAccessKey: "s3cr3t-value" });
  });
});

describe("a stored secret", () => {
  async function openEdit() {
    // A stray secret on the answer must still never be drawn.
    const leaky = {
      ...RAW_TARGET,
      secrets: { secretAccessKey: "LEAKED-VALUE" },
      secret_sealed: "LEAKED-SEALED",
    };
    const api = stub({
      [LIST]: () => ({ body: answer({ targets: [leaky] }) }),
      [`PATCH ${API.ADMIN_BACKUP_TARGET(RAW_TARGET.id)}`]: () => ({
        body: { target: RAW_TARGET },
      }),
    });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    return { api, dialog };
  }

  it("shows where it ends and an empty field, never the value", async () => {
    const { dialog } = await openEdit();
    const input = within(dialog).getByLabelText(
      /^Secret access key/,
    ) as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(input.value).toBe("");
    expect(within(dialog).getByText(/Saved, ends in 1a2b/)).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("LEAKED");
  });

  it("is left out of the save when it was not retyped", async () => {
    const { api, dialog } = await openEdit();
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Renamed" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Save/ }));
    await waitFor(() =>
      expect(api.calls.some(([k]) => k.startsWith("PATCH"))).toBe(true),
    );
    const body = api.calls.find(([k]) => k.startsWith("PATCH"))?.[1] as {
      name: string;
      secrets: Record<string, string>;
    };
    expect(body.name).toBe("Renamed");
    expect(body.secrets).toEqual({});
  });

  it("does not name an ending for a provider with two secret fields", async () => {
    const azure = {
      ...RAW_TARGET,
      provider: "azure_blob",
      preset: null,
      config: { account: "vrbackups", container: "dumps" },
    };
    stub({ [LIST]: () => ({ body: answer({ targets: [azure] }) }) });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/ends in/)).toBeNull();
    expect(within(dialog).getAllByText(/Saved\. Leave it empty/)).toHaveLength(
      2,
    );
  });
});

describe("confirms", () => {
  it("asks before deleting a target and says remote files stay", async () => {
    const api = stub({
      [`DELETE ${API.ADMIN_BACKUP_TARGET(RAW_TARGET.id)}`]: () => ({
        body: { ok: true },
      }),
    });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(
      await screen.findByText(/Remote files stay where they are/),
    ).toBeTruthy();
    expect(api.calls.some(([k]) => k.startsWith("DELETE"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete target" }));
    await waitFor(() =>
      expect(api.calls.some(([k]) => k.startsWith("DELETE"))).toBe(true),
    );
  });

  it("asks before the private-network allowance is switched on", async () => {
    const api = stub({
      [`PATCH ${API.ADMIN_BACKUP_TARGET(RAW_TARGET.id)}`]: () => ({
        body: { target: RAW_TARGET },
      }),
    });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    const toggle = within(dialog).getByRole("switch", {
      name: /Allow private network addresses/,
    });
    fireEvent.click(toggle);
    expect(
      await screen.findByText(/connect to addresses on its own network/),
    ).toBeTruthy();
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(
      screen.getByRole("button", { name: "Allow private network" }),
    );
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true"),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: /Save/ }));
    await waitFor(() =>
      expect(api.calls.some(([k]) => k.startsWith("PATCH"))).toBe(true),
    );
    const body = api.calls.find(([k]) => k.startsWith("PATCH"))?.[1] as {
      allowPrivateNetwork: boolean;
    };
    expect(body.allowPrivateNetwork).toBe(true);
  });

  it("asks before fetching, then shows the restore command with a copy button", async () => {
    const api = stub({
      [OBJECTS]: () => ({ body: { objects: REMOTE } }),
      [`POST ${API.ADMIN_BACKUP_TARGET_FETCH(RAW_TARGET.id)}`]: () => ({
        body: {
          file: REMOTE[0].name,
          restoreCommand: `node scripts/restore-db.mjs --file=./backups/${REMOTE[0].name}`,
        },
      }),
    });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Backups" }));
    await screen.findByText(REMOTE[0].name);
    fireEvent.click(
      screen.getByRole("button", { name: "Fetch to this server" }),
    );
    expect(await screen.findByText(/The database is not touched/)).toBeTruthy();
    expect(api.calls.some(([k]) => k.startsWith("POST"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Fetch backup" }));
    expect(
      await screen.findByText(
        `node scripts/restore-db.mjs --file=./backups/${REMOTE[0].name}`,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    const sent = api.calls.find(([k]) => k.startsWith("POST"))?.[1];
    expect(sent).toEqual({ key: REMOTE[0].key });
  });

  it("falls back to the bare file name when the server names no command", async () => {
    stub({
      [OBJECTS]: () => ({ body: { objects: REMOTE } }),
      [`POST ${API.ADMIN_BACKUP_TARGET_FETCH(RAW_TARGET.id)}`]: () => ({
        body: { file: REMOTE[0].name },
      }),
    });
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Backups" }));
    await screen.findByText(REMOTE[0].name);
    fireEvent.click(
      screen.getByRole("button", { name: "Fetch to this server" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Fetch backup" }),
    );
    expect(
      await screen.findByText(
        `node scripts/restore-db.mjs --file=${REMOTE[0].name}`,
      ),
    ).toBeTruthy();
  });
});

describe("testing the form", () => {
  const FINGERPRINT = `SHA256:${"a".repeat(43)}`;

  async function openSftp() {
    const api = stub({
      [`POST ${API.ADMIN_BACKUP_TARGET_TEST}`]: () => ({
        body: {
          ok: false,
          error: `The server's host key is ${FINGERPRINT}. Check it against the server and save it as the host key fingerprint. Nothing is uploaded until it is saved.`,
        },
      }),
    });
    await renderPanel();
    const dialog = await openAddDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "SFTP" }));
    return { api, dialog };
  }

  it("shows the host key SFTP offered and pins it only when asked", async () => {
    const { api, dialog } = await openSftp();
    fireEvent.click(
      within(dialog).getByRole("button", { name: /Test this form/ }),
    );
    expect(await within(dialog).findByText(FINGERPRINT)).toBeTruthy();
    const hostKey = within(dialog).getByLabelText(
      /^Host key fingerprint/,
    ) as HTMLInputElement;
    expect(hostKey.value).toBe("");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Pin this host key" }),
    );
    expect(hostKey.value).toBe(FINGERPRINT);
    const test = api.calls.find(([k]) => k.startsWith("POST"))?.[1] as {
      provider: string;
      secrets: Record<string, string>;
    };
    expect(test.provider).toBe("sftp");
    expect(test.secrets).toEqual({});
  });

  it("will not save an SFTP target until a host key is pinned", async () => {
    const { dialog } = await openSftp();
    const type = (label: RegExp, value: string) =>
      fireEvent.change(within(dialog).getByLabelText(label), {
        target: { value },
      });
    type(/^Host \(required\)/, "backup.example.com");
    type(/^User name/, "vr");
    const save = within(dialog).getByRole("button", {
      name: "Add target",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    type(/^Host key fingerprint/, FINGERPRINT);
    expect(save.disabled).toBe(false);
  });
});
