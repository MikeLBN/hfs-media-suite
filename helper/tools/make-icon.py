"""Makes helper/app.ico: the HFS Media Suite icon (a screen with a play triangle, #F5F6F7 on #242632),
drawn at each icon size so the small ones stay crisp.  python make-icon.py  (needs Pillow)"""
import os
from PIL import Image, ImageDraw

BG, FG = (36, 38, 50, 255), (245, 246, 247, 255)
SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]

def draw(size):
    s = 8  # supersample
    n = size * s
    im = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    # rounded square, like the app's adaptive icon on a phone
    d.rounded_rectangle([0, 0, n - 1, n - 1], radius=int(n * 0.22), fill=BG)
    # the app's foreground, from its 108-unit canvas (units 18..90 show on a phone); small sizes zoom in a little
    # and keep the screen's outline a whole pixel or more, so it stays a screen and not a smudge
    crop0, crop = (24.0, 60.0) if size <= 24 else (21.0, 66.0) if size < 48 else (18.0, 72.0)
    k = n / crop
    p = lambda x, y: ((x - crop0) * k, (y - crop0) * k)
    line_px = {16: 1.0, 20: 1.25, 24: 1.5, 32: 2.0, 40: 2.25}.get(size, size * 2.6 / crop)
    w = line_px * s
    x0, y0 = p(32, 40); x1, y1 = p(76, 68)
    r = 4 * k + w / 2  # the outline as a filled frame: outer rounded rectangle, then the inside cut back out
    d.rounded_rectangle([x0 - w / 2, y0 - w / 2, x1 + w / 2, y1 + w / 2], radius=r, fill=FG)
    d.rounded_rectangle([x0 + w / 2, y0 + w / 2, x1 - w / 2, y1 - w / 2], radius=max(0, r - w), fill=BG)
    # play triangle (49,47.5) (49,60.5) (60,54), a touch larger at small sizes
    g = 1.0 if size >= 48 else 1.15
    cx, cy = 53.5, 54.0
    tri = [p(cx + (x - cx) * g, cy + (y - cy) * g) for x, y in [(49, 47.5), (49, 60.5), (60, 54)]]
    d.polygon(tri, fill=FG)
    return im.resize((size, size), Image.BOX)

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app.ico")
images = [draw(sz) for sz in SIZES]
images[-1].save(out, format="ICO", sizes=[(sz, sz) for sz in SIZES], append_images=images[:-1])
print("wrote", os.path.normpath(out))
