import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useStageScale } from "../lib/stage";
import { px } from "./overlay/formParts";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from "./overlay/icons";

export interface PageMenuItem {
  label: string;
  icon?: React.ReactNode;
  /** The key the page itself answers to, drawn at the right. */
  hint?: string;
  /** One of a set (a view, a sort): the current one is ticked. */
  checked?: boolean;
  /** Runs it; the menu closes first. */
  run?: () => void;
  /** Or a page of the menu to step into (Sort by…), as the card menu's Remind me… is. */
  page?: PageMenuItem[];
}

/**
 * The right-click menu on a page's empty space,
 * in place of the webview's own (Back, Refresh, Print…): what that page does,
 * not what one note does. Drawn as the card's menu is (NoteContextMenu): the
 * same panel, 42px rows and hairlines between `groups`, the key at the right.
 * A role="menu": arrows move, Enter runs, Esc steps back out of a page or
 * closes, and a click elsewhere closes.
 */
export default function PageMenu({
  label,
  x,
  y,
  groups,
  onClose,
}: {
  label: string;
  x: number;
  y: number;
  groups: PageMenuItem[][];
  onClose: () => void;
}) {
  const k = useStageScale();
  const menu = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<PageMenuItem | null>(null);
  const [place, setPlace] = useState({ left: x, top: y });

  // Keep the whole menu on screen: flip left/up when it would run off.
  useLayoutEffect(() => {
    const box = menu.current?.getBoundingClientRect();
    if (!box) return;
    setPlace({
      left: x + box.width > window.innerWidth - 8 ? Math.max(8, x - box.width) : x,
      top: y + box.height > window.innerHeight - 8 ? Math.max(8, y - box.height) : y,
    });
  }, [x, y, page]);

  useEffect(() => {
    menu.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
  }, [page]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (page) setPage(null);
        else onClose();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const rows = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
        const at = rows.indexOf(document.activeElement as HTMLElement);
        const next = (at + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length;
        rows[next]?.focus();
        return;
      }
      if (event.key === "ArrowLeft" && page) {
        event.preventDefault();
        setPage(null);
        return;
      }
      // The page's own keys wait until the menu is gone.
      if (!event.ctrlKey && !event.altKey && !event.metaKey && event.key.length === 1) event.stopPropagation();
    }
    function onPointerDown(event: PointerEvent) {
      if (!menu.current?.contains(event.target as Node)) onClose();
    }
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  });

  const rowStyle = {
    height: px(42),
    gap: px(14),
    padding: `0 ${px(13)}`,
    borderRadius: px(8),
    fontSize: `max(14px, ${px(16)})`,
  };
  const rowClass =
    "flex w-full items-center whitespace-nowrap text-left text-[var(--color-home-greeting)] outline-none hover:bg-[var(--color-overlay-button)] focus-visible:bg-[var(--color-overlay-button)]";
  const iconBox = { display: "flex", width: px(17), height: px(17), flexShrink: 0 };
  const rule = (key: string) => (
    <div key={key} aria-hidden="true" className="bg-[var(--color-overlay-line)]" style={{ height: 1, margin: `${px(4)} ${px(6)}` }} />
  );

  const row = (item: PageMenuItem) => (
    <button
      key={item.label}
      type="button"
      role={item.checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={item.checked}
      aria-haspopup={item.page ? "menu" : undefined}
      aria-keyshortcuts={item.hint}
      onClick={() => {
        if (item.page) {
          setPage(item);
          return;
        }
        onClose();
        item.run?.();
      }}
      className={rowClass}
      style={rowStyle}
    >
      <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
        {item.icon}
      </span>
      <span className="flex-1">{item.label}</span>
      {item.checked && <CheckIcon size={px(16)} />}
      {item.hint && (
        <span className="text-[var(--color-ink-muted)]" style={{ fontSize: `max(11px, ${px(13.6)})` }}>
          {item.hint}
        </span>
      )}
      {item.page && (
        <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
          <ChevronRightIcon size="100%" />
        </span>
      )}
    </button>
  );

  return createPortal(
    <div
      ref={menu}
      role="menu"
      aria-label={page ? page.label.replace(/…$/, "") : label}
      className="fixed z-[60] border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]"
      style={{
        ["--k" as string]: k,
        left: place.left,
        top: place.top,
        width: px(280),
        padding: px(8),
        borderRadius: px(13),
        fontFamily: "var(--font-body)",
        boxShadow: "0 24px 60px -20px rgb(0 0 0 / 0.55)",
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {page ? (
        <>
          <button type="button" role="menuitem" onClick={() => setPage(null)} className={rowClass} style={rowStyle}>
            <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
              <ChevronLeftIcon size="100%" />
            </span>
            <span className="flex-1 font-semibold">{page.label.replace(/…$/, "")}</span>
          </button>
          {rule("back")}
          {page.page?.map(row)}
        </>
      ) : (
        groups.filter((group) => group.length > 0).flatMap((group, i) => [...(i > 0 ? [rule(`rule-${i}`)] : []), ...group.map(row)])
      )}
    </div>,
    document.body,
  );
}

/**
 * Whether a right-click should get the webview's own menu: in a field, where
 * Cut, Copy and Paste live, and over selected text, for Copy. Anywhere else
 * that menu's Back, Refresh and Print have nothing to do with Pinlo.
 */
export function wantsTextMenu(event: MouseEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('textarea, [contenteditable=""], [contenteditable="true"], .cm-editor')) return true;
  const input = target?.closest("input");
  if (input && !["button", "checkbox", "radio", "range", "color", "submit", "reset", "file", "image"].includes(input.type)) return true;
  // Only over the selection itself: a word a double-click left selected
  // elsewhere would otherwise hand every later right-click to that menu.
  const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
  if (!selection || selection.isCollapsed || selection.toString().trim() === "") return false;
  for (let i = 0; i < selection.rangeCount; i++) {
    for (const box of selection.getRangeAt(i).getClientRects()) {
      if (event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom) return true;
    }
  }
  return false;
}

/** Keeps the webview's own menu away wherever a page or a card has drawn none and no text is at stake. */
export function installContextMenuGuard(): () => void {
  const guard = (event: MouseEvent) => {
    if (!event.defaultPrevented && !wantsTextMenu(event)) event.preventDefault();
  };
  window.addEventListener("contextmenu", guard);
  return () => window.removeEventListener("contextmenu", guard);
}
