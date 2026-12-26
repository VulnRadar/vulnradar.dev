// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Intl } from "../../../_helpers/intl";
import { ContentManager } from "@/components/admin/features/content-manager";

const asked: URLSearchParams[] = [];

beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const params = new URL(url, "http://localhost").searchParams;
      asked.push(params);
      const hit = !params.get("search") || params.get("search") === "asri";
      return Response.json({
        hosts: hit
          ? [
              {
                host: "chandra-asri.example",
                danger_score: 0,
                last_scanned_at: "2026-08-27T00:00:00Z",
              },
            ]
          : [],
        shares: [],
        total: hit ? 120 : 0,
        totalPages: hit ? 5 : 1,
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ContentManager search", () => {
  it("asks the server from page 1, keeps the search on the other tab, and says when nothing matches", async () => {
    render(<ContentManager />, { wrapper: Intl });
    await screen.findAllByText("chandra-asri.example");
    fireEvent.click(screen.getAllByRole("button", { name: /page 3|^3$/i })[0]);
    await waitFor(() => expect(asked.at(-1)!.get("page")).toBe("3"));

    const box = screen.getByLabelText("Search hosts");
    fireEvent.change(box, { target: { value: " asri " } });
    await waitFor(() => expect(asked.at(-1)!.get("search")).toBe("asri"));
    expect(asked.at(-1)!.get("page")).toBe("1");

    fireEvent.click(screen.getByRole("button", { name: "Public Shares" }));
    await waitFor(() => expect(asked.at(-1)!.get("type")).toBe("shares"));
    expect(asked.at(-1)!.get("search")).toBe("asri");
    await screen.findByText("No matching shares");

    fireEvent.click(screen.getByRole("button", { name: "Hosts" }));
    fireEvent.change(await screen.findByLabelText("Search hosts"), {
      target: { value: "nothing" },
    });
    await screen.findByText('No host contains "nothing".');
  });
});
