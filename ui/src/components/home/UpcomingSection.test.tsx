import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useReminders } from "../../store/reminders";
import type { Note, Reminder } from "../../types";
import UpcomingSection from "./UpcomingSection";

const NOW = Date.now();
const MIN = 60_000;

const note = { id: "n", title: "Flat viewing", body_md: "Call the plumber", checklist: [], color: "#9FB5C4", trashed_at: null } as unknown as Note;

function reminder(over: Partial<Reminder>): Reminder {
  return {
    id: "r",
    note_id: "n",
    kind: "clock",
    fire_at: NOW + 60 * MIN,
    dtstart: NOW + 60 * MIN,
    rrule: null,
    snooze_until: null,
    state: "pending",
    alert: "alarm",
    sound: "chime",
    snooze_minutes: 10,
    ringing_since: null,
    missed_at: null,
    ...over,
  };
}

const actions = {
  dismiss: vi.fn(async () => null),
  snoozeFor: vi.fn(async () => null),
  ringNow: vi.fn(async () => null),
  reschedule: vi.fn(async () => null),
  setAlert: vi.fn(async () => null),
};
const host = {
  getNote: async () => note,
  previewSound: vi.fn(async () => undefined),
  stopSound: vi.fn(async () => undefined),
  setSetting: vi.fn(async () => undefined),
  canChooseSoundFile: true,
  importSound: vi.fn(async () => "C:/Pinlo/sounds/wake.mp3"),
  getSetting: async () => null,
  soundBytes: async () => new ArrayBuffer(0),
  saveSound: async () => "",
  discardSound: async () => undefined,
  pickOpenFile: vi.fn(async () => "C:/Music/wake.mp3"),
};

beforeEach(() => {
  __setPlatform(host as unknown as PinloPlatform);
  host.previewSound.mockClear();
  host.setSetting.mockClear();
  for (const fn of Object.values(actions)) fn.mockClear();
  useReminders.setState({
    ...actions,
    upcoming: [
      reminder({ id: "ringing", fire_at: NOW - MIN, ringing_since: NOW - MIN }),
      reminder({ id: "snoozed", state: "snoozed", snooze_until: NOW + 8 * MIN }),
      reminder({ id: "missed", state: "completed", missed_at: NOW - 30 * MIN }),
      reminder({ id: "notif", alert: "notification", fire_at: NOW + 90 * MIN }),
      reminder({ id: "next", fire_at: NOW + 42 * MIN }),
    ],
  } as never);
});

afterEach(() => {
  cleanup();
  __setPlatform(null);
});

async function card(state: string) {
  await screen.findAllByRole("button", { name: "Open Flat viewing" });
  const found = document.querySelector<HTMLElement>(`article[data-state="${state}"]`);
  if (!found) throw new Error(`no ${state} card`);
  return within(found);
}

describe("Upcoming Reminders", () => {
  it("draws every state as its own card", async () => {
    render(<UpcomingSection onSeeAll={() => {}} />);
    await card("ringing");
    const states = [...document.querySelectorAll("article[data-state]")].map((a) => a.getAttribute("data-state"));
    expect(states.sort()).toEqual(["missed", "next", "notification", "ringing", "snoozed"]);
  });

  it("a ringing card snoozes for its own length and dismisses", async () => {
    render(<UpcomingSection onSeeAll={() => {}} />);
    const ringing = await card("ringing");
    expect(ringing.getByText("Ringing now")).toBeTruthy();
    fireEvent.click(ringing.getByRole("button", { name: "Snooze 10 min" }));
    expect(actions.snoozeFor).toHaveBeenCalledWith("ringing");
    fireEvent.click(ringing.getByRole("button", { name: "Dismiss" }));
    expect(actions.dismiss).toHaveBeenCalledWith("ringing");
  });

  it("a snoozed card says when it rings again, and Ring now rings it", async () => {
    render(<UpcomingSection onSeeAll={() => {}} />);
    const snoozed = await card("snoozed");
    expect(snoozed.getByText(/rings again in 8 min/)).toBeTruthy();
    fireEvent.click(snoozed.getByRole("button", { name: "Ring now" }));
    expect(actions.ringNow).toHaveBeenCalledWith("snoozed");
  });

  it("next up counts down in bold; notification only shows no sound", async () => {
    render(<UpcomingSection onSeeAll={() => {}} />);
    expect((await card("next")).getByText("in 42 min")).toBeTruthy();
    expect((await card("notification")).getByText("Notification")).toBeTruthy();
  });

  it("a missed card reschedules from the popover's quick picks", async () => {
    render(<UpcomingSection onSeeAll={() => {}} />);
    const missed = await card("missed");
    expect(missed.getByText("Missed")).toBeTruthy();
    fireEvent.click(missed.getByRole("button", { name: "Reschedule…" }));
    const popover = await screen.findByRole("dialog", { name: "Reschedule" });
    fireEvent.click(within(popover).getByRole("button", { name: /In 1 hour/ }));
    expect(actions.reschedule).toHaveBeenCalledWith("missed", expect.any(Number));
    expect(screen.queryByRole("dialog", { name: "Reschedule" })).toBeNull();
  });

  it("groups by day with a count", async () => {
    render(<UpcomingSection onSeeAll={() => {}} />);
    await card("ringing");
    expect(screen.getAllByRole("group").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("group")[0]!.getAttribute("aria-label")).toMatch(/^(TODAY|YESTERDAY|TOMORROW|\w{3} \d+ \w{3}), \d$/);
  });

  it("the sound chip opens Alert; nothing is written until Done", async () => {
    render(<UpcomingSection onSeeAll={() => {}} />);
    const next = await card("next");
    fireEvent.click(next.getByRole("button", { name: /Alert: Chime/ }));
    const popover = await screen.findByRole("dialog", { name: "Alert" });
    const inside = within(popover);

    fireEvent.click(inside.getByRole("radio", { name: "Bell" }));
    fireEvent.click(inside.getByRole("button", { name: "Play Bell" }));
    await vi.waitFor(() => expect(host.previewSound).toHaveBeenCalledWith("bell"));
    fireEvent.change(inside.getByLabelText("Snooze length"), { target: { value: "5" } });
    expect(actions.setAlert).not.toHaveBeenCalled();

    fireEvent.click(inside.getByRole("button", { name: "Make this the default" }));
    await vi.waitFor(() => expect(host.setSetting).toHaveBeenCalledWith("reminders.sound", "bell"));
    expect(host.setSetting).toHaveBeenCalledWith("reminders.snooze_minutes", "5");

    fireEvent.click(inside.getByRole("button", { name: "Done" }));
    expect(actions.setAlert).toHaveBeenCalledWith("next", { alert: "alarm", sound: "bell", snooze_minutes: 5 });
    expect(screen.queryByRole("dialog", { name: "Alert" })).toBeNull();
  });

  it("Choose a file… takes the user's own file, and Notification only has no sound to pick", async () => {
    render(<UpcomingSection onSeeAll={() => {}} />);
    fireEvent.click((await card("next")).getByRole("button", { name: /Alert: Chime/ }));
    const inside = within(await screen.findByRole("dialog", { name: "Alert" }));
    fireEvent.click(await inside.findByRole("radio", { name: "Choose a file…" }));
    expect(await inside.findByRole("radio", { name: "wake" })).toBeTruthy();

    fireEvent.click(inside.getByRole("radio", { name: "Notification only" }));
    // A notification makes no sound.
    expect(inside.queryByRole("radio", { name: "Chime" })).toBeNull();
    expect(inside.queryByRole("button", { name: "Play wake" })).toBeNull();
    expect(inside.getByText("No sound: a notification appears and stays until you answer it.")).toBeTruthy();
    fireEvent.click(inside.getByRole("button", { name: "Done" }));
    expect(actions.setAlert).toHaveBeenCalledWith("next", {
      alert: "notification",
      // Pinlo's own copy, not the original.
      sound: "C:/Pinlo/sounds/wake.mp3",
      snooze_minutes: 10,
    });
  });
});
