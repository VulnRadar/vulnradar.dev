/** @vitest-environment jsdom */
/**
 * Clicking the logo or the Scanner link while /dashboard shows a failed scan
 * changed the URL and left the failure on screen. The page now puts itself
 * back on that click (app/dashboard/use-dashboard-link.ts).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  DASHBOARD_HOME_EVENT,
  useDashboardLink,
} from "@/app/dashboard/use-dashboard-link";

function Page({ onHome }: { onHome: () => void }) {
  useDashboardLink(onHome);
  return (
    <>
      <a href="/dashboard" onClick={(e) => e.preventDefault()}>
        <span>Logo</span>
      </a>
      <a href="/dashboard?scan=1" onClick={(e) => e.preventDefault()}>
        Result
      </a>
      <button>Scan</button>
    </>
  );
}

afterEach(cleanup);

it("runs for a plain click anywhere inside a /dashboard link, even one the router handled", () => {
  const onHome = vi.fn();
  render(<Page onHome={onHome} />);
  fireEvent.click(screen.getByText("Logo"));
  expect(onHome).toHaveBeenCalledTimes(1);
});

it("runs for the command palette, which navigates without a link", () => {
  const onHome = vi.fn();
  render(<Page onHome={onHome} />);
  window.dispatchEvent(new Event(DASHBOARD_HOME_EVENT));
  expect(onHome).toHaveBeenCalledTimes(1);
});

it("ignores a new-tab click, other links and buttons", () => {
  const onHome = vi.fn();
  render(<Page onHome={onHome} />);
  fireEvent.click(screen.getByText("Logo"), { ctrlKey: true });
  fireEvent.click(screen.getByText("Logo"), { metaKey: true });
  fireEvent.click(screen.getByText("Result"));
  fireEvent.click(screen.getByText("Scan"));
  expect(onHome).not.toHaveBeenCalled();
});

it("calls the latest callback and stops after unmount", () => {
  const first = vi.fn();
  const second = vi.fn();
  const view = render(<Page onHome={first} />);
  view.rerender(<Page onHome={second} />);
  fireEvent.click(screen.getByText("Logo"));
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
  view.unmount();
  document.body.innerHTML = '<a href="/dashboard">x</a>';
  fireEvent.click(screen.getByText("x"));
  expect(second).toHaveBeenCalledTimes(1);
});
