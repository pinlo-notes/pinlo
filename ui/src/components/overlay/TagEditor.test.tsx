import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useForeground } from "../../store/foreground";
import { useNotes } from "../../store/notes";
import { useTags } from "../../store/tags";
import type { Tag } from "../../types";
import TagEditor from "./TagEditor";

const work: Tag = { id: "t-work", name: "work", color: "#9AA88A", kind: "manual" };
const code: Tag = {
  id: "t-code",
  name: "coding",
  color: "#C9A27A",
  kind: "app",
  attached_platform: "windows",
  attached_target: "code.exe",
  attached_label: "Code",
};

/** A tags-only host: upsert/delete keep an in-memory list, as the stores do. */
function tagPlatform(seed: Tag[], countNotes = 0) {
  let tags = [...seed];
  const upsertTag = vi.fn(async (tag: Tag) => {
    tags = tags.some((t) => t.id === tag.id) ? tags.map((t) => (t.id === tag.id ? tag : t)) : [...tags, tag];
    return tag;
  });
  const deleteTag = vi.fn(async (id: string) => {
    tags = tags.filter((t) => t.id !== id);
  });
  const base: Partial<PinloPlatform> = {
    name: "tauri",
    hasDesktopSurfaces: true,
    listTags: async () => tags,
    upsertTag,
    deleteTag,
    countNotes: async () => countNotes,
  };
  const host = new Proxy(base, {
    get: (target, key) => (key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => undefined),
  }) as PinloPlatform;
  return { host, upsertTag, deleteTag };
}

function open(tag: Tag | null, seed: Tag[], extra: Partial<React.ComponentProps<typeof TagEditor>> = {}, count = 0) {
  const fake = tagPlatform(seed, count);
  __setPlatform(fake.host);
  useTags.setState({ tags: seed, loading: false, error: null });
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const onDeleted = vi.fn();
  render(<TagEditor tag={tag} onClose={onClose} onSaved={onSaved} onDeleted={onDeleted} {...extra} />);
  return { ...fake, onClose, onSaved, onDeleted };
}

beforeEach(() => {
  useForeground.setState({ seen: [{ target: "slack.exe", label: "Slack" }] });
  useNotes.setState({ notes: [] });
});

afterEach(() => {
  cleanup();
  __setPlatform(null);
});

describe("the tag editor overlay", () => {
  it("makes a normal tag: name, colour, Save", async () => {
    const { upsertTag, onSaved, onClose } = open(null, [work]);
    const dialog = screen.getByRole("dialog", { name: "New tag" });
    const name = within(dialog).getByLabelText("Name");
    expect(document.activeElement).toBe(name);

    fireEvent.change(name, { target: { value: "#errands" } });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Mauve" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /save tag/i }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const saved = upsertTag.mock.calls[0]![0];
    expect(saved).toMatchObject({ name: "errands", kind: "manual", attached_target: null });
    expect(saved.color.toLowerCase()).not.toBe(work.color.toLowerCase());
    expect(saved.id).not.toBe("");
    expect(onClose).toHaveBeenCalled();
  });

  it("makes an attachment tag for an app seen in front, and needs one before it saves", async () => {
    const { upsertTag, onSaved } = open(null, []);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "release" } });
    fireEvent.click(screen.getByRole("radio", { name: "Attachment" }));

    const save = screen.getByRole("button", { name: /save tag/i });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Choose the app its notes float with.")).toBeTruthy();
    // Only apps: websites and AI sessions are not offered until Pinlo can detect them.
    expect(screen.queryByRole("radiogroup", { name: "Attachment kind" })).toBeNull();
    expect(screen.queryByRole("radio", { name: /website/i })).toBeNull();
    expect(screen.queryByRole("radio", { name: /ai session/i })).toBeNull();
    expect(screen.queryByText(/later/i)).toBeNull();
    // The field's own label names the list, so the list has no "Attach to" header under it.
    expect(screen.getByText("Attached to")).toBeTruthy();
    expect(screen.queryByText("Attach to")).toBeNull();

    fireEvent.click(screen.getByRole("menuitemradio", { name: /slack/i }));
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(upsertTag.mock.calls[0]![0]).toMatchObject({
      name: "release",
      kind: "app",
      attached_platform: "windows",
      attached_target: "slack.exe",
      attached_label: "Slack",
    });
  });

  it("takes a typed .exe for the app", async () => {
    const { upsertTag } = open(null, []);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "music" } });
    fireEvent.click(screen.getByRole("radio", { name: "Attachment" }));
    fireEvent.change(screen.getByLabelText("Find an app or type its .exe name"), { target: { value: "Spotify" } });
    fireEvent.click(screen.getByRole("menuitem", { name: "Attach “Spotify.exe”" }));
    fireEvent.click(screen.getByRole("button", { name: /save tag/i }));
    await waitFor(() => expect(upsertTag).toHaveBeenCalled());
    expect(upsertTag.mock.calls[0]![0]).toMatchObject({ attached_target: "Spotify.exe", attached_label: "Spotify" });
  });

  it("converts an attachment tag to a normal one, and back", async () => {
    const first = open(code, [code]);
    expect(screen.getByRole("radio", { name: "Attachment" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("menuitemradio", { name: /code/i }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Normal" }));
    fireEvent.click(screen.getByRole("button", { name: /save tag/i }));
    await waitFor(() => expect(first.upsertTag).toHaveBeenCalled());
    expect(first.upsertTag.mock.calls[0]![0]).toMatchObject({
      id: "t-code",
      kind: "manual",
      attached_platform: null,
      attached_target: null,
      attached_label: null,
    });
    cleanup();

    const second = open(work, [work]);
    fireEvent.click(screen.getByRole("radio", { name: "Attachment" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /slack/i }));
    fireEvent.click(screen.getByRole("button", { name: /save tag/i }));
    await waitFor(() => expect(second.upsertTag).toHaveBeenCalled());
    expect(second.upsertTag.mock.calls[0]![0]).toMatchObject({ id: "t-work", kind: "app", attached_target: "slack.exe" });
  });

  it("renames and recolours a tag in place", async () => {
    const { upsertTag } = open(work, [work]);
    expect(screen.getByRole("dialog", { name: "Editing tag #work" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "  chores " } });
    fireEvent.click(screen.getByRole("radio", { name: "Saffron" }));
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(upsertTag).toHaveBeenCalled());
    const saved = upsertTag.mock.calls[0]![0];
    expect(saved).toMatchObject({ id: "t-work", name: "chores", kind: "manual" });
    expect(saved.color).not.toBe(work.color);
  });

  it("refuses a name another tag has, whatever its case", () => {
    const { upsertTag } = open(null, [work, code]);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "WORK" } });
    expect(screen.getByRole("alert").textContent).toBe("A tag called #WORK already exists.");
    const save = screen.getByRole("button", { name: /save tag/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    expect(upsertTag).not.toHaveBeenCalled();
    // Its own name is not a clash.
    cleanup();
    open(work, [work, code]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("deletes after a confirm that says how many notes float by it", async () => {
    const { deleteTag, onDeleted, onClose } = open(code, [code], {}, 3);
    fireEvent.click(screen.getByRole("button", { name: /delete tag/i }));
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Delete #coding?")).toBeTruthy();
    expect(within(confirm).getByText("3 notes float with Code through this tag. The notes stay; they stop floating with it.")).toBeTruthy();
    // Esc closes the confirm only.
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(deleteTag).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /delete tag/i }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete tag" }));
    await waitFor(() => expect(deleteTag).toHaveBeenCalledWith("t-code"));
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();
  });

  it("words a normal tag's delete by the notes it comes off", async () => {
    open(work, [work], {}, 1);
    fireEvent.click(screen.getByRole("button", { name: /delete tag/i }));
    expect(await screen.findByText("It comes off 1 note. The notes stay.")).toBeTruthy();
  });

  it("has no Delete when making a tag", () => {
    open(null, []);
    expect(screen.queryByRole("button", { name: /delete tag/i })).toBeNull();
  });

  it("Esc, Cancel and Close each cancel without writing", () => {
    for (const how of ["esc", "cancel", "close"] as const) {
      const { upsertTag, onClose } = open(null, []);
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "draft" } });
      if (how === "esc") fireEvent.keyDown(window, { key: "Escape" });
      if (how === "cancel") fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      if (how === "close") fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(upsertTag).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("keeps Esc from the overlay or page behind it", () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    open(null, []);
    fireEvent.keyDown(window, { key: "Escape" });
    window.removeEventListener("keydown", behind);
    expect(behind).not.toHaveBeenCalled();
  });

  it("opens at the app picker", () => {
    open(null, [], { startAt: "app" });
    expect(screen.getByRole("radio", { name: "Attachment" }).getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement?.closest("[role=group]")?.getAttribute("aria-label")).toBe("Attach to");
  });

  it("shows the store's refusal when the save fails", async () => {
    const fake = open(null, []);
    fake.upsertTag.mockRejectedValueOnce(new Error("a tag called work already exists"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "work" } });
    fireEvent.click(screen.getByRole("button", { name: /save tag/i }));
    expect((await screen.findByRole("alert")).textContent).toBe("a tag called work already exists");
    expect(fake.onClose).not.toHaveBeenCalled();
  });
});

/** The corner shortcut hints that are showing (components/ShortcutHint). */
function shownHints(): string[] {
  return [...document.querySelectorAll("[data-shortcut-hint][data-shown]")].map((element) => element.textContent ?? "");
}

describe("the tag editor's shortcut hint", () => {
  afterEach(() => cleanup());
  it("names Ctrl+Enter and Esc while the dialog has focus", () => {
    open(null, []);
    act(() => screen.getByLabelText("Name").focus());
    expect(shownHints()).toEqual(["Ctrl+Enter to save · Esc to cancel"]);
  });
});
