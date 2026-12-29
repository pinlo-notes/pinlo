import { useTheme } from "../../store/theme";
import type { ThemePreference, TypefacePreference } from "../../store/theme";
import { Card, Label, radioArrows, Row, Section, Switch, Tick, tileRing } from "./parts";

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "Match system" },
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

/**
 * Each pair set in its own faces, whatever pair is in use, so the tile shows
 * what choosing it would look like.
 */
const TYPEFACES: { value: TypefacePreference; name: string; display: string; body: string; sample: string }[] = [
  {
    value: "comfortaa",
    name: "Comfortaa + Karla",
    display: '"Comfortaa", system-ui, sans-serif',
    body: '"Karla", system-ui, sans-serif',
    sample: "Rounded and friendly",
  },
  {
    value: "outfit",
    name: "Outfit + IBM Plex Sans",
    display: '"Outfit", system-ui, sans-serif',
    body: '"IBM Plex Sans", system-ui, sans-serif',
    sample: "Crisp and compact",
  },
];

/**
 * Appearance: theme and typeface as picture tiles, each chosen one
 * ringed and ticked, and the shortcut hints' switch. All stay on
 * this device (`store/theme`, localStorage). The website's demo shows only
 * this card of Settings, which is why the hints' switch lives here.
 */
export default function AppearanceCard({ id, narrow }: { id: string; narrow: boolean }) {
  const theme = useTheme((state) => state.preference);
  const setTheme = useTheme((state) => state.setPreference);
  const typeface = useTheme((state) => state.typeface);
  const setTypeface = useTheme((state) => state.setTypeface);
  const hints = useTheme((state) => state.shortcutHints);
  const setHints = useTheme((state) => state.setShortcutHints);

  return (
    <Section id={id} title="Appearance">
      <Card>
        <Row padding="18px 20px 20px" gap={14} className="flex-col items-stretch" wrap={false}>
          <Label title="Theme" hint="Match system follows your computer's light or dark setting." />
          <div role="radiogroup" aria-label="Theme" onKeyDown={radioArrows} className="grid grid-cols-3" style={{ gap: 12 }}>
            {THEMES.map((option) => {
              const on = theme === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setTheme(option.value)}
                  data-settings-theme-tile
                  className="flex min-w-0 flex-col text-left"
                  style={{ gap: 8 }}
                >
                  <span
                    data-settings-tile
                    className="relative flex w-full overflow-hidden"
                    style={{ height: 92, borderRadius: 10, boxShadow: tileRing(on) }}
                  >
                    <ThemePicture theme={option.value} />
                    {on && <Tick style={{ right: 8, bottom: 8 }} />}
                  </span>
                  <span
                    className={on ? "text-[var(--color-settings-label)]" : "text-[var(--color-ink-muted)]"}
                    style={{ fontSize: 13.5, fontWeight: on ? 600 : 400 }}
                  >
                    {option.label}
                  </span>
                </button>
              );
            })}
          </div>
        </Row>
        <Row padding="18px 20px 20px" gap={14} className="flex-col items-stretch" wrap={false}>
          <Label title="Typeface" hint="Headings and body text across the app and your notes." />
          <div role="radiogroup" aria-label="Typeface" onKeyDown={radioArrows} className={`grid ${narrow ? "grid-cols-1" : "grid-cols-2"}`} style={{ gap: 12 }}>
            {TYPEFACES.map((option) => {
              const on = typeface === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setTypeface(option.value)}
                  data-settings-tile
                  className="relative flex min-w-0 items-center bg-[var(--color-surface-raised)] text-left"
                  style={{ height: 92, padding: "14px 16px", gap: 16, borderRadius: 10, boxShadow: tileRing(on) }}
                >
                  <span
                    aria-hidden="true"
                    className="text-[var(--color-settings-label)]"
                    style={{ fontFamily: option.display, fontSize: 36, fontWeight: 600, lineHeight: 1 }}
                  >
                    Aa
                  </span>
                  <span className="flex min-w-0 flex-col" style={{ gap: 3 }}>
                    <span
                      className="text-[var(--color-settings-label)]"
                      style={{ fontFamily: option.display, fontSize: 15, fontWeight: 600 }}
                    >
                      {option.name}
                    </span>
                    <span className="text-[var(--color-ink-muted)]" style={{ fontFamily: option.body, fontSize: 13 }}>
                      {option.sample}
                    </span>
                  </span>
                  {on && <Tick style={{ right: 10, top: 10 }} />}
                </button>
              );
            })}
          </div>
        </Row>
        <Row padding="16px 20px" wrap={false}>
          <Label id="settings-shortcut-hints" title="Shortcut hints" hint="Show keyboard shortcuts in a corner of what you're using" />
          <Switch on={hints} onToggle={() => setHints(!hints)} labelledBy="settings-shortcut-hints" />
        </Row>
      </Card>
    </Section>
  );
}

/**
 * A theme drawn as a little window: the dark one, the light one, and Match
 * system as half of each. The same picture in both themes (it shows the
 * theme, not the page it sits on), so it draws from the raw clay ramp.
 */
function ThemePicture({ theme }: { theme: ThemePreference }) {
  const swatch = (color: string) => (
    <span className="block shrink-0" style={{ width: 30, height: 22, borderRadius: 3, background: color }} />
  );
  const papers = (
    <>
      {swatch("var(--color-paper-saffron)")}
      {swatch("var(--color-paper-sage)")}
      {swatch("var(--color-paper-terracotta)")}
    </>
  );
  if (theme === "system") {
    return (
      <span aria-hidden="true" className="flex w-full">
        <span className="flex-1" style={{ background: "var(--color-clay-1000)", padding: "10px 0 0 10px" }}>
          <span
            className="block h-full border border-r-0 border-b-0"
            style={{ borderRadius: "6px 0 0 0", background: "var(--color-clay-950)", borderColor: "var(--color-clay-900)", padding: 8 }}
          >
            {swatch("var(--color-paper-saffron)")}
          </span>
        </span>
        <span className="flex-1" style={{ background: "var(--color-clay-50)", padding: "10px 10px 0 0" }}>
          <span
            className="block h-full border border-b-0 border-l-0"
            style={{ borderRadius: "0 6px 0 0", background: "var(--color-clay-0)", borderColor: "var(--color-clay-200)", padding: 8 }}
          >
            {swatch("var(--color-paper-dusty-blue)")}
          </span>
        </span>
      </span>
    );
  }
  const dark = theme === "dark";
  return (
    <span
      aria-hidden="true"
      className="flex w-full"
      style={{ background: dark ? "var(--color-clay-1000)" : "var(--color-clay-50)", padding: "10px 10px 0" }}
    >
      <span
        className="flex flex-1 border border-b-0"
        style={{
          borderRadius: "6px 6px 0 0",
          background: dark ? "var(--color-clay-950)" : "var(--color-clay-0)",
          borderColor: dark ? "var(--color-clay-900)" : "var(--color-clay-200)",
          padding: 8,
          gap: 6,
        }}
      >
        {papers}
      </span>
    </span>
  );
}
