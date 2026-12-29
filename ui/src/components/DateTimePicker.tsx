import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  QUICK_HOURS,
  addDays,
  addMonths,
  at,
  compareDays,
  dayOf,
  from12,
  localUses12Hour,
  localWeekStart,
  monthGrid,
  monthTitle,
  parseClockPart,
  quickLabel,
  sameDay,
  to12,
  weekdayHeads,
  type Day,
} from "../lib/datePicker";
import { reminderTime } from "../lib/when";
import { px } from "./overlay/formParts";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon } from "./overlay/icons";

/**
 * The date and time picker
 * ("Build it"), in place of Windows' own control,
 * whose colours and calendar were not the app's. Drawn on whatever panel holds
 * it, with the menu's rows, hairlines, ink and Set button: no new colours.
 *
 * A month of days (past days dimmed and out of reach, today ringed, the chosen
 * day filled with the Set button's colour), the time as two fields typed into
 * or turned with ↑ ↓ and the wheel (12- or 24-hour as Windows is set), five
 * quick times, and the whole choice in words before Set. Keys on the days:
 * arrows move the day, Page Up / Down the month, Home / End the week's ends.
 */
export default function DateTimePicker({
  value,
  now,
  onSet,
  setLabel = "Set",
  title,
  onBack,
}: {
  /** Where it opens: the reminder's time, or a sensible one. */
  value: number;
  now: number;
  onSet: (at: number) => void;
  setLabel?: string;
  /** A header row, with ‹ back when `onBack` is given (a page of a menu). */
  title?: string;
  onBack?: () => void;
}) {
  const twelve = useMemo(() => localUses12Hour(), []);
  const weekStart = useMemo(() => localWeekStart(), []);
  const today = dayOf(now);
  const start = new Date(value);
  const [day, setDay] = useState<Day>(() => dayOf(value));
  const [view, setView] = useState(() => ({ year: start.getFullYear(), month: start.getMonth() }));
  const [hours, setHours] = useState(start.getHours());
  const [minutes, setMinutes] = useState(start.getMinutes());
  const moment = at(day, hours, minutes);
  const valid = moment > now;
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  // Opened, the keys start on the chosen day.
  useEffect(() => {
    grid.current?.querySelector<HTMLElement>("[data-chosen]")?.focus({ preventScroll: true });
  }, []);

  // A day chosen by key takes the focus, in whichever month it fell.
  useLayoutEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>("[data-chosen]")?.focus();
  }, [day]);

  function choose(next: Day, byKey = false) {
    if (compareDays(next, today) < 0) next = today;
    setDay(next);
    setView({ year: next.year, month: next.month });
    moved.current = byKey;
  }

  function onGridKey(event: React.KeyboardEvent) {
    const moves: Record<string, () => Day> = {
      ArrowLeft: () => addDays(day, -1),
      ArrowRight: () => addDays(day, 1),
      ArrowUp: () => addDays(day, -7),
      ArrowDown: () => addDays(day, 7),
      PageUp: () => addMonths(day, -1),
      PageDown: () => addMonths(day, 1),
      Home: () => addDays(day, -((new Date(day.year, day.month, day.day).getDay() - weekStart + 7) % 7)),
      End: () => addDays(day, 6 - ((new Date(day.year, day.month, day.day).getDay() - weekStart + 7) % 7)),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    event.stopPropagation();
    choose(move(), true);
  }

  const set = () => {
    if (valid) onSet(moment);
  };

  const row = {
    height: px(42),
    gap: px(14),
    padding: `0 ${px(13)}`,
    borderRadius: px(8),
    fontSize: `max(14px, ${px(16)})`,
  };
  const iconBox = { display: "flex", width: px(17), height: px(17), flexShrink: 0 };
  const round = "outline-none hover:bg-[var(--color-overlay-button)] focus-visible:bg-[var(--color-overlay-button)]";
  const cells = monthGrid(view.year, view.month, weekStart);
  const firstOfView = { year: view.year, month: view.month, day: 1 };
  const canGoBack = compareDays(addDays(firstOfView, -1), today) >= 0;
  const clock = to12(hours);

  return (
    <div data-date-picker className="flex flex-col text-[var(--color-home-greeting)]" style={{ fontFamily: "var(--font-body)" }}>
      {title &&
        (onBack ? (
          <button type="button" role="menuitem" onClick={onBack} className={`flex w-full items-center text-left ${round}`} style={row}>
            <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
              <ChevronLeftIcon size="100%" />
            </span>
            <span className="flex-1 font-semibold">{title}</span>
          </button>
        ) : (
          <p className="flex items-center font-semibold" style={{ ...row, height: px(36) }}>
            {title}
          </p>
        ))}
      {title && <div aria-hidden="true" className="bg-[var(--color-overlay-line)]" style={{ height: 1, margin: `${px(4)} ${px(6)}` }} />}

      <div style={{ padding: `${px(6)} ${px(6)} ${px(4)}` }}>
        <div className="flex items-center justify-between" style={{ height: px(36), padding: `0 ${px(2)} 0 ${px(8)}` }}>
          <b aria-live="polite" style={{ fontFamily: "var(--font-display)", fontWeight: 600, fontSize: `max(15px, ${px(17)})` }}>
            {monthTitle(view.year, view.month)}
          </b>
          <span className="flex" style={{ gap: px(4) }}>
            {(
              [
                [-1, "Previous month", <ChevronLeftIcon key="p" size={px(16)} />],
                [1, "Next month", <ChevronRightIcon key="n" size={px(16)} />],
              ] as const
            ).map(([step, label, icon]) => (
              <button
                key={label}
                type="button"
                aria-label={label}
                disabled={step < 0 && !canGoBack}
                onClick={() => setView(({ year, month }) => {
                  const next = addMonths({ year, month, day: 1 }, step);
                  return { year: next.year, month: next.month };
                })}
                className={`grid place-items-center text-[var(--color-overlay-icon)] disabled:opacity-35 ${round}`}
                style={{ width: px(30), height: px(30), borderRadius: px(8) }}
              >
                {icon}
              </button>
            ))}
          </span>
        </div>

        <div
          ref={grid}
          role="grid"
          aria-label={monthTitle(view.year, view.month)}
          onKeyDown={onGridKey}
          className="grid"
          style={{ gridTemplateColumns: "repeat(7, 1fr)", gap: 2, marginTop: px(4) }}
        >
          {weekdayHeads(weekStart).map((head) => (
            <span
              key={head}
              role="columnheader"
              className="text-center text-[var(--color-ink-muted)]"
              style={{ fontSize: `max(11px, ${px(12)})`, fontWeight: 700, letterSpacing: "0.06em", lineHeight: px(24) }}
            >
              {head}
            </span>
          ))}
          {cells.map(({ day: cell, inMonth }) => {
            const past = compareDays(cell, today) < 0;
            const chosen = sameDay(cell, day);
            const isToday = sameDay(cell, today);
            return (
              <button
                key={`${cell.year}-${cell.month}-${cell.day}`}
                type="button"
                role="gridcell"
                aria-selected={chosen}
                aria-current={isToday ? "date" : undefined}
                aria-label={new Date(cell.year, cell.month, cell.day).toDateString()}
                data-chosen={chosen || undefined}
                tabIndex={chosen ? 0 : -1}
                disabled={past}
                onClick={() => choose(cell)}
                className={`grid place-items-center ${
                  chosen
                    ? "bg-[var(--color-overlay-primary)] font-bold text-[var(--color-overlay-primary-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-home-greeting)]"
                    : `${round} ${inMonth && !past ? "" : "text-[var(--color-ink-muted)]"}`
                } ${past ? "opacity-55" : ""}`}
                style={{
                  height: px(34),
                  borderRadius: px(9),
                  fontSize: `max(13px, ${px(15)})`,
                  boxShadow: isToday && !chosen ? "inset 0 0 0 1.5px var(--color-ink-muted)" : undefined,
                }}
              >
                {cell.day}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center" style={{ gap: px(8), padding: `${px(8)} ${px(6)} ${px(4)}` }}>
        <div
          role="group"
          aria-label="Time"
          className="flex items-center border border-[var(--color-overlay-line)]"
          style={{ height: px(38), borderRadius: px(9), padding: `0 ${px(4)}`, fontWeight: 600, fontSize: `max(15px, ${px(17)})` }}
        >
          <ClockPart
            label="Hour"
            value={twelve ? clock.hour : hours}
            min={twelve ? 1 : 0}
            max={twelve ? 12 : 23}
            step={1}
            onChange={(next) => setHours(twelve ? from12(next, clock.pm) : next)}
            onEnter={set}
          />
          <span aria-hidden="true">:</span>
          <ClockPart label="Minute" value={minutes} min={0} max={59} step={5} onChange={setMinutes} onEnter={set} />
        </div>
        {twelve && (
          <div
            role="radiogroup"
            aria-label="Morning or afternoon"
            className="flex overflow-hidden border border-[var(--color-overlay-line)]"
            style={{ height: px(38), borderRadius: px(9) }}
          >
            {(["am", "pm"] as const).map((half) => {
              const on = (half === "pm") === clock.pm;
              return (
                <button
                  key={half}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setHours(from12(clock.hour, half === "pm"))}
                  className={`grid place-items-center font-semibold outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-overlay-primary)] ${
                    on ? "bg-[var(--color-overlay-button)]" : "text-[var(--color-ink-muted)] hover:bg-[var(--color-overlay-button)]"
                  }`}
                  style={{ padding: `0 ${px(10)}`, fontSize: `max(13px, ${px(14)})` }}
                >
                  {half.toUpperCase()}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div role="group" aria-label="Quick times" className="flex" style={{ gap: px(5), padding: `${px(6)} ${px(6)} ${px(2)}` }}>
        {QUICK_HOURS.map((hour) => {
          const on = hours === hour && minutes === 0;
          return (
            <button
              key={hour}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setHours(hour);
                setMinutes(0);
              }}
              className={`grid min-w-0 flex-1 place-items-center whitespace-nowrap rounded-full border outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-overlay-primary)] ${
                on ? "border-[var(--color-overlay-primary)] bg-[var(--color-overlay-button)]" : "border-[var(--color-overlay-line)] hover:bg-[var(--color-overlay-button)]"
              }`}
              style={{ height: px(28), padding: `0 ${px(4)}`, fontSize: `max(12px, ${px(13.5)})` }}
            >
              {quickLabel(hour, twelve)}
            </button>
          );
        })}
      </div>

      <div className="flex items-center" style={{ gap: px(8), padding: `${px(10)} ${px(6)} ${px(4)}` }}>
        <span aria-live="polite" className="flex-1 text-[var(--color-ink-muted)]" style={{ fontSize: `max(12px, ${px(14)})` }}>
          {valid ? reminderTime(moment, now) : "That time has passed"}
        </span>
        <button
          type="button"
          disabled={!valid}
          onClick={set}
          className="shrink-0 bg-[var(--color-overlay-primary)] font-bold text-[var(--color-overlay-primary-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-home-greeting)] disabled:opacity-50"
          style={{ height: px(36), padding: `0 ${px(16)}`, borderRadius: px(8), fontSize: `max(13px, ${px(15)})` }}
        >
          {setLabel}
        </button>
      </div>
    </div>
  );
}

/** An hour or a minute: typed, or turned with ↑ ↓ and the wheel; Enter sets. */
function ClockPart({
  label,
  value,
  min,
  max,
  step,
  onChange,
  onEnter,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  onEnter: () => void;
}) {
  const show = (n: number) => String(n).padStart(2, "0");
  const [text, setText] = useState(show(value));
  const [typing, setTyping] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const latest = useRef<(direction: 1 | -1) => void>(() => {});

  const turn = (direction: 1 | -1) => {
    // Minutes turn to the next whole five; hours by one, round the clock.
    const span = max - min + 1;
    const next = step > 1 ? (direction > 0 ? Math.floor(value / step) * step + step : Math.ceil(value / step) * step - step) : value + direction;
    onChange(((((next - min) % span) + span) % span) + min);
    setTyping(false);
  };
  useEffect(() => {
    latest.current = turn;
  });

  // Not React's onWheel, which is passive and cannot keep the panel still.
  useEffect(() => {
    const input = field.current;
    if (!input) return;
    const listener = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      latest.current(event.deltaY < 0 ? 1 : -1);
    };
    input.addEventListener("wheel", listener, { passive: false });
    return () => input.removeEventListener("wheel", listener);
  }, []);

  return (
    <input
      ref={field}
      aria-label={label}
      role="spinbutton"
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      inputMode="numeric"
      maxLength={2}
      value={typing ? text : show(value)}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        setTyping(true);
        setText(event.target.value);
        const typed = parseClockPart(event.target.value, min, max);
        if (typed !== null) onChange(typed);
      }}
      onBlur={() => setTyping(false)}
      onKeyDown={(event) => {
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          event.stopPropagation();
          turn(event.key === "ArrowUp" ? 1 : -1);
        } else if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          onEnter();
        }
      }}
      className="bg-transparent text-center outline-none focus:bg-[var(--color-overlay-button)]"
      // Two digits plus the padding (the width includes it), at any scale.
      style={{
        width: `calc(2.3ch + ${px(8)})`,
        padding: `${px(2)} ${px(4)}`,
        borderRadius: px(6),
        font: "inherit",
        fontVariantNumeric: "tabular-nums",
      }}
    />
  );
}

/**
 * The closed field, where a form holds a time (Details' reminder,
 * Reschedule): the time in words, and the picker opening under it, in place,
 * with Done.
 */
export function DateTimeField({ value, now, onChange, label }: { value: number; now: number; onChange: (at: number) => void; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col" style={{ gap: px(6) }}>
      <button
        type="button"
        aria-label={`${label}: ${reminderTime(value, now)}`}
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        className="flex items-center border border-[var(--color-overlay-line)] text-left text-[var(--color-home-greeting)] outline-none hover:bg-[var(--color-overlay-button)] focus-visible:border-[var(--color-overlay-primary)]"
        style={{ height: px(40), gap: px(10), padding: `0 ${px(12)}`, borderRadius: px(9), fontSize: `max(13px, ${px(15)})` }}
      >
        <span className="text-[var(--color-overlay-icon)]" style={{ display: "flex" }}>
          <ClockIcon size={px(16)} />
        </span>
        <span className="min-w-0 flex-1 truncate">{reminderTime(value, now)}</span>
        <span className="text-[var(--color-overlay-icon)]" style={{ display: "flex", transform: open ? "rotate(180deg)" : undefined }}>
          <ChevronDownIcon size={px(16)} />
        </span>
      </button>
      {open && (
        <div className="border border-[var(--color-overlay-line)]" style={{ borderRadius: px(11), padding: px(4) }}>
          <DateTimePicker
            value={value}
            now={now}
            setLabel="Done"
            onSet={(next) => {
              onChange(next);
              setOpen(false);
            }}
          />
        </div>
      )}
    </div>
  );
}
