import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { stageScale } from "../../lib/stage";
import TicketPopover from "./TicketPopover";

afterEach(cleanup);

function resize(width: number, height: number) {
  act(() => {
    Object.assign(window, { innerWidth: width, innerHeight: height });
    window.dispatchEvent(new Event("resize"));
  });
}

const anchor = { left: 100, right: 160, top: 100, bottom: 130, width: 60, height: 30, x: 100, y: 100, toJSON: () => ({}) } as DOMRect;

/**
 * The panel is portalled to <body>, outside Home's `--k` wrapper, so its
 * `px()` lengths fell back to k = 1 and it drew at full artboard size in any
 * window. It carries its own `--k` now.
 */
describe("TicketPopover scale", () => {
  it("carries the stage scale of the window, and follows a resize", () => {
    resize(1000, 600);
    render(
      <TicketPopover anchor={anchor} width={478} label="Alert" onClose={() => {}}>
        <button type="button">x</button>
      </TicketPopover>,
    );
    const panel = screen.getByRole("dialog", { name: "Alert" });
    expect(panel.style.getPropertyValue("--k")).toBe(String(stageScale(1000, 600)));
    resize(1920, 1080);
    expect(panel.style.getPropertyValue("--k")).toBe("1");
  });

  it("never grows taller than the window", () => {
    resize(900, 500);
    render(
      <TicketPopover anchor={anchor} width={478} label="Alert" onClose={() => {}}>
        <button type="button">x</button>
      </TicketPopover>,
    );
    const panel = screen.getByRole("dialog", { name: "Alert" });
    expect(panel.style.maxHeight).toBe("calc(100vh - 24px)");
    expect(panel.style.overflowY).toBe("auto");
  });
});
