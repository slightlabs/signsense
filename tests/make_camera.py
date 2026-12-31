"""Make the fake camera film for browser.js: a 50 sign approaching. Usage: make_camera.py <scene.ppm> <sign.png> <out.y4m>"""
import sys
from PIL import Image

scene, sign, out = sys.argv[1:4]
bg = Image.open(scene).convert("RGB").resize((1280, 720)); sign = Image.open(sign).convert("RGBA")
with open(out, "wb") as o:
    o.write(b"YUV4MPEG2 W1280 H720 F10:1 Ip A1:1 C420jpeg\n")
    for k in range(80):
        im = bg.copy()
        if 20 <= k < 60:
            w = int(16 + (k - 20) * 1.5); s = sign.resize((w, w), Image.LANCZOS); im.paste(s, (900 + (k - 20) * 5, 300 - (k - 20) * 3), s)
        y, cb, cr = im.convert("YCbCr").split()
        o.write(b"FRAME\n" + y.tobytes() + cb.resize((640, 360)).tobytes() + cr.resize((640, 360)).tobytes())
