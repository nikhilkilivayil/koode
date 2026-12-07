# Draws Koode's icons: the app icon (PNG + ICNS) and the menu bar template icon.
# Run once; the results are kept in assets/.
from PIL import Image, ImageDraw, ImageFilter
import pathlib

out = pathlib.Path(__file__).resolve().parents[1] / 'assets'
out.mkdir(exist_ok=True)

def app_icon(size=1024):
    scale = 4
    s = size * scale
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    # background plate with the usual macOS margins and corner radius
    margin = int(s * 0.098)
    plate = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    top, bottom = (46, 36, 62), (17, 14, 23)
    grad = Image.new('RGBA', (1, s))
    for y in range(s):
        t = y / (s - 1)
        grad.putpixel((0, y), tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,))
    grad = grad.resize((s, s))
    mask = Image.new('L', (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([margin, margin, s - margin, s - margin], radius=int(s * 0.185), fill=255)
    plate.paste(grad, (0, 0), mask)
    # soft shadow under the plate
    shadow = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle([margin, margin + int(s * 0.012), s - margin, s - margin + int(s * 0.012)], radius=int(s * 0.185), fill=(0, 0, 0, 110))
    shadow = shadow.filter(ImageFilter.GaussianBlur(s * 0.012))
    img = Image.alpha_composite(img, shadow)
    img = Image.alpha_composite(img, plate)
    d = ImageDraw.Draw(img)
    # the mark: a lamp-amber round and an open round beside it, overlapping
    cy = s * 0.5
    r1 = s * 0.185
    c1 = s * 0.408
    d.ellipse([c1 - r1, cy - r1, c1 + r1, cy + r1], fill=(242, 165, 65, 255))
    r2 = s * 0.165
    c2 = s * 0.592
    w = int(s * 0.046)
    d.ellipse([c2 - r2, cy - r2, c2 + r2, cy + r2], outline=(243, 239, 232, 255), width=w)
    return img.resize((size, size), Image.LANCZOS)

def tray(size):
    scale = 8
    s = size * scale
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    cy = s / 2
    r1 = s * 0.27
    c1 = s * 0.36
    d.ellipse([c1 - r1, cy - r1, c1 + r1, cy + r1], fill=(0, 0, 0, 255))
    r2 = s * 0.24
    c2 = s * 0.66
    # knock the ring's inside out of the solid round so the overlap reads in one colour
    hole = Image.new('L', (s, s), 0)
    ImageDraw.Draw(hole).ellipse([c2 - r2, cy - r2, c2 + r2, cy + r2], fill=255)
    cleared = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    img = Image.composite(cleared, img, hole)
    ImageDraw.Draw(img).ellipse([c2 - r2, cy - r2, c2 + r2, cy + r2], outline=(0, 0, 0, 255), width=int(s * 0.085))
    return img.resize((size, size), Image.LANCZOS)

icon = app_icon()
icon.save(out / 'icon.png')
icon.save(out / 'icon.icns', sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])
tray(18).save(out / 'trayTemplate.png')
tray(36).save(out / 'trayTemplate@2x.png')
print('icons written to', out)
