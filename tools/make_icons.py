"""Dev-only helper: build the extension icons from icons/source.png.

Needs Pillow (pip install pillow). It is not part of the extension and is never packaged.

Writes:
  icons/icon128.png  128x128 transparent canvas, artwork 96x96 centred (16 px padding each side)
  icons/icon48.png   artwork resized to 48x48, no padding
  icons/icon32.png   artwork resized to 32x32, no padding
  icons/icon16.png   artwork resized to 16x16, no padding

icons/source.png is only read, never changed.
"""
import sys
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    sys.exit("Pillow is not installed. Install it in a virtual environment (pip install pillow) and run this again.")

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "icons"
SOURCE = ICONS / "source.png"


def resized(art, size):
    # LANCZOS is the high-quality downscale filter. Pillow resizes RGBA images with the
    # colours premultiplied by alpha, so the colour hidden under transparent pixels does
    # not bleed into the edges of the artwork.
    return art.resize((size, size), Image.Resampling.LANCZOS)


def main():
    if not SOURCE.exists():
        sys.exit("Missing " + str(SOURCE))
    art = Image.open(SOURCE).convert("RGBA")  # keeps the source's own transparency

    # 128 px icon: a transparent canvas with the 96 px artwork centred on it. paste() with
    # no mask copies the artwork's pixels (including their alpha) over the transparent canvas.
    canvas = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
    canvas.paste(resized(art, 96), (16, 16))
    canvas.save(ICONS / "icon128.png", optimize=True)

    # Smaller icons: the whole artwork, no padding.
    for size in (48, 32, 16):
        resized(art, size).save(ICONS / f"icon{size}.png", optimize=True)

    for name in ("icon128.png", "icon48.png", "icon32.png", "icon16.png"):
        with Image.open(ICONS / name) as out:
            print(f"{name}: {out.size[0]}x{out.size[1]} {out.mode}")


if __name__ == "__main__":
    main()
