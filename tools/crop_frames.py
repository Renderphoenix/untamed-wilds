# Crop animated (vertical strip) textures to their first square frame, or upscale an image.
# usage: python crop_frames.py crop <src> <dst> | upscale <src> <dst> <size>
import sys
from PIL import Image

mode, src, dst = sys.argv[1], sys.argv[2], sys.argv[3]
im = Image.open(src).convert("RGBA")
if mode == "crop":
    w, h = im.size
    im = im.crop((0, 0, w, min(w, h)))
else:
    s = int(sys.argv[4])
    im = im.resize((s, s), Image.NEAREST)
im.save(dst)
