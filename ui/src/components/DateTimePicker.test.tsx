import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import DateTimePicker, { DateTimeField } from "./DateTimePicker";

afterEach(cleanup);

// Thursday 29 October 2026, 2:00 pm.
const NOW = new Date(2026, 9, 29, 14, 0).getTime();
const label = (y: number, m: number, d: number) => new Date(y, m, d).toDateString();

describe("the date and time picker", () => {
  it("opens on the value's month, past days out of reach, today marked", () => {
    render(<DateTimePicker value={new Date(2026, 9, 30, 9, 30).getTime()} now={NOW} onSet={() => {}} />);
    expect(screen.getByRole("grid", { name: "October 2026" })).toBeTruthy();
    expect((screen.getByRole("gridcell", { name: label(2026, 9, 28) }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("gridcell", { name: label(2026, 9, 29) }).getAttribute("aria-current")).toBe("date");
    expect(screen.getByRole("gridcell", { name: label(2026, 9, 30) }).getAttribute("aria-selected")).toBe("true");
    expect((screen.getByRole("button", { name: "Previous month" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("moves the day with the keys, never into the past, and across months", () => {
    render(<DateTimePicker value={new Date(2026, 9, 30, 9, 30).getTime()} now={NOW} onSet={() => {}} />);
    const grid = screen.getByRole("grid");
    fireEvent.keyDown(grid, { key: "ArrowLeft" });
    fireEvent.keyDown(grid, { key: "ArrowLeft" });
    expect(screen.getByRole("gridcell", { name: label(2026, 9, 29) }).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(screen.getByRole("grid", { name: "November 2026" })).toBeTruthy();
    expect(document.activeElement?.getAttribute("aria-label")).toBe(label(2026, 10, 19));
    fireEvent.keyDown(grid, { key: "PageDown" });
    expect(screen.getByRole("grid", { name: "December 2026" })).toBeTruthy();
  });

  it("turns the time with the keys and the wheel, and says the choice before Set", () => {
    const onSet = vi.fn();
    render(<DateTimePicker value={new Date(2026, 9, 30, 9, 30).getTime()} now={NOW} onSet={onSet} />);
    const minute = screen.getByLabelText("Minute");
    fireEvent.keyDown(minute, { key: "ArrowUp" });
    expect((minute as HTMLInputElement).value).toBe("35");
    fireEvent.wheel(minute, { deltaY: 100 });
    expect((minute as HTMLInputElement).value).toBe("30");
    fireEvent.click(screen.getByRole("button", { name: "6 pm" }));
    expect(screen.getByText("Tomorrow, 6:00 pm")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    expect(onSet).toHaveBeenCalledWith(new Date(2026, 9, 30, 18, 0).getTime());
  });

  it("will not set a time that has passed", () => {
    const onSet = vi.fn();
    render(<DateTimePicker value={new Date(2026, 9, 29, 9, 0).getTime()} now={NOW} onSet={onSet} />);
    expect(screen.getByText("That time has passed")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Set" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("the closed field opens the picker in place, and Done gives the time back", () => {
    const onChange = vi.fn();
    render(<DateTimeField label="Reminder time" value={new Date(2026, 9, 30, 9, 30).getTime()} now={NOW} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Reminder time: Tomorrow, 9:30 am" }));
    fireEvent.click(screen.getByRole("gridcell", { name: label(2026, 9, 31) }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledWith(new Date(2026, 9, 31, 9, 30).getTime());
    expect(screen.queryByRole("grid")).toBeNull();
  });
});
