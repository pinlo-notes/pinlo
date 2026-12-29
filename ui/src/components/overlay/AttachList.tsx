import { useEffect, useState } from "react";

import { appLabel } from "../../lib/notesView";
import { CURRENT_PLATFORM, isOwnApp, NAMES_APPS_BY_EXE } from "../../lib/platform";
import { attachChoices, type NoteApp } from "../../lib/tags";
import { useForeground } from "../../store/foreground";
import { useInstalledApps } from "../../store/installedApps";
import { useNotes } from "../../store/notes";
import { useTags } from "../../store/tags";
import type { Attachment } from "../../types";
import { px } from "./formParts";
import { AppIcon, CheckIcon, ChevronLeftIcon, CloseIcon, SearchIcon } from "./icons";

/** App rows shown before the list scrolls. */
const VISIBLE_ROWS = 8;

/**
 * The Attach to… page (the app list redone in F1.7:
 * "a better app list … how Steam gets the app list ready").
 *
 * One field at the top finds an app or takes a typed .exe. Under it, in a
 * list that scrolls after ~8 rows:
 *   In use    the current attachment, apps seen in front this session, apps
 *             notes and attachment tags are already attached to;
 *   All apps  every app installed here, A–Z, with its own icon — the Start
 *             menu's All apps, read by the shell (\`list_installed_apps\`);
 *   Attach "figma.exe"  when what is typed matches nothing.
 * Enter takes the first row. Detach comes last when there is something to
 * detach. Choosing one calls `onAttach` (`null` for Detach).
 *
 * Shared by a card's menu, Select mode's bulk bar, the tag editor and the
 * Focused board's Filter. Sized in the menu's `px()` units, so its host sets `--k`.
 */
export default function AttachList({
  current,
  detachLabel,
  onAttach,
  onBack,
  heading = true,
}: {
  /** The attachment to tick, if there is one shared by every note it is for. */
  current: { target: string; label: string } | null;
  /** "Detach from Code", "Detach"; no Detach row when `null`. */
  detachLabel: string | null;
  onAttach: (attachment: Attachment | null) => void;
  /** The ‹ Attach to header steps back; without it the header is plain. */
  onBack?: () => void;
  /** No header at all, where the host already names the list (the tag editor's "Attached to"). */
  heading?: boolean;
}) {
  const seen = useForeground((state) => state.seen);
  const notes = useNotes((state) => state.notes);
  const tags = useTags((state) => state.tags);
  const installed = useInstalledApps((state) => state.apps);
  const installedLoaded = useInstalledApps((state) => state.loaded);
  const [query, setQuery] = useState("");

  useEffect(() => {
    void useInstalledApps.getState().load();
  }, []);

  const byExe = new Map(installed.map((app) => [app.exe.toLowerCase(), app]));
  const wanted = query.trim().toLowerCase();
  const matches = (label: string, target: string) =>
    wanted === "" || label.toLowerCase().includes(wanted) || target.toLowerCase().includes(wanted);

  // Never Pinlo itself: it is in front whenever its own window is,
  // so it is seen, but a note isn't attached to the app it lives in.
  const notCurrent = (target: string) => !current || target.toLowerCase() !== current.target.toLowerCase();
  const inUse = attachChoices(current, seen, notes, tags, appLabel).filter(
    (app) => !isOwnApp(app.target) || !notCurrent(app.target),
  );
  const inUseExes = new Set(inUse.map((app) => app.target.toLowerCase()));
  // An app in use is called what the Start menu calls it, unless it is the
  // attachment already chosen (its label is what was saved).
  const named = (app: NoteApp): NoteApp => {
    const isCurrent = current && app.target.toLowerCase() === current.target.toLowerCase();
    return isCurrent ? app : { ...app, label: byExe.get(app.target.toLowerCase())?.name ?? app.label };
  };
  const inUseRows = inUse.map(named).filter((app) => matches(app.label, app.target));
  const allRows: NoteApp[] = installed
    .filter((app) => !inUseExes.has(app.exe.toLowerCase()) && !isOwnApp(app.exe))
    .map((app) => ({ target: app.exe, label: app.name }))
    .filter((app) => matches(app.label, app.target));

  const typedTarget = (() => {
    const name = query.trim();
    if (!name) return null;
    // Windows names an app by its .exe; Linux by its window class
    // (`firefox`, `org.gnome.Calculator`), taken as typed.
    const target = !NAMES_APPS_BY_EXE || /\.[a-z0-9]+$/i.test(name) ? name : `${name}.exe`;
    const known = [...inUse, ...installed.map((app) => ({ target: app.exe }))].some(
      (app) => app.target.toLowerCase() === target.toLowerCase(),
    );
    return known ? null : target;
  })();

  const attach = (target: string, label: string) => onAttach({ platform: CURRENT_PLATFORM, target, label });

  const submit = () => {
    const first = inUseRows[0] ?? allRows[0];
    if (first) attach(first.target, first.label);
    else if (typedTarget) attach(typedTarget, appLabel(typedTarget));
  };

  const rowStyle = {
    height: px(42),
    gap: px(14),
    padding: `0 ${px(13)}`,
    borderRadius: px(8),
    fontSize: `max(14px, ${px(16)})`,
  };
  const rowClass =
    "flex w-full shrink-0 items-center text-left text-[var(--color-home-greeting)] outline-none hover:bg-[var(--color-overlay-button)] focus-visible:bg-[var(--color-overlay-button)]";
  const iconBox = { display: "flex", width: px(17), height: px(17), flexShrink: 0 };
  const rule = <div aria-hidden="true" className="bg-[var(--color-overlay-line)]" style={{ height: 1, margin: `${px(4)} ${px(6)}` }} />;
  const groupLabel = (text: string) => (
    <p
      aria-hidden="true"
      className="text-[var(--color-ink-muted)] uppercase"
      style={{ padding: `${px(8)} ${px(13)} ${px(4)}`, fontSize: `max(11px, ${px(11.8)})`, fontWeight: 600, letterSpacing: "0.12em" }}
    >
      {text}
    </p>
  );

  const appRow = (app: NoteApp) => {
    const ticked = app.target.toLowerCase() === (current?.target ?? "").toLowerCase();
    const icon = byExe.get(app.target.toLowerCase())?.icon;
    return (
      <button
        key={app.target}
        type="button"
        role="menuitemradio"
        aria-checked={ticked}
        title={app.target}
        onClick={() => attach(app.target, app.label)}
        className={rowClass}
        style={rowStyle}
      >
        <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
          {icon ? <img src={icon} alt="" width="100%" height="100%" draggable={false} /> : <AppIcon size="100%" />}
        </span>
        <span className="min-w-0 flex-1 truncate">{app.label}</span>
        {ticked ? (
          <CheckIcon size={px(16)} />
        ) : (
          <span className="truncate text-[var(--color-ink-muted)]" style={{ maxWidth: "45%", fontSize: `max(11px, ${px(13)})` }}>
            {app.target}
          </span>
        )}
      </button>
    );
  };

  const nothing = inUseRows.length === 0 && allRows.length === 0;

  return (
    <div role="group" aria-label="Attach to">
      {onBack ? (
        <button type="button" role="menuitem" onClick={onBack} className={rowClass} style={rowStyle}>
          <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
            <ChevronLeftIcon size="100%" />
          </span>
          <span className="flex-1 font-semibold">Attach to</span>
        </button>
      ) : heading ? (
        <p className="flex items-center font-semibold text-[var(--color-home-greeting)]" style={{ ...rowStyle, height: px(36) }}>
          Attach to
        </p>
      ) : null}
      {(onBack || heading) && rule}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        style={{ padding: `${px(4)} ${px(6)}` }}
      >
        <label
          className="flex items-center border border-[var(--color-overlay-line)] text-[var(--color-ink-muted)] focus-within:border-[var(--color-ink-muted)]"
          style={{ height: px(38), borderRadius: px(8), padding: `0 ${px(10)}`, gap: px(8) }}
        >
          <SearchIcon size={px(16)} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={NAMES_APPS_BY_EXE ? "Find an app or type its .exe name" : "Find an app or type its program name"}
            placeholder={NAMES_APPS_BY_EXE ? "Find an app, or type its .exe" : "Find an app, or type its program name"}
            className="min-w-0 flex-1 bg-transparent text-[var(--color-home-greeting)] outline-none placeholder:text-[var(--color-ink-muted)]"
            style={{ fontSize: `max(13px, ${px(15)})` }}
          />
        </label>
      </form>
      <div className="flex flex-col overflow-y-auto" style={{ maxHeight: `calc(${VISIBLE_ROWS} * ${px(42)} + ${px(60)})` }}>
        {inUseRows.length > 0 && groupLabel("In use")}
        {inUseRows.map(appRow)}
        {allRows.length > 0 && groupLabel("All apps")}
        {allRows.map(appRow)}
        {!installedLoaded && wanted === "" && (
          <p className="text-[var(--color-ink-muted)]" style={{ padding: `${px(6)} ${px(13)}`, fontSize: `max(13px, ${px(14)})` }}>
            Reading your apps…
          </p>
        )}
        {installedLoaded && nothing && (
          <p className="text-[var(--color-ink-muted)]" style={{ padding: `${px(6)} ${px(13)}`, fontSize: `max(13px, ${px(14)})` }}>
            {wanted === ""
              ? `No apps found. Type an app's ${NAMES_APPS_BY_EXE ? ".exe" : "program"} name above.`
              : "No app matches."}
          </p>
        )}
      </div>
      {typedTarget && (
        <button
          type="button"
          role="menuitem"
          onClick={() => attach(typedTarget, appLabel(typedTarget))}
          className={rowClass}
          style={rowStyle}
        >
          <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
            <AppIcon size="100%" />
          </span>
          <span className="min-w-0 flex-1 truncate">Attach “{typedTarget}”</span>
        </button>
      )}
      {detachLabel && (
        <>
          {rule}
          <button type="button" role="menuitem" onClick={() => onAttach(null)} className={rowClass} style={rowStyle}>
            <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
              <CloseIcon size="100%" />
            </span>
            <span className="flex-1">{detachLabel}</span>
          </button>
        </>
      )}
    </div>
  );
}
