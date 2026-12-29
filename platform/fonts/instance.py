"""Static TTF instances of the UI's variable woff2 faces, for the native surfaces.

fontdue reads neither woff2 nor variable axes, so the overlay cannot load
`ui/public/fonts/*.woff2` directly. This pins each face at the weights the
native surfaces draw with and writes plain TTF beside this script. Same latin
subset and the same glyphs the main window renders.

Run from this folder (F1.4, approved 2026-10-06):

    uv run --with "fonttools[woff]==4.*" python instance.py
"""

from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).parent
SOURCE = HERE.parent.parent / "ui" / "public" / "fonts"

# (source woff2, output stem, weight). Display faces: titles and initials at
# 400, Markdown headings at 600 (`.pinlo-prose h1..h3`). Body faces: text at
# 400, bold at 700 (`.pinlo-prose strong`, the status card's heading).
INSTANCES = [
    ("Comfortaa-latin.woff2", "Comfortaa-Regular", 400),
    ("Comfortaa-latin.woff2", "Comfortaa-SemiBold", 600),
    ("Outfit-latin.woff2", "Outfit-Regular", 400),
    ("Outfit-latin.woff2", "Outfit-SemiBold", 600),
    ("Karla-latin.woff2", "Karla-Regular", 400),
    ("Karla-latin.woff2", "Karla-Bold", 700),
    ("IBMPlexSans-latin.woff2", "IBMPlexSans-Regular", 400),
    ("IBMPlexSans-latin.woff2", "IBMPlexSans-Bold", 700),
]

for source, stem, weight in INSTANCES:
    font = TTFont(SOURCE / source)
    static = instantiateVariableFont(font, {"wght": weight}, updateFontNames=False)
    static.flavor = None
    out = HERE / f"{stem}.ttf"
    static.save(out)
    print(f"{out.name}: {out.stat().st_size} bytes")
