import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PageBoundary from "./PageBoundary";

let broken = true;
function Page() {
  if (broken) throw new Error("Cannot read properties of undefined (reading 'title')");
  return <p>The page itself</p>;
}

describe("PageBoundary", () => {
  beforeEach(() => {
    broken = true;
    // React logs the caught error; the boundary logs it once more on purpose.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows the problem in the page's place, not a blank window", () => {
    render(
      <>
        <nav>Tabs still here</nav>
        <PageBoundary what="Your Notes" onHome={() => {}}>
          <Page />
        </PageBoundary>
      </>,
    );
    const panel = screen.getByRole("alert");
    expect(panel.textContent).toContain("This page hit a problem.");
    expect(panel.textContent).toContain("Your notes are safe. Pinlo saves them as you write.");
    expect(panel.textContent).toContain("reading 'title'");
    expect(screen.getByText("Tabs still here")).toBeTruthy();
  });

  it("Try again draws the page again", () => {
    render(
      <PageBoundary what="Settings" onHome={() => {}}>
        <Page />
      </PageBoundary>,
    );
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("The page itself")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Go to Home goes home", () => {
    const onHome = vi.fn();
    render(
      <PageBoundary what="Your Notes" onHome={onHome}>
        <Page />
      </PageBoundary>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Go to Home" }));
    expect(onHome).toHaveBeenCalledOnce();
  });

  it("offers only Try again where there is no Home to go to (the focus, paper and New note windows)", () => {
    render(
      <PageBoundary what="The board">
        <Page />
      </PageBoundary>,
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Go to Home" })).toBeNull();
  });
});
