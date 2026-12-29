import { afterEach, describe, expect, it } from "vitest";

import { installContextMenuGuard, wantsTextMenu } from "./PageMenu";

/** The webview's own menu only where text is at stake. */
describe("the webview's own right-click menu", () => {
  let uninstall: (() => void) | null = null;
  afterEach(() => {
    uninstall?.();
    uninstall = null;
    document.body.innerHTML = "";
    window.getSelection()?.removeAllRanges();
  });

  const rightClick = (target: Element) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };

  it("stays in fields, for Cut, Copy and Paste", () => {
    document.body.innerHTML = `<input id="t" type="text"><textarea id="a"></textarea><div contenteditable="true"><p id="e">x</p></div>`;
    uninstall = installContextMenuGuard();
    for (const id of ["t", "a", "e"]) expect(rightClick(document.getElementById(id)!).defaultPrevented).toBe(false);
  });

  it("stays over selected text, for Copy, and only there", () => {
    document.body.innerHTML = `<p id="p">Some words to copy</p>`;
    const range = document.createRange();
    range.selectNodeContents(document.getElementById("p")!);
    // jsdom lays nothing out: the selection's one box, drawn here.
    range.getClientRects = () => [{ left: 10, right: 110, top: 10, bottom: 30 }] as unknown as DOMRectList;
    window.getSelection()!.addRange(range);
    expect(wantsTextMenu(new MouseEvent("contextmenu", { clientX: 50, clientY: 20 }))).toBe(true);
    // A word left selected elsewhere (a double-click) does not claim a right-click here.
    expect(wantsTextMenu(new MouseEvent("contextmenu", { clientX: 400, clientY: 300 }))).toBe(false);
  });

  it("is kept away everywhere else, buttons and checkboxes included", () => {
    document.body.innerHTML = `<div id="d"></div><button id="b">Go</button><input id="c" type="checkbox">`;
    uninstall = installContextMenuGuard();
    for (const id of ["d", "b", "c"]) expect(rightClick(document.getElementById(id)!).defaultPrevented).toBe(true);
  });
});
