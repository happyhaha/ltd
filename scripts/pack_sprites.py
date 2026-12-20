#!/usr/bin/env python3
"""Cut out 12 hand-painted sprites from white-background sheets and pack into src/assets/atlas.webp + atlas.json."""
import json
import os
from collections import deque
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "src", "assets")
os.makedirs(OUT_DIR, exist_ok=True)

TOWERS_SHEET = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/f12634c7-e863-4b6f-a60e-5e78ba85d192/sheet_towers_1797800513316.jpg"
ENEMIES_SHEET = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/f12634c7-e863-4b6f-a60e-5e78ba85d192/sheet_enemies_a_1797800517113.jpg"
QA_PATH = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/f12634c7-e863-4b6f-a60e-5e78ba85d192/scratch/atlas_qa.png"

TOWER_NAMES = [
    ["tower_crossbow", "tower_catapult", "tower_stone"],
    ["tower_mage", "tower_frost", "tower_banner"],
]
ENEMY_NAMES = [
    ["enemy_goblin", "enemy_wolf", "enemy_berserk"],
    ["enemy_shaman", "enemy_knight", "enemy_warlock"],
]


def is_bg_pixel(r, g, b):
    mx = max(r, g, b)
    mn = min(r, g, b)
    sat = mx - mn
    # White / very light near-neutral background
    if r >= 232 and g >= 232 and b >= 232 and sat <= 24:
        return True
    # Slight JPEG noise around pure white
    if mx >= 246 and sat <= 14:
        return True
    return False


def is_soft_glow(r, g, b, glow_mode):
    if not glow_mode:
        return False
    mx = max(r, g, b)
    mn = min(r, g, b)
    sat = mx - mn
    # Tinted light halos (purple mage/warlock, green shaman, warm smoke on catapult)
    if glow_mode == "smoke" and mx >= 188 and sat <= 28:
        return True
    if glow_mode == "purple" and mx >= 210 and (b >= g + 10 or r >= g + 10):
        return True
    if glow_mode == "green" and mx >= 210 and g >= r + 8 and g >= b + 6:
        return True
    return False


def cutout_cell(cell_img, target_size, glow_mode=None, pad_frac=0.05):
    im = cell_img.convert("RGBA")
    w, h = im.size
    px = im.load()

    # 1. BFS flood fill from cell borders to identify exterior background
    bg = bytearray(w * h)
    q = deque()

    def try_seed(x, y):
        idx = y * w + x
        if bg[idx]:
            return
        r, g, b, _ = px[x, y]
        if is_bg_pixel(r, g, b):
            bg[idx] = 1
            q.append((x, y))

    for x in range(w):
        try_seed(x, 0)
        try_seed(x, h - 1)
    for y in range(h):
        try_seed(0, y)
        try_seed(w - 1, y)

    while q:
        x, y = q.popleft()
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if bg[idx]:
                    continue
                r, g, b, _ = px[nx, ny]
                if is_bg_pixel(r, g, b):
                    bg[idx] = 1
                    q.append((nx, ny))

    # Apply exterior transparency
    for y in range(h):
        row = y * w
        for x in range(w):
            if bg[row + x]:
                px[x, y] = (0, 0, 0, 0)

    # 2. Soft glow transparency for smoky/magical outer fringes adjacent to bg
    if glow_mode:
        # Multi-pass fade of light tinted pixels connected to exterior transparency
        glow_visited = bytearray(bg)
        gq = deque()
        for y in range(h):
            for x in range(w):
                if not bg[y * w + x]:
                    r, g, b, a = px[x, y]
                    if a == 0:
                        continue
                    touches_bg = False
                    for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                        if 0 <= nx < w and 0 <= ny < h and bg[ny * w + nx]:
                            touches_bg = True
                            break
                    if touches_bg and is_soft_glow(r, g, b, glow_mode):
                        glow_visited[y * w + x] = 1
                        gq.append((x, y))
        while gq:
            x, y = gq.popleft()
            r, g, b, _ = px[x, y]
            lum = (r + g + b) / 3.0
            sat = max(r, g, b) - min(r, g, b)
            if glow_mode == "smoke":
                # Convert light grey smoke against white into translucent dark-warm smoke
                strength = max(0.0, min(1.0, (245.0 - lum) / 70.0))
                alpha = int(strength * 190)
                px[x, y] = (max(0, r - 40), max(0, g - 45), max(0, b - 48), alpha)
            else:
                # Preserve vibrant magic tint against white as translucent color
                dist = max(0.0, min(1.0, ((255.0 - min(r, g, b)) + sat * 0.5) / 130.0))
                alpha = int(min(220, dist * 235))
                if alpha > 0:
                    # Slight un-premultiply from white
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
                    if not glow_visited[idx]:
                        nr, ng, nb, na = px[nx, ny]
                        if na > 0 and is_soft_glow(nr, ng, nb, glow_mode):
                            glow_visited[idx] = 1
                            gq.append((nx, ny))

    # 3. 2-pass edge de-fringe to eliminate anti-aliased white halos
    for _pass in range(2):
        updates = []
        for y in range(1, h - 1):
            for x in range(1, w - 1):
                r, g, b, a = px[x, y]
                if a == 0:
                    continue
                # Check if adjacent to a transparent/translucent pixel
                has_trans = False
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                    if px[nx, ny][3] < 40:
                        has_trans = True
                        break
                if not has_trans:
                    continue
                lum = (r + g + b) / 3.0
                sat = max(r, g, b) - min(r, g, b)
                if lum >= 205 and sat <= 34:
                    # Anti-aliased halo blended with white -> fade out & darken slightly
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
                    # Mild outer fringe darkening toward outline tone
                    updates.append((x, y, (int(r * 0.72), int(g * 0.70), int(b * 0.68), a)))
        for x, y, val in updates:
            px[x, y] = val

    # 4. Find main content bounding box ignoring tiny isolated speckles (alpha < 25)
    min_x, min_y, max_x, max_y = w, h, -1, -1
    for y in range(h):
        for x in range(w):
            if px[x, y][3] >= 28:
                if x < min_x: min_x = x
                if y < min_y: min_y = y
                if x > max_x: max_x = x
                if y > max_y: max_y = y
    if max_x < min_x:
        raise ValueError("Empty sprite cutout!")

    crop = im.crop((max(0, min_x - 2), max(0, min_y - 2), min(w, max_x + 3), min(h, max_y + 3)))
    cw, ch = crop.size
    inner = int(target_size * (1.0 - pad_frac * 2))
    scale = min(inner / cw, inner / ch)
    nw = max(1, int(round(cw * scale)))
    nh = max(1, int(round(ch * scale)))
    resized = crop.resize((nw, nh), Image.Resampling.LANCZOS)

    slot = Image.new("RGBA", (target_size, target_size), (0, 0, 0, 0))
    slot.paste(resized, ((target_size - nw) // 2, (target_size - nh) // 2), resized)
    return slot


def extract_grid(path, names, target_size, glow_map):
    sheet = Image.open(path).convert("RGBA")
    sw, sh = sheet.size
    rows = len(names)
    cols = len(names[0])
    out = {}
    cw = sw / cols
    ch = sh / rows
    for ry in range(rows):
        for cx in range(cols):
            name = names[ry][cx]
            x0 = int(round(cx * cw)) + 6
            y0 = int(round(ry * ch)) + 6
            x1 = int(round((cx + 1) * cw)) - 6
            y1 = int(round((ry + 1) * ch)) - 6
            cell = sheet.crop((x0, y0, x1, y1))
            out[name] = cutout_cell(cell, target_size, glow_mode=glow_map.get(name))
            print(f"cut {name}: {cell.size} -> {target_size}x{target_size}")
    return out


def main():
    sprites = {}
    sprites.update(extract_grid(
        TOWERS_SHEET, TOWER_NAMES, 160,
        {"tower_catapult": "smoke", "tower_mage": "purple"},
    ))
    sprites.update(extract_grid(
        ENEMIES_SHEET, ENEMY_NAMES, 128,
        {"enemy_shaman": "green", "enemy_warlock": "purple"},
    ))

    # Pack into compact atlas:
    # Row 0: 3 towers (480x160)
    # Row 1: 3 towers (480x160)
    # Row 2: 4 enemies? Even cleaner: 4 cols of 128 = 512px wide!
    # Row 0 (y=0..160): tower_crossbow, tower_catapult, tower_stone (3*164 = 492)
    # Row 1 (y=164..324): tower_mage, tower_frost, tower_banner (3*164 = 492)
    # Row 2 (y=328..456): goblin, wolf, berserk, shaman (4*132 = 528) -> let's use width 532, 2x3 towers centered + 3x2 enemies or 4+2
    # Super compact: 512 wide? No, 3*160+4*4 = 496 wide for towers, 3*128+4*4 = 400 wide for enemies -> 496 x 608!
    pad = 4
    atlas_w = 3 * 160 + 4 * pad  # 496
    atlas_h = 2 * 160 + 2 * 128 + 5 * pad  # 596
    atlas = Image.new("RGBA", (atlas_w, atlas_h), (0, 0, 0, 0))
    rects = {}

    y = pad
    for row in TOWER_NAMES:
        x = pad
        for name in row:
            atlas.paste(sprites[name], (x, y))
            rects[name] = [x, y, 160, 160]
            x += 160 + pad
        y += 160 + pad

    for row in ENEMY_NAMES:
        x = pad
        for name in row:
            atlas.paste(sprites[name], (x, y))
            rects[name] = [x, y, 128, 128]
            x += 128 + pad
        y += 128 + pad

    webp_path = os.path.join(OUT_DIR, "atlas.webp")
    json_path = os.path.join(OUT_DIR, "atlas.json")
    atlas.save(webp_path, "WEBP", quality=84, method=6)
    with open(json_path, "w", encoding="utf8") as f:
        json.dump(rects, f, separators=(",", ":"))

    kb = os.path.getsize(webp_path) / 1024.0
    print(f"\nSaved {webp_path} ({atlas_w}x{atlas_h}, {kb:.1f} KB)")

    # Build QA contact sheet on green grass (#6f9a4a) & sandy road (#c9a46c)
    os.makedirs(os.path.dirname(QA_PATH), exist_ok=True)
    qa = Image.new("RGBA", (6 * 136 + 16, 4 * 136 + 16), (31, 42, 24, 255))
    draw = ImageDraw.Draw(qa)
    all_names = [n for r in TOWER_NAMES for n in r] + [n for r in ENEMY_NAMES for n in r]
    for idx, name in enumerate(all_names):
        col = idx % 6
        row = idx // 6
        bg_col = (111, 154, 74, 255) if col % 2 == 0 else (150, 188, 105, 255)
        ox = 8 + col * 136
        oy = 8 + row * 136
        draw.rectangle([ox, oy, ox + 128, oy + 128], fill=bg_col)
        sp = sprites[name].resize((120, 120), Image.Resampling.LANCZOS)
        qa.alpha_composite(sp, (ox + 4, oy + 4))
        # Also show road background strip below
        oy2 = 8 + (row + 2) * 136
        draw.rectangle([ox, oy2, ox + 128, oy2 + 128], fill=(201, 164, 108, 255))
        qa.alpha_composite(sp, (ox + 4, oy2 + 4))

    qa.convert("RGB").save(QA_PATH, "PNG")
    print(f"Saved QA contact sheet: {QA_PATH}")


if __name__ == "__main__":
    main()
