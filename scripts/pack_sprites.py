#!/usr/bin/env python3
"""Pack 6 tower sprites + extracted reference architecture (north_gate, castle_blue, castle_red, castle_prep)
into src/assets/atlas.webp + src/assets/atlas.json, and export painted forest backdrop src/assets/forest_bg.webp."""
import json
import math
import os
from collections import deque
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "src", "assets")
os.makedirs(OUT_DIR, exist_ok=True)

TOWERS_SHEET = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/f12634c7-e863-4b6f-a60e-5e78ba85d192/sheet_towers_1797800513316.jpg"
PREP_REF = "/home/antigravity/upload/0a8eb66b-757a-4606-bef1-eafce8812efa/zastava_v3_prep_preview_1797797683123.jpg"
BAT_REF = "/home/antigravity/upload/0a8eb66b-757a-4606-bef1-eafce8812efa/zastava_v3_battle_preview_1797797683251.jpg"
QA_PATH = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/f12634c7-e863-4b6f-a60e-5e78ba85d192/scratch/stage5_assets_qa.png"

TOWER_NAMES = [
    ["tower_crossbow", "tower_catapult", "tower_stone"],
    ["tower_mage", "tower_frost", "tower_banner"],
]


def is_white_bg(r, g, b):
    mx = max(r, g, b)
    mn = min(r, g, b)
    sat = mx - mn
    return (r >= 232 and g >= 232 and b >= 232 and sat <= 24) or (mx >= 246 and sat <= 14)


def is_soft_glow(r, g, b, glow_mode):
    if not glow_mode:
        return False
    mx = max(r, g, b)
    mn = min(r, g, b)
    sat = mx - mn
    if glow_mode == "smoke" and mx >= 188 and sat <= 28:
        return True
    if glow_mode == "purple" and mx >= 210 and (b >= g + 10 or r >= g + 10):
        return True
    return False


def is_grass_bg(r, g, b):
    # Meadow sunlit green + darker outer board olive background
    if g > r + 14 and g > b + 28 and g >= 88:
        return True
    # Shaded dark forest frame around bottom/corners of battle lanes
    if r <= 56 and g <= 72 and b <= 46 and g >= r + 4:
        return True
    return False


def is_road_sand(r, g, b):
    # Warm sandy ochre road (#c9a46c .. #d8b57d) — strictly warmer/yellower than grey stone
    return r >= 165 and g >= 132 and b <= 148 and (r - b) >= 48 and (r - g) >= 18 and (r - g) <= 50


def is_blue_pill(r, g, b):
    return b > r + 42 and b > 140 and r < 110


def flood_cutout(im, pred_fn, seed_extra=None, defringe_white=False, glow_mode=None):
    im = im.convert("RGBA")
    w, h = im.size
    px = im.load()
    bg = bytearray(w * h)
    q = deque()

    def try_seed(x, y):
        if 0 <= x < w and 0 <= y < h:
            idx = y * w + x
            if not bg[idx] and pred_fn(*px[x, y][:3]):
                bg[idx] = 1
                q.append((x, y))

    for x in range(w):
        try_seed(x, 0)
        try_seed(x, h - 1)
    for y in range(h):
        try_seed(0, y)
        try_seed(w - 1, y)
    if seed_extra:
        for sx, sy in seed_extra:
            try_seed(sx, sy)

    while q:
        x, y = q.popleft()
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not bg[idx] and pred_fn(*px[nx, ny][:3]):
                    bg[idx] = 1
                    q.append((nx, ny))

    for y in range(h):
        row = y * w
        for x in range(w):
            if bg[row + x]:
                px[x, y] = (0, 0, 0, 0)

    if glow_mode:
        glow_visited = bytearray(bg)
        gq = deque()
        for y in range(h):
            for x in range(w):
                if not bg[y * w + x] and px[x, y][3] > 0:
                    touches_bg = any(
                        0 <= nx < w and 0 <= ny < h and bg[ny * w + nx]
                        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
                    )
                    if touches_bg and is_soft_glow(*px[x, y][:3], glow_mode):
                        glow_visited[y * w + x] = 1
                        gq.append((x, y))
        while gq:
            x, y = gq.popleft()
            r, g, b, _ = px[x, y]
            lum = (r + g + b) / 3.0
            sat = max(r, g, b) - min(r, g, b)
            if glow_mode == "smoke":
                strength = max(0.0, min(1.0, (245.0 - lum) / 70.0))
                alpha = int(strength * 190)
                px[x, y] = (max(0, r - 40), max(0, g - 45), max(0, b - 48), alpha)
            else:
                dist = max(0.0, min(1.0, ((255.0 - min(r, g, b)) + sat * 0.5) / 130.0))
                alpha = int(min(220, dist * 235))
                if alpha > 0:
                    f = alpha / 255.0
                    nr = int(max(0, min(255, (r - 255 * (1 - f)) / max(0.25, f))))
                    ng = int(max(0, min(255, (g - 255 * (1 - f)) / max(0.25, f))))
                    nb = int(max(0, min(255, (b - 255 * (1 - f)) / max(0.25, f))))
                    px[x, y] = (nr, ng, nb, alpha)
                else:
                    px[x, y] = (0, 0, 0, 0)
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= nx < w and 0 <= ny < h:
                    idx = ny * w + nx
                    if not glow_visited[idx] and px[nx, ny][3] > 0 and is_soft_glow(*px[nx, ny][:3], glow_mode):
                        glow_visited[idx] = 1
                        gq.append((nx, ny))

    if defringe_white:
        for _pass in range(2):
            updates = []
            for y in range(1, h - 1):
                for x in range(1, w - 1):
                    r, g, b, a = px[x, y]
                    if a == 0:
                        continue
                    if not any(px[nx, ny][3] < 40 for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))):
                        continue
                    lum = (r + g + b) / 3.0
                    sat = max(r, g, b) - min(r, g, b)
                    if lum >= 205 and sat <= 34:
                        new_a = int(max(0, min(a, (242.0 - lum) / 48.0 * 255.0)))
                        if new_a < 18:
                            updates.append((x, y, (0, 0, 0, 0)))
                        else:
                            f = new_a / 255.0
                            nr = int(max(0, min(255, (r - 255 * (1 - f)) / max(0.3, f))))
                            ng = int(max(0, min(255, (g - 255 * (1 - f)) / max(0.3, f))))
                            nb = int(max(0, min(255, (b - 255 * (1 - f)) / max(0.3, f))))
                            updates.append((x, y, (nr, ng, nb, new_a)))
                    elif lum >= 175 and sat <= 28 and _pass == 0:
                        updates.append((x, y, (int(r * 0.72), int(g * 0.70), int(b * 0.68), a)))
            for x, y, val in updates:
                px[x, y] = val
    return im


def fit_slot(im, tw, th, pad_frac=0.05):
    px = im.load()
    w, h = im.size
    min_x, min_y, max_x, max_y = w, h, -1, -1
    for y in range(h):
        for x in range(w):
            if px[x, y][3] >= 28:
                if x < min_x: min_x = x
                if y < min_y: min_y = y
                if x > max_x: max_x = x
                if y > max_y: max_y = y
    if max_x < min_x:
        raise ValueError("Empty sprite!")
    crop = im.crop((max(0, min_x - 1), max(0, min_y - 1), min(w, max_x + 2), min(h, max_y + 2)))
    cw, ch = crop.size
    iw = int(tw * (1.0 - pad_frac * 2))
    ih = int(th * (1.0 - pad_frac * 2))
    scale = min(iw / cw, ih / ch)
    nw = max(1, int(round(cw * scale)))
    nh = max(1, int(round(ch * scale)))
    resized = crop.resize((nw, nh), Image.Resampling.LANCZOS)
    out = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    out.paste(resized, ((tw - nw) // 2, (th - nh) // 2), resized)
    return out


def defringe_green(im):
    """Softly clean 1px green fringe on stone architectural cutouts."""
    px = im.load()
    w, h = im.size
    updates = []
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            if any(px[nx, ny][3] < 40 for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))):
                if g > r + 10 and g > b + 20:
                    updates.append((x, y, (0, 0, 0, 0)))
                elif g > r + 4 and g > b + 12:
                    updates.append((x, y, (r, min(g, r + 2), b, int(a * 0.7))))
    for x, y, val in updates:
        px[x, y] = val
    return im


def extract_towers():
    sheet = Image.open(TOWERS_SHEET).convert("RGBA")
    sw, sh = sheet.size
    cw, ch = sw / 3, sh / 2
    glow_map = {"tower_catapult": "smoke", "tower_mage": "purple"}
    out = {}
    for ry, row in enumerate(TOWER_NAMES):
        for cx, name in enumerate(row):
            cell = sheet.crop((int(cx * cw) + 6, int(ry * ch) + 6, int((cx + 1) * cw) - 6, int((ry + 1) * ch) - 6))
            cut = flood_cutout(cell, is_white_bg, defringe_white=True, glow_mode=glow_map.get(name))
            out[name] = fit_slot(cut, 160, 160, pad_frac=0.05)
            print(f"cut {name} -> 160x160")
    return out


def extract_north_gate(bat):
    # Left lane north stone wall + curved arch (strictly cropped above goblin/gold text!)
    crop = bat.crop((22, 266, 368, 336)).convert("RGBA")
    w, h = crop.size
    px = crop.load()

    # Clean up blue pill shadow and sandy road strip above the stone arch (y < 14)
    for y in range(min(18, h)):
        for x in range(100, 246):
            r, g, b, _ = px[x, y]
            if b > r + 20 or is_road_sand(r, g, b) or (y < 12 and r >= 150 and g >= 120 and b <= 145):
                px[x, y] = (0, 0, 0, 0)

    def gate_bg(r, g, b):
        if is_grass_bg(r, g, b):
            return True
        if is_blue_pill(r, g, b):
            return True
        # Warm sandy road / light tan edge inside/under/above the arch
        if r >= 155 and g >= 124 and b <= 155 and (r - b) >= 34 and (r - g) >= 12:
            return True
        return False

    cut = flood_cutout(crop, gate_bg)
    # Remove any remaining tiny tan curb fragments hanging below y=62 inside central arch x=105..242
    px = cut.load()
    for y in range(max(0, h - 10), h):
        for x in range(100, 246):
            r, g, b, a = px[x, y]
            if a > 0 and r >= 150 and g >= 125 and b <= 145 and (r - b) >= 28:
                px[x, y] = (0, 0, 0, 0)
    cut = defringe_green(cut)
    out = cut.resize((360, 86), Image.Resampling.LANCZOS)
    print("cut north_gate -> 360x86")
    return out


def extract_battle_castle(bat, x0, x1, name):
    # Grab round turrets + stepped battlements + crown + Король + arched wooden door
    crop = bat.crop((x0, 956, x1, 1106)).convert("RGBA")
    cut = flood_cutout(crop, is_grass_bg)
    px = cut.load()
    w, h = cut.size

    # Clean road sand & subtle vertical curb lines above central battlements (x=108..240, y=0..22)
    for y in range(min(22, h)):
        for x in range(108, min(w, 240)):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            if is_road_sand(r, g, b) or (y < 14 and r >= 130 and g >= 110 and (r - b) >= 20):
                px[x, y] = (0, 0, 0, 0)
    # Clean any stray tile edge sliver at top-left/top-right above round turrets (y < 8)
    for y in range(min(8, h)):
        for x in range(w):
            if 68 <= x <= 122 or 224 <= x <= 278:
                continue
            px[x, y] = (0, 0, 0, 0)
    # Remove any isolated dark road-border pixels inside central upper notch (y=0..16, x=116..230)
    for y in range(min(18, h)):
        for x in range(116, min(w, 230)):
            r, g, b, a = px[x, y]
            if a > 0 and y < 14:
                px[x, y] = (0, 0, 0, 0)
    # Remove tiny leftover horizontal tile sliver above left parapet on right castle (y < 16, x in 68..122 if not turret)
    for y in range(min(12, h)):
        for x in range(60, 126):
            r, g, b, a = px[x, y]
            if a > 0 and not (x < 72):
                px[x, y] = (0, 0, 0, 0)

    cut = defringe_green(cut)
    out = cut.resize((360, 156), Image.Resampling.LANCZOS)
    print(f"cut {name} -> 360x156")
    return out


def extract_prep_castle(prep):
    # Bottom courtyard keep with 2 square crenellated turrets, tiny blue flags, crown & Король
    crop = prep.crop((182, 856, 574, 988)).convert("RGBA")
    cut = flood_cutout(crop, is_grass_bg)
    px = cut.load()
    w, h = cut.size

    # Trim central sandy road + subtle curb lines above the crown parapet (x=110..282, y=0..46)
    def road_or_curb(r, g, b):
        return is_road_sand(r, g, b) or (r >= 145 and g >= 118 and b <= 148 and (r - b) >= 28)

    q = deque()
    seen = bytearray(w * h)
    for x in range(108, min(w, 284)):
        if px[x, 0][3] > 0 and road_or_curb(*px[x, 0][:3]):
            seen[x] = 1
            q.append((x, 0))
            px[x, 0] = (0, 0, 0, 0)
    while q:
        x, y = q.popleft()
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < min(50, h) and not seen[ny * w + nx]:
                if px[nx, ny][3] > 0 and road_or_curb(*px[nx, ny][:3]):
                    seen[ny * w + nx] = 1
                    px[nx, ny] = (0, 0, 0, 0)
                    q.append((nx, ny))
    # Clear the tiny tan patch right above the center parapet (y < 40, x in 135..258)
    for y in range(min(40, h)):
        for x in range(132, min(w, 260)):
            r, g, b, a = px[x, y]
            if a > 0 and road_or_curb(r, g, b):
                px[x, y] = (0, 0, 0, 0)
    # Remove thin brown soil rim extending past far left/right corners near bottom (y > 108)
    for y in range(108, h):
        for x in list(range(0, 32)) + list(range(w - 32, w)):
            r, g, b, a = px[x, y]
            if a > 0 and r < 115 and g < 95 and b < 72:
                px[x, y] = (0, 0, 0, 0)

    cut = defringe_green(cut)
    out = cut.resize((380, 128), Image.Resampling.LANCZOS)
    print("cut castle_prep -> 380x128")
    return out


def extract_forest_bg(prep):
    # Stage forest band around the centered sunlit field (y=210..1015, x=0..756)
    band = prep.crop((0, 210, 756, 1015)).convert("RGB")
    bw, bh = band.size  # 756 x 805

    # Soft feathered center mask covering the entire board AND top blue pill completely
    mask_l = Image.new("L", (bw, bh), 0)
    md = ImageDraw.Draw(mask_l)
    md.rounded_rectangle([160, 0, 596, 796], radius=28, fill=255)
    mask_l = mask_l.filter(ImageFilter.GaussianBlur(radius=18))

    center_floor = Image.new("RGB", (bw, bh), (29, 43, 22))
    cp = center_floor.load()
    for y in range(bh):
        for x in range(bw):
            dx = (x - bw / 2) / (bw / 2)
            dy = (y - bh / 2) / (bh / 2)
            d = math.sqrt(dx * dx + dy * dy)
            f = max(0.75, min(1.08, 1.04 - d * 0.22))
            cp[x, y] = (int(29 * f), int(43 * f), int(22 * f))

    merged = Image.composite(center_floor, band, mask_l)
    mp = merged.load()
    for y in range(56):
        t = y / 56.0
        for x in range(bw):
            r, g, b = mp[x, y]
            k = 0.62 + 0.38 * t
            mp[x, y] = (int(r * k), int(g * k), int(b * k))

    out = merged.resize((420, 448), Image.Resampling.LANCZOS)
    bg_path = os.path.join(OUT_DIR, "forest_bg.webp")
    out.save(bg_path, "WEBP", quality=78, method=6)
    kb = os.path.getsize(bg_path) / 1024.0
    print(f"Saved {bg_path} ({out.size[0]}x{out.size[1]}, {kb:.1f} KB)")
    return out


def main():
    prep = Image.open(PREP_REF).convert("RGB")
    bat = Image.open(BAT_REF).convert("RGB")

    towers = extract_towers()
    north_gate = extract_north_gate(bat)
    castle_blue = extract_battle_castle(bat, 22, 368, "castle_blue")
    castle_red = extract_battle_castle(bat, 387, 733, "castle_red")
    castle_prep = extract_prep_castle(prep)
    forest_bg = extract_forest_bg(prep)

    # Atlas layout (compact RGBA):
    # Width = 736 (2 * 360 + 3 * 4)
    # Row 0: 3 towers (160x160)
    # Row 1: 3 towers (160x160)
    # Row 2: north_gate (360x92) + blank
    # Row 3: castle_blue (360x156) + castle_red (360x156)
    # Row 4: castle_prep (380x132)
    pad = 4
    atlas_w = 2 * 360 + 3 * pad  # 732
    atlas_h = 2 * 160 + 92 + 156 + 132 + 6 * pad  # 724
    atlas = Image.new("RGBA", (atlas_w, atlas_h), (0, 0, 0, 0))
    rects = {}

    # Pack towers neatly on rows 0-1 (4 + 2? No, 4*160+5*4=660 fits in 732!)
    t_names = [n for r in TOWER_NAMES for n in r]
    x, y = pad, pad
    for i, name in enumerate(t_names[:4]):
        atlas.paste(towers[name], (x, y))
        rects[name] = [x, y, 160, 160]
        x += 160 + pad
    y += 160 + pad
    x = pad
    for name in t_names[4:]:
        atlas.paste(towers[name], (x, y))
        rects[name] = [x, y, 160, 160]
        x += 160 + pad
    # Fit north_gate right next to the remaining 2 towers! (2*160=320, remaining=400 -> 360x92 fits!)
    atlas.paste(north_gate, (x, y + 37))
    rects["north_gate"] = [x, y + 37, 360, 86]

    y += 160 + pad
    atlas.paste(castle_blue, (pad, y))
    rects["castle_blue"] = [pad, y, 360, 156]
    atlas.paste(castle_red, (pad + 360 + pad, y))
    rects["castle_red"] = [pad + 360 + pad, y, 360, 156]

    y += 156 + pad
    atlas.paste(castle_prep, (pad, y))
    rects["castle_prep"] = [pad, y, 380, 128]

    # Crop tight height
    final_h = y + 128 + pad
    atlas = atlas.crop((0, 0, atlas_w, final_h))

    webp_path = os.path.join(OUT_DIR, "atlas.webp")
    json_path = os.path.join(OUT_DIR, "atlas.json")
    atlas.save(webp_path, "WEBP", quality=84, method=6)
    with open(json_path, "w", encoding="utf8") as f:
        json.dump(rects, f, separators=(",", ":"))
    kb = os.path.getsize(webp_path) / 1024.0
    print(f"Saved {webp_path} ({atlas_w}x{final_h}, {kb:.1f} KB)")

    # Build QA contact sheet
    os.makedirs(os.path.dirname(QA_PATH), exist_ok=True)
    qa = Image.new("RGBA", (820, 620), (31, 42, 24, 255))
    d = ImageDraw.Draw(qa)
    # Grass strip for architecture QA
    d.rectangle([10, 10, 390, 610], fill=(134, 176, 89, 255))
    qa.alpha_composite(north_gate, (20, 20))
    qa.alpha_composite(castle_blue, (20, 130))
    qa.alpha_composite(castle_red, (20, 300))
    qa.alpha_composite(castle_prep.resize((360, 125), Image.Resampling.LANCZOS), (20, 472))
    # Forest bg preview on right
    qa.paste(forest_bg.resize((400, 427), Image.Resampling.LANCZOS), (410, 10))
    # 6 towers on grass below forest preview
    for i, name in enumerate(t_names):
        tx = 412 + (i % 3) * 132
        ty = 452 + (i // 3) * 80
        d.rectangle([tx, ty, tx + 124, ty + 74], fill=(134, 176, 89, 255))
        qa.alpha_composite(towers[name].resize((70, 70), Image.Resampling.LANCZOS), (tx + 27, ty + 2))

    qa.convert("RGB").save(QA_PATH, "PNG")
    print(f"Saved QA contact sheet: {QA_PATH}")


if __name__ == "__main__":
    main()
