"""Turn the GTSRB parquet mirror into the photo folders prepare.js reads.

Usage: unpack.py <photos.parquet> <index.csv> train|test <out-dir>
The parquet file has no file names; the index supplies them, and every row is checked against it.
"""
import sys, io, os, csv
import pyarrow.parquet as pq
from PIL import Image
src, index, kind, out = sys.argv[1:5]
KEYS = ["Width", "Height", "Roi.X1", "Roi.Y1", "Roi.X2", "Roi.Y2", "ClassId"]
idx = list(csv.DictReader(open(index)))
f = pq.ParquetFile(src); assert f.metadata.num_rows == len(idx)
rows, i = {}, 0
for b in f.iter_batches(500):
    for r in b.to_pylist():
        q = idx[i]; i += 1
        assert all(int(r[k]) == int(q[k]) for k in KEYS), f"row {i} differs from the index"
        im = Image.open(io.BytesIO(r["Path"]["bytes"])).convert("RGB"); assert im.size == (int(q["Width"]), int(q["Height"]))
        c = int(q["ClassId"]); stem = os.path.splitext(os.path.basename(q["Path"]))[0]
        name = ("_".join(stem.split("_")[-2:]) if kind == "train" else stem) + ".ppm"
        d = f"{out}/Images/{c:05d}" if kind == "train" else f"{out}/Images"
        os.makedirs(d, exist_ok=True); assert not os.path.exists(f"{d}/{name}"); im.save(f"{d}/{name}")
        rows.setdefault(c if kind == "train" else 0, []).append([name] + [r[k] for k in KEYS])
for c, rs in rows.items():
    with open(f"{out}/Images/{c:05d}/GT-{c:05d}.csv" if kind == "train" else f"{out}/gt.csv", "w", newline="") as h:
        w = csv.writer(h, delimiter=";"); w.writerow(["Filename"] + KEYS); w.writerows(sorted(rs))
print(kind, i, "images, every row matches the index")
