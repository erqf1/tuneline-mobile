# Erzeugt App-Symbole und Startbilder für Android und iOS aus tools/icon.png.
# Aufruf: python tools/icons.py
import glob
import pathlib

from PIL import Image, ImageChops, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
RES = ROOT / 'android' / 'app' / 'src' / 'main' / 'res'
IOS = ROOT / 'ios' / 'App' / 'App' / 'Assets.xcassets'
BG = (20, 22, 27)  # dunkler Hintergrund wie in der App

src = Image.open(ROOT / 'tools' / 'icon.png').convert('RGBA')
box = src.getbbox()
tile = src.crop(box)  # abgerundetes Quadrat ohne Rand
T = tile.size[0]


def glyph(size):
    """Nur die weiße Note (als Maske), in Kachelgröße size"""
    t = tile.resize((size, size), Image.LANCZOS)
    r, g, b, a = t.split()
    low = ImageChops.darker(ImageChops.darker(r, g), b)  # weiß = alle Kanäle hoch
    mask = low.point(lambda v: max(0, min(255, (v - 120) * 255 // 110)))
    white = Image.new('RGBA', (size, size), (255, 255, 255, 255))
    white.putalpha(ImageChops.multiply(mask, a))
    return white


def gradient(size):
    """Grüner Verlauf wie das Symbol, randlos"""
    a, b = (146, 210, 48), (74, 132, 16)
    im = Image.new('RGBA', (size, size))
    px = im.load()
    for y in range(size):
        for x in range(size):
            f = (x + y) / (2 * (size - 1))
            px[x, y] = tuple(round(a[i] + (b[i] - a[i]) * f) for i in range(3)) + (255,)
    return im


def full(size, scale=1.0):
    """Quadrat ohne Transparenz (iOS, rundes Android-Symbol)"""
    im = gradient(size)
    n = round(size * scale)
    im.alpha_composite(glyph(n), ((size - n) // 2, (size - n) // 2))
    return im


DENS = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}
for d, k in DENS.items():
    folder = RES / f'mipmap-{d}'
    n = round(48 * k)
    # klassisches Symbol: abgerundete Kachel mit etwas Rand
    legacy = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    inner = round(n * 0.86)
    legacy.alpha_composite(tile.resize((inner, inner), Image.LANCZOS), ((n - inner) // 2, (n - inner) // 2))
    legacy.save(folder / 'ic_launcher.png')
    # rund
    rnd = full(n, 0.8)
    m = Image.new('L', (n * 4, n * 4), 0)
    ImageDraw.Draw(m).ellipse((0, 0, n * 4 - 1, n * 4 - 1), fill=255)
    rnd.putalpha(m.resize((n, n), Image.LANCZOS))
    rnd.save(folder / 'ic_launcher_round.png')
    # adaptiv: Vordergrund 108dp, sichtbarer Bereich ~72dp
    fg_n = round(108 * k)
    fg = Image.new('RGBA', (fg_n, fg_n), (0, 0, 0, 0))
    gs = round(72 * k)
    fg.alpha_composite(glyph(gs), ((fg_n - gs) // 2, (fg_n - gs) // 2))
    fg.save(folder / 'ic_launcher_foreground.png')

(RES / 'drawable' / 'ic_launcher_background.xml').write_text('''<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <gradient android:angle="315" android:startColor="#FF92D230" android:endColor="#FF4A8410" />
</shape>
''', encoding='utf-8')
ad = RES / 'mipmap-anydpi-v26'
for name in ('ic_launcher.xml', 'ic_launcher_round.xml'):
    (ad / name).write_text('''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
''', encoding='utf-8')


def splash(w, h):
    im = Image.new('RGBA', (w, h), BG + (255,))
    n = round(min(w, h) * 0.22)
    im.alpha_composite(tile.resize((n, n), Image.LANCZOS), ((w - n) // 2, (h - n) // 2))
    return im.convert('RGB')


for f in glob.glob(str(RES / '*' / 'splash.png')):
    w, h = Image.open(f).size
    splash(w, h).save(f)

full(1024, 0.86).convert('RGB').save(IOS / 'AppIcon.appiconset' / 'AppIcon-512@2x.png')
for f in glob.glob(str(IOS / 'Splash.imageset' / '*.png')):
    splash(2732, 2732).save(f)
print('fertig')
