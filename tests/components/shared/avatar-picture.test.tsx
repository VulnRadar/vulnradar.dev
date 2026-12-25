// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AvatarPicture } from "@/components/shared/avatar-picture";

afterEach(cleanup);

const picture = (src: string | null) => (
  <AvatarPicture
    src={src}
    alt="Ana"
    width={10}
    height={10}
    fallback={<span>A</span>}
  />
);

it("shows the fallback for no picture and for one that fails", () => {
  const { rerender } = render(picture(null));
  expect(screen.getByText("A")).toBeTruthy();
  rerender(picture("https://cdn.discordapp.com/avatars/1/old.png"));
  fireEvent.error(screen.getByAltText("Ana"));
  expect(screen.getByText("A")).toBeTruthy();
  // A new address gets its own try.
  rerender(picture("https://cdn.discordapp.com/avatars/1/new.png"));
  expect(screen.getByAltText("Ana")).toBeTruthy();
});
