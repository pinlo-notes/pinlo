# Embedded faces for the native surfaces

Static TTF instances of the four faces the main window ships as variable woff2
(`ui/public/fonts/`), for the overlay and the drawer, which draw with `fontdue`
(no woff2, no variable axes). F1.4, ADR 0012.

| File | From | Weight | Used for |
|---|---|---|---|
| `Comfortaa-Regular.ttf` | `Comfortaa-latin.woff2` | 400 | titles, initials (default pair) |
| `Comfortaa-SemiBold.ttf` | `Comfortaa-latin.woff2` | 600 | Markdown headings in the peek |
| `Karla-Regular.ttf` | `Karla-latin.woff2` | 400 | text (default pair) |
| `Karla-Bold.ttf` | `Karla-latin.woff2` | 700 | bold, the status card's heading |
| `Outfit-Regular.ttf` | `Outfit-latin.woff2` | 400 | titles, initials (Outfit pair) |
| `Outfit-SemiBold.ttf` | `Outfit-latin.woff2` | 600 | Markdown headings |
| `IBMPlexSans-Regular.ttf` | `IBMPlexSans-latin.woff2` | 400 | text (Outfit pair) |
| `IBMPlexSans-Bold.ttf` | `IBMPlexSans-latin.woff2` | 700 | bold |

Same latin subset and glyphs as the woff2. There is no italic file (the UI ships
none either; browsers slant the regular face), so the painter slants too
(`Glyph::slanted`). A character outside the subset is borrowed from Segoe UI.

Regenerate after changing a woff2 or adding a weight:

```
uv run --no-project --with "fonttools[woff]==4.*" python instance.py
```

All four faces are under the SIL Open Font License 1.1 (`OFL.txt`, the same file as
`ui/public/fonts/OFL.txt`).
