import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import {
  addItemAt,
  depthOf,
  indentItem,
  insertAfter,
  MAX_DEPTH,
  moveBlock,
  outdentItem,
  removeNested,
  renameItem,
  toggleItem,
} from "../../lib/checklist";
import { paperInk, paperInkAt } from "../../lib/colors";
import type { ChecklistItem } from "../../types";
import ShortcutHint, { useFocusWithin } from "../ShortcutHint";
import { ChevronDownIcon, ChevronUpIcon, CloseIcon, PlusBoxIcon, PlusIcon } from "./icons";

const px = (n: number) => `calc(${n}px * var(--k, 1))`;

/** How far each nesting level steps in (artboard px). */
export const NEST_STEP = 28;

/**
 * The checklist on paper: existing items as editable rows (tick,
 * rename in place, reorder, remove), then an "add" line. Colours are the
 * paper's own ink steps (lib/colors.ts INK_STEPS).
 *
 * Nesting (checklists inside checklist items,
 * fast to type):
 *
 *   Tab / Shift+Tab   nest under the item above / lift a level — on a row
 *                     (it takes its children with it) or on the add line
 *                     (sets the level the next item is added at)
 *   Enter on a row    a new item straight below it, focused
 *   Backspace         on an empty row removes it and returns to the row above
 *
 * Where Tab can do nothing (top row, already as deep as allowed) it is left
 * alone, so keyboard focus can still leave the list.
 */
export default function ChecklistField({
  items,
  paper,
  onChange,
  addLabel = "Add an item",
  boxedPlus = false,
}: {
  items: ChecklistItem[];
  paper: string;
  onChange: (items: ChecklistItem[]) => void;
  addLabel?: string;
  /** The Add form draws a boxed +; the Edit form a bare one. */
  boxedPlus?: boolean;
}) {
  const [text, setText] = useState("");
  const [addDepth, setAddDepth] = useState(0);
  // Where focus goes once the list the last keystroke produced has rendered.
  const focusNext = useRef<string | null>(null);
  const rows = useRef(new Map<string, HTMLInputElement>());
  const addField = useRef<HTMLInputElement>(null);
  const [focused, focusProps] = useFocusWithin();
  const ink = {
    title: paperInk(paper),
    body: paperInkAt(paper, "body"),
    label: paperInkAt(paper, "label"),
    placeholder: paperInkAt(paper, "placeholder"),
    rule: paperInkAt(paper, "rule"),
  };
  const lastDepth = items.length === 0 ? -1 : depthOf(items[items.length - 1]);
  const addMax = Math.min(lastDepth + 1, MAX_DEPTH);
  const pendingDepth = Math.min(addDepth, addMax);

  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    const field = target === "add" ? addField.current : rows.current.get(target);
    field?.focus();
    if (field && target !== "add") field.setSelectionRange(field.value.length, field.value.length);
  }, [items]);

  function focusAfter(target: string) {
    focusNext.current = target;
  }

  function onRowKey(event: ReactKeyboardEvent<HTMLInputElement>, item: ChecklistItem, index: number) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Tab") {
      const next = event.shiftKey ? outdentItem(items, item.id) : indentItem(items, item.id);
      if (next === items) return;
      event.preventDefault();
      onChange(next);
    } else if (event.key === "Enter") {
      event.preventDefault();
      // The form's own Enter handling (save, open) must not also see this one.
      event.stopPropagation();
      const inserted = insertAfter(items, item.id);
      if (!inserted) return;
      onChange(inserted.items);
      focusAfter(inserted.id);
    } else if (event.key === "Backspace" && item.text === "") {
      event.preventDefault();
      onChange(removeNested(items, item.id));
      focusAfter(index > 0 ? items[index - 1]!.id : "add");
    }
  }

  function onAddKey(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Tab") {
      const next = event.shiftKey ? pendingDepth - 1 : pendingDepth + 1;
      if (next < 0 || next > addMax) return;
      event.preventDefault();
      setAddDepth(next);
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      const next = addItemAt(items, text, pendingDepth);
      if (next !== items) onChange(next);
      setText("");
    }
  }

  return (
    <div
      data-checklist-field
      {...focusProps}
      className="flex flex-col"
      style={{ ["--check-ink" as string]: ink.title, ["--paper" as string]: paper }}
    >
      {items.map((item, index) => (
        <div
          key={item.id}
          className="group relative flex items-center"
          style={{ gap: px(15), minHeight: px(42.4), paddingLeft: px(NEST_STEP * depthOf(item)) }}
        >
          {depthOf(item) > 0 && (
            <span
              aria-hidden="true"
              className="absolute top-0 bottom-0"
              style={{ left: px(NEST_STEP * depthOf(item) - NEST_STEP / 2 - 5), borderLeft: `1px solid ${ink.rule}` }}
            />
          )}
          <input
            type="checkbox"
            checked={item.done}
            onChange={() => onChange(toggleItem(items, item.id))}
            aria-label={`Done: ${item.text || "untitled item"}`}
            className="pinlo-paper-check shrink-0"
            style={{ width: px(19), height: px(19) }}
          />
          <input
            ref={(element) => {
              if (element) rows.current.set(item.id, element);
              else rows.current.delete(item.id);
            }}
            value={item.text}
            onChange={(event) => onChange(renameItem(items, item.id, event.target.value))}
            onKeyDown={(event) => onRowKey(event, item, index)}
            aria-label="Checklist item"
            aria-level={depthOf(item) + 1}
            className={`pinlo-composer-field min-w-0 flex-1 bg-transparent ${item.done ? "line-through" : ""}`}
            style={{
              color: item.done ? ink.label : ink.body,
              fontFamily: "var(--font-body)",
              fontSize: `max(14px, ${px(17.6)})`,
            }}
          />
          {/*
           * Reorder, kept from U1's checklist editor. The references draw only
           * the ✕, so the arrows stay out of sight until the row is hovered or
           * one of its controls has focus. An item moves with its children.
           */}
          <span className="flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
            <button
              type="button"
              onClick={() => onChange(moveBlock(items, item.id, -1))}
              aria-label={`Move ${item.text || "item"} up`}
              className="flex items-center justify-center rounded-md transition hover:bg-black/10"
              style={{ width: px(24), height: px(26), color: ink.label }}
            >
              <ChevronUpIcon size={px(15)} />
            </button>
            <button
              type="button"
              onClick={() => onChange(moveBlock(items, item.id, 1))}
              aria-label={`Move ${item.text || "item"} down`}
              className="flex items-center justify-center rounded-md transition hover:bg-black/10"
              style={{ width: px(24), height: px(26), color: ink.label }}
            >
              <ChevronDownIcon size={px(15)} />
            </button>
          </span>
          <button
            type="button"
            onClick={() => onChange(removeNested(items, item.id))}
            aria-label={`Remove ${item.text || "item"}`}
            className="flex shrink-0 items-center justify-center rounded-md opacity-70 transition hover:bg-black/10 hover:opacity-100"
            style={{ width: px(26), height: px(26), color: ink.label }}
          >
            <CloseIcon size={px(15)} />
          </button>
        </div>
      ))}

      <label
        className="flex items-center"
        style={{ gap: px(13), minHeight: px(40), color: ink.placeholder, paddingLeft: px(NEST_STEP * pendingDepth) }}
      >
        {boxedPlus ? <PlusBoxIcon size={px(21)} /> : <PlusIcon size={px(19)} />}
        <input
          ref={addField}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onAddKey}
          placeholder={addLabel}
          aria-label="Add a checklist item"
          data-contrast-accepted="placeholder step 45% by design"
          className="pinlo-composer-field min-w-0 flex-1 bg-transparent placeholder:text-[var(--composer-placeholder)]"
          style={{
            color: ink.body,
            fontFamily: "var(--font-body)",
            fontSize: `max(13px, ${px(16.65)})`,
            ["--composer-placeholder" as string]: ink.placeholder,
          }}
        />
        {/*
         * The shared corner hint (components/ShortcutHint), at the end of the
         * add line while the checklist has focus; it keeps its room when hidden.
         */}
        <ShortcutHint
          show={focused}
          keys={items.length > 0 ? ["Enter to add", "Tab to nest"] : ["Enter to add"]}
          ink={ink.label}
        />
      </label>
    </div>
  );
}
