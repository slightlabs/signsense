"""Train the sign classifier and export it for docs/detector.js.

Usage: train.py <crops-dir> <font.ttf> <out-dir>
"""
import glob, json, os, sys, time
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from PIL import Image, ImageDraw, ImageFont

crops, font_path, out = sys.argv[1:4]
CLASSES = ['none', 'stop', 'giveway', 'noentry', '10', '20', '30', '40', '50', '60', '70', '80', '90', '100', '110']
CH = [24, 48, 96]
rng = np.random.default_rng(1); torch.manual_seed(1)

def load(name):
    parts = sorted(glob.glob(f"{crops}/{name}-*.x"))   # scenes are prepared in parallel parts
    if parts: return tuple(map(np.concatenate, zip(*(load(os.path.basename(p)[:-2]) for p in parts))))
    x = np.fromfile(f"{crops}/{name}.x", np.uint8).reshape(-1, 3, 32, 32)
    return x, np.fromfile(f"{crops}/{name}.y", np.uint8).astype(np.int64), np.fromfile(f"{crops}/{name}.g", np.int32)

DEJAVU = "/usr/share/fonts/truetype/dejavu/"
TRAIN_FONTS = [(font_path, w) for w in (600, 700, 800, 900)] + [(DEJAVU + "DejaVuSansCondensed-Bold.ttf", None)]
HELD_OUT = [("/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf", None)]

def nz_sign(text, fonts, backgrounds):
    """NZ R1-1: white disc, red border 1/6 of the diameter, black numerals. Drawn large, then shrunk."""
    S = 192
    bg = backgrounds[rng.integers(len(backgrounds))].transpose(1, 2, 0)
    im = Image.fromarray(bg).resize((S, S), Image.BICUBIC); d = ImageDraw.Draw(im)
    m = S * 0.5 / 1.16; c = S / 2
    red = (int(rng.integers(150, 235)), int(rng.integers(10, 60)), int(rng.integers(15, 65)))
    white = tuple(int(v) for v in rng.integers(205, 256) - rng.integers(0, 14, 3))
    d.ellipse((c - m, c - m, c + m, c + m), fill=red)
    r = m * (1 - rng.uniform(0.27, 0.36)); d.ellipse((c - r, c - r, c + r, c + r), fill=white)
    path, weight = fonts[rng.integers(len(fonts))]
    f = ImageFont.truetype(path, 200)
    if weight: f.set_variation_by_axes([weight])
    x0, y0, x1, y1 = f.getbbox(text)
    t = Image.new("L", (int(x1 - x0) + 4, int(y1 - y0) + 4)); ImageDraw.Draw(t).text((2 - x0, 2 - y0), text, font=f, fill=255)
    h = r * rng.uniform(0.85, 1.12); w = t.width * h / t.height
    w = min(w * rng.uniform(0.8, 1.1), r * (1.72 if len(text) == 3 else 1.5))
    t = t.resize((max(1, int(w)), max(1, int(h))), Image.LANCZOS)
    im.paste((int(rng.integers(5, 45)),) * 3, (int(c - t.width / 2), int(c - t.height / 2)), t)
    return np.asarray(im.resize((32, 32), Image.BOX)).transpose(2, 0, 1)

def synth(n, fonts, bgs):
    xs, ys = [], []
    for k in range(4, len(CLASSES)):
        # 10, 40, 90 and 110 have no real photos, so they get more drawn ones.
        for _ in range(n * (4 if CLASSES[k] in ('10', '40', '90', '110') else 1)):
            xs.append(nz_sign(CLASSES[k], fonts, bgs)); ys.append(k)
    return np.stack(xs), np.array(ys)

class Net(nn.Module):
    def __init__(s):
        super().__init__(); c = [3] + CH
        s.conv = nn.ModuleList(nn.Conv2d(c[i], c[i + 1], 3, padding=1) for i in range(3))
        s.bn = nn.ModuleList(nn.BatchNorm2d(v) for v in CH)
        s.f0, s.f1 = nn.Linear(CH[-1] * 16, 128), nn.Linear(128, len(CLASSES))
    def forward(s, x):
        for c, b in zip(s.conv, s.bn): x = F.max_pool2d(F.relu(b(c(x))), 2)
        return s.f1(F.dropout(F.relu(s.f0(F.dropout(x.flatten(1), 0.3, s.training))), 0.3, s.training))

def norm(x):
    m = x.mean((1, 2, 3), keepdim=True)
    return (x - m) / (x.std((1, 2, 3), keepdim=True, unbiased=False) + 5)

def augment(x):
    n = len(x); u = lambda a, b, *s: torch.rand(n, *s) * (b - a) + a
    a, sx, sy = u(-0.17, 0.17), u(0.85, 1.18), u(0.85, 1.18)
    th = torch.stack([torch.stack([sx * a.cos(), -a.sin() + u(-.1, .1), u(-.12, .12)], 1),
                      torch.stack([a.sin() + u(-.1, .1), sy * a.cos(), u(-.12, .12)], 1)], 1)
    x = F.grid_sample(x, F.affine_grid(th, x.shape, align_corners=False), padding_mode='border', align_corners=False)
    small = F.interpolate(F.interpolate(x, size=int(rng.integers(12, 25)), mode='area'), size=32, mode='bilinear')
    x = torch.where((torch.rand(n) < 0.4).view(-1, 1, 1, 1), small, x)            # distant, blurry signs
    x = x * u(0.35, 1.3, 1, 1, 1) * u(0.88, 1.12, 3, 1, 1) + u(-15, 40, 1, 1, 1)   # light, colour cast, haze
    return (x + torch.randn_like(x) * u(0, 9, 1, 1, 1)).clamp(0, 255)

def predict(net, x):
    net.eval()
    with torch.no_grad():
        return torch.cat([net(norm(torch.from_numpy(b.astype(np.float32)))).softmax(1) for b in np.array_split(x, max(1, len(x) // 1000))]).numpy()

def report(name, p, y, thr=0.9):
    k = p.argmax(1); ok = p.max(1) >= thr; said = ok & (k > 0); sign = y > 0
    print(f"{name}: top-1 {np.mean(k == y):.4f} | at p>={thr}: signs read right {np.mean((said & (k == y))[sign]):.4f}, "
          f"read as WRONG sign {np.mean((said & (k != y))[sign]):.4f}, non-signs called signs {np.mean(said[~sign]) if (~sign).any() else 0:.4f}", flush=True)

x, y, g = load("train"); sx, sy, sg = load("scenes"); tx, ty, _ = load("test")
hold = (g % 1000) % 10 == 0                      # whole physical signs held out, not single photos
bgs = sx[sy == 0]; shold = sg % 10 == 0
t0 = time.time()
ax, ay = synth(300, TRAIN_FONTS, bgs); vx, vy = synth(40, HELD_OUT, bgs)
X = np.concatenate([x[~hold], sx[~shold], ax]); Y = np.concatenate([y[~hold], sy[~shold], ay])
count = np.bincount(Y, minlength=len(CLASSES)); print("train", dict(zip(CLASSES, count.tolist())), f"{time.time()-t0:.0f}s", flush=True)
# Balanced sampling; "none" gets a triple share because roads are mostly not signs.
w = 1.0 / count[Y]; w[Y == 0] *= 3; w = torch.from_numpy(w)
X, Y = torch.from_numpy(X), torch.from_numpy(Y)
net = Net(); EPOCHS, BS, N = 14, 256, 40000
opt = torch.optim.AdamW(net.parameters(), 3e-3, weight_decay=1e-3)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, 5e-3, total_steps=EPOCHS * (N // BS))
for e in range(EPOCHS):
    net.train(); idx = torch.multinomial(w, N, replacement=True); tot = 0
    for i in range(N // BS):
        j = idx[i * BS:(i + 1) * BS]
        loss = F.cross_entropy(net(norm(augment(X[j].float()))), Y[j], label_smoothing=0.02)
        opt.zero_grad(); loss.backward(); opt.step(); sched.step(); tot += loss.item()
    print(f"epoch {e + 1} loss {tot / (N // BS):.4f} {time.time() - t0:.0f}s", flush=True)
report("validation signs (German, unseen signs)", predict(net, x[hold]), y[hold])
report("validation street candidates", predict(net, sx[shold]), sy[shold])
report("drawn NZ signs, unseen font", predict(net, vx), vy)
report("TEST GTSRB", predict(net, tx), ty)

# Export: fold batch norm into the convolutions so the browser code stays simple.
tensors, blobs, off = [], [], 0
def put(name, t):
    global off
    a = t.detach().numpy().astype('<f4').ravel(); tensors.append(dict(name=name, offset=off, length=a.size)); blobs.append(a.tobytes()); off += a.nbytes
for i, (c, b) in enumerate(zip(net.conv, net.bn)):
    s = b.weight / torch.sqrt(b.running_var + b.eps)
    put(f"c{i}w", c.weight * s.view(-1, 1, 1, 1)); put(f"c{i}b", (c.bias - b.running_mean) * s + b.bias)
for i, f in enumerate((net.f0, net.f1)): put(f"f{i}w", f.weight); put(f"f{i}b", f.bias)
open(f"{out}/model.bin", "wb").write(b"".join(blobs))
json.dump(dict(classes=CLASSES, channels=CH, tensors=tensors), open(f"{out}/model.json", "w"))
# A few reference answers so tests can prove the JavaScript network matches this one.
pick = np.concatenate([np.flatnonzero(ty == k)[:2] for k in range(len(CLASSES))] + [[]]).astype(int)
json.dump([dict(x=tx[i].ravel().tolist(), p=[round(float(v), 6) for v in predict(net, tx[i:i + 1])[0]], cls=CLASSES[ty[i]]) for i in pick],
          open(f"{os.path.dirname(os.path.abspath(__file__))}/../tests/reference.json", "w"))
print("exported", off, "bytes")
