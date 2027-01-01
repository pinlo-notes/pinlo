import { beforeEach, describe, expect, it, vi } from "vitest";

const listen = vi.hoisted(() => vi.fn(async () => () => undefined));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ getCurrentWebviewWindow: () => ({ label: "focus-2" }) }));

import * as host from "./tauri";

describe("a card dragged across screens", () => {
  beforeEach(() => listen.mockClear());

  // Without a target a window hears what was sent to any other, and every
  // screen saved a dropped card as its own.
  it("is heard by the one screen it is sent to", async () => {
    const tauri = Object.values(host).find((value) => typeof value === "object" && value !== null && "onBoardGhost" in value) as {
      onBoardGhost(handler: () => void): Promise<unknown>;
      onBoardCardArrived(handler: () => void): Promise<unknown>;
    };
    await tauri.onBoardGhost(() => undefined);
    await tauri.onBoardCardArrived(() => undefined);
    expect(listen).toHaveBeenCalledWith("pinlo://board-ghost", expect.any(Function), { target: "focus-2" });
    expect(listen).toHaveBeenCalledWith("pinlo://board-card-arrived", expect.any(Function), { target: "focus-2" });
  });
});
