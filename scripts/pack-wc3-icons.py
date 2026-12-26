#!/usr/bin/env python3
"""
Downloads authentic Warcraft III CommandButton PNG icons from PeonRogue-2
(Git LFS via media.githubusercontent.com), crops the 3px WC3 border, resizes to
48x48, and packs them into src/assets/wc3-icons.webp + src/assets/wc3-icons.json.
"""
import concurrent.futures
import json
import math
import os
import re
import sys
import time
import urllib.request
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW_PATH = ROOT / "src" / "data" / "ltd-raw.json"
ASSETS_DIR = ROOT / "src" / "assets"
CACHE_DIR = Path("/tmp/wc3-icons-cache")
BASE_URL = (
    "https://media.githubusercontent.com/media/ofeerist/PeonRogue-2/main/"
    "peon/Assets/Modules/Resources/Icons/iconsPng/commandbuttons/{name}.png"
)

FIGHTER_FALLBACKS = {
    "h00S": "btnsiegeengine",
    "h00Y": "btnchaosblademaster",
    "h11Y": "btnchaosgrom",
    "h00W": "btnherotinker",
    "h020": "btnshade",
    "h05U": "btnghostmage",
    "h998": "btnghostofkelthuzad",
    "h05W": "btnabomination",
    "h05Y": "btnnecromancermaster",
    "h08L": "btnthecaptain",
    "h0AB": "btncannontower",
    "h0AA": "btngoblinshredder",
    "h0AL": "btngoblinsapper",
    "h0AR": "btnseigeengine",
    "h0AQ": "btnsiegeenginewithmissiles",
}

WAVE_ICONS = [
    "btnspidercrab",
    "btnmurloc",
    "btnarachnathid",
    "btnquillbeast",
    "btnspirithawk",
    "btngranitegolem",
    "btnsatyr",
    "btnacolyte",
    "btnzombie",
    "btnakama",
    "btnclockwerkgoblin",
    "btnsirenadept",
    "btnwindserpent",
    "btntuskaarbrown",
    "btncentaur",
    "btnthunderlizardsalamander",
    "btnfleshgolem",
    "btnsludgeflinger",
    "btngiantspider",
    "btndragonturtlered",
    "btnhippogriff",
    "btnmammoth",
    "btnowlbear",
    "btndeathrevenant",
    "btndemoness",
    "btnnagamyrmidon",
    "btndoomguard",
    "btnjuggernaut",
    "btnfrostwyrm",
    "btnmagnataur",
    "btnpitlord",
]

TILE = 48
COLS = 16
QUALITY = 78


def norm_icon(raw_icon: str) -> str:
    base = re.split(r"[\\/]", raw_icon or "")[-1]
    base = re.sub(r"\.(blp|tga|dds|png)$", "", base, flags=re.IGNORECASE)
    return base.lower()


def download_icon(name: str) -> tuple[str, Path]:
    dest = CACHE_DIR / f"{name}.png"
    if dest.exists() and dest.stat().st_size > 100:
        try:
            with Image.open(dest) as im:
                im.verify()
            return name, dest
        except Exception:
            dest.unlink(missing_ok=True)

    url = BASE_URL.format(name=name)
    last_err = None
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "ltd-icon-packer/1.0"})
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = resp.read()
            if data[:8] != b"\x89PNG\r\n\x1a\n":
                raise ValueError(f"Non-PNG payload ({len(data)} bytes) for {name}")
            dest.write_bytes(data)
            with Image.open(dest) as im:
                im.verify()
            return name, dest
        except Exception as e:
            last_err = e
            time.sleep(0.4 * (attempt + 1))
    raise RuntimeError(f"Failed to download icon '{name}' from {url}: {last_err}")


def main():
    raw = json.loads(RAW_PATH.read_text("utf-8"))
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)

    id_to_name: dict[str, str] = {}

    for fid, f in raw["fighters"].items():
        id_to_name[fid] = FIGHTER_FALLBACKS.get(fid) or norm_icon(f.get("icon", ""))

    for m in raw["mercenaries"]:
        id_to_name[m["id"]] = norm_icon(m.get("icon", ""))

    waves = raw["waves"]
    if len(waves) != len(WAVE_ICONS):
        raise ValueError(f"Expected {len(WAVE_ICONS)} waves, got {len(waves)}")
    for w, icon_name in zip(waves, WAVE_ICONS):
        id_to_name[w["unitId"]] = icon_name

    id_to_name["king"] = "btnheropaladin"

    empty = [k for k, v in id_to_name.items() if not v]
    if empty:
        raise ValueError(f"Empty icon mapping for IDs: {empty}")

    unique_names = sorted(set(id_to_name.values()))
    print(f"Downloading {len(unique_names)} unique WC3 icons for {len(id_to_name)} unit IDs...")

    paths: dict[str, Path] = {}
    errors = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        futs = {ex.submit(download_icon, n): n for n in unique_names}
        done = 0
        for fut in concurrent.futures.as_completed(futs):
            n = futs[fut]
            try:
                name, path = fut.result()
                paths[name] = path
            except Exception as e:
                errors.append((n, str(e)))
            done += 1
            if done % 50 == 0 or done == len(unique_names):
                print(f"  progress: {done}/{len(unique_names)}")

    if errors:
        print("ERRORS:", errors, file=sys.stderr)
        sys.exit(1)

    name_to_idx = {n: i for i, n in enumerate(unique_names)}
    rows = math.ceil(len(unique_names) / COLS)
    atlas = Image.new("RGB", (COLS * TILE, rows * TILE), (24, 20, 14))

    for i, name in enumerate(unique_names):
        with Image.open(paths[name]) as im:
            im = im.convert("RGB")
            w, h = im.size
            if w >= 32 and h >= 32:
                im = im.crop((3, 3, w - 3, h - 3))
            im = im.resize((TILE, TILE), Image.LANCZOS)
            cx = (i % COLS) * TILE
            cy = (i // COLS) * TILE
            atlas.paste(im, (cx, cy))

    webp_path = ASSETS_DIR / "wc3-icons.webp"
    json_path = ASSETS_DIR / "wc3-icons.json"
    atlas.save(webp_path, "WEBP", quality=QUALITY, method=6)

    size_kb = webp_path.stat().st_size / 1024
    if size_kb > 350:
        print(f"Atlas {size_kb:.1f} KB > 350 KB, re-encoding at quality=72...")
        atlas.save(webp_path, "WEBP", quality=72, method=6)
        size_kb = webp_path.stat().st_size / 1024

    id_map = {uid: name_to_idx[name] for uid, name in sorted(id_to_name.items())}
    meta = {
        "tile": TILE,
        "cols": COLS,
        "rows": rows,
        "count": len(unique_names),
        "map": id_map,
    }
    json_path.write_text(json.dumps(meta, separators=(",", ":")), "utf-8")

    print(
        f"DONE: {webp_path} ({size_kb:.1f} KB, {COLS}x{rows} tiles @ {TILE}px, "
        f"{len(unique_names)} unique icons, {len(id_map)} unit mappings)"
    )


if __name__ == "__main__":
    main()
