"""Dev-only helper: build dist/factpilot-<version>.zip for the Chrome Web Store.

Standard library only. Run it from anywhere:  python tools/package.py

The zip contains only what the extension needs at runtime:
  manifest.json, background.js, config.js, welcome.html, welcome.css, popup.html, popup.css, popup.js and the icon files
  listed in manifest.json.
(background.js loads config.js with importScripts('config.js'), so config.js must sit
next to it at the top of the zip.)

Before zipping it checks config.js (it never prints the values it finds):
  - config.js exists and defines FACTPILOT_URL and FACTPILOT_SECRET;
  - FACTPILOT_SECRET is not the placeholder from config.example.js;
  - FACTPILOT_URL is an https address that manifest.json's host_permissions allows.
FACTPILOT_URL is not compared with config.example.js: the example already holds the real
public Worker address, so a correct config.js has the same URL.
"""
import json
import re
import sys
import zipfile
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
CONSTANTS = ("FACTPILOT_URL", "FACTPILOT_SECRET")

# Names that must never end up in the package.
FORBIDDEN = ("testing/", "worker/", ".git", "config.example.js", "README.md", "CLAUDE.md", "icons/source.png")


def read_constants(path):
    """Return {name: value} for `const NAME = "value";` lines in a config file (values are never printed)."""
    text = path.read_text(encoding="utf-8")
    found = {}
    for name in CONSTANTS:
        match = re.search(r"^\s*const\s+" + name + r"\s*=\s*([\"'])(.*?)\1\s*;", text, re.MULTILINE)
        if match:
            found[name] = match.group(2)
    return found


def host_pattern_allows(pattern, url):
    """True if a manifest host pattern like https://host/* covers the URL's scheme and host."""
    match = re.match(r"^(https?)://([^/]+)/", pattern)
    parsed = urlparse(url)
    return bool(match) and parsed.scheme == match.group(1) and parsed.netloc == match.group(2)


def check_config(manifest):
    config_path = ROOT / "config.js"
    example_path = ROOT / "config.example.js"
    if not config_path.exists():
        sys.exit("Abort: config.js is missing. Copy config.example.js to config.js and fill it in.")
    if not example_path.exists():
        sys.exit("Abort: config.example.js is missing, so the placeholder secret cannot be compared.")

    real = read_constants(config_path)
    placeholder = read_constants(example_path)
    for name in CONSTANTS:
        if name not in real:
            sys.exit(f"Abort: {name} was not found in config.js.")
        if not real[name].strip():
            sys.exit(f"Abort: {name} in config.js is empty.")

    if real["FACTPILOT_SECRET"] == placeholder.get("FACTPILOT_SECRET"):
        sys.exit("Abort: FACTPILOT_SECRET in config.js is still the placeholder from config.example.js. Set the real secret first.")

    url = real["FACTPILOT_URL"]
    if not url.startswith("https://"):
        sys.exit("Abort: FACTPILOT_URL in config.js must be an https address.")
    if not any(host_pattern_allows(p, url) for p in manifest.get("host_permissions", [])):
        sys.exit("Abort: FACTPILOT_URL in config.js is not covered by host_permissions in manifest.json. Change one so they match.")


def main():
    try:
        manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        sys.exit("Abort: manifest.json is missing or not valid JSON: " + str(error))
    version = manifest.get("version")
    if not version:
        sys.exit('Abort: manifest.json has no "version".')

    check_config(manifest)

    # Only the icon files the manifest points at (icons/source.png is not needed to run the extension).
    icon_files = sorted(set(manifest.get("icons", {}).values()))
    files = ["manifest.json", "background.js", "config.js", "welcome.html", "welcome.css", "popup.html", "popup.css", "popup.js"] + icon_files
    for name in files:
        if not (ROOT / name).is_file():
            sys.exit("Abort: missing file for the package: " + name)

    DIST.mkdir(exist_ok=True)
    zip_path = DIST / f"factpilot-{version}.zip"
    if zip_path.exists():
        zip_path.unlink()
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for name in files:
            zf.write(ROOT / name, arcname=name)  # arcname is the path inside the zip

    # Check what actually went into the zip.
    with zipfile.ZipFile(zip_path) as zf:
        entries = zf.infolist()
        names = [e.filename for e in entries]
        bad = [n for n in names if n.startswith(FORBIDDEN)]
        if bad:
            sys.exit("Abort: the zip contains files that must not be shipped: " + ", ".join(bad))
        json.loads(zf.read("manifest.json").decode("utf-8"))  # raises if the packaged manifest is not valid JSON

    print("Files in", zip_path.relative_to(ROOT))
    for e in entries:
        print(f"  {e.filename}  ({e.file_size} bytes)")
    print(f"Zip size: {zip_path.stat().st_size} bytes ({zip_path.stat().st_size / 1024:.1f} KB)")
    print("manifest.json in the zip is valid JSON.")


if __name__ == "__main__":
    main()
