# アプリのアイコンを作る（白い地に、階段状のバー3本。最後の1本だけ橙）
# 出力：build/icon.icns（Mac）、build/icon.ico（Windows）、build/icon.png（1024px、確認用）
# 使い方：python3 scripts/make-icon.py
import os, shutil, subprocess, tempfile
from PIL import Image, ImageDraw, ImageFilter

CARD, BAR, ACCENT = '#FFFFFF', '#1F2430', '#FF7A45'
# 128を一辺とした図形（モックと同じ座標）
# 白い札を濃紺の地に置くと、小さく表示したとき濃紺が黒い縁に見えるので、地は白だけにする
SHAPES = [
    ((0, 0, 128, 128), 29, CARD),
    ((24, 32, 70, 48), 8, BAR),
    ((42, 56, 88, 72), 8, BAR),
    ((62, 80, 102, 96), 8, ACCENT),
]

def art(size: int) -> Image.Image:
    """図形を size 四方に描く（4倍で描いて縮め、縁をなめらかにする）"""
    big = size * 4
    s = big / 128
    im = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for (x0, y0, x1, y1), r, c in SHAPES:
        d.rounded_rectangle((x0 * s, y0 * s, x1 * s, y1 * s), radius=r * s, fill=c)
    return im.resize((size, size), Image.LANCZOS)

def mac(size: int = 1024) -> Image.Image:
    """Mac：macOSのアイコンの決まり（1024四方に824四方の絵、薄い影）"""
    inner = round(size * 824 / 1024)
    off = (size - inner) // 2
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    shadow = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    a = art(inner)
    shadow.paste((0, 0, 0, 70), (off, off + round(size * 0.012)), a)
    shadow = shadow.filter(ImageFilter.GaussianBlur(size * 0.012))
    canvas.alpha_composite(shadow)
    canvas.alpha_composite(a, (off, off))
    return canvas

def win(size: int = 256) -> Image.Image:
    """Windows：余白は少しだけ"""
    inner = round(size * 0.94)
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    canvas.alpha_composite(art(inner), ((size - inner) // 2, (size - inner) // 2))
    return canvas

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build')
os.makedirs(root, exist_ok=True)
mac().save(os.path.join(root, 'icon.png'))

# icns：iconset を作って iconutil で固める
tmp = tempfile.mkdtemp()
try:
    iconset = os.path.join(tmp, 'icon.iconset')
    os.makedirs(iconset)
    for px in (16, 32, 128, 256, 512):
        mac(px).save(os.path.join(iconset, f'icon_{px}x{px}.png'))
        mac(px * 2).save(os.path.join(iconset, f'icon_{px}x{px}@2x.png'))
    subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', os.path.join(root, 'icon.icns')], check=True)
finally:
    shutil.rmtree(tmp)

# ico：大きさごとに描き分けて1つにまとめる
sizes = [16, 24, 32, 48, 64, 128, 256]
imgs = [win(px) for px in sizes]
imgs[-1].save(os.path.join(root, 'icon.ico'), sizes=[(px, px) for px in sizes], append_images=imgs[:-1])
print('作成:', ', '.join(sorted(os.listdir(root))))
