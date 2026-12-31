"""Paste official NZ sign drawings into street scenes: varied size, tilt, light, blur and noise.

Usage: nz_scenes.py <signs-dir> <scenes-dir> <out-dir> <seed> <count>     (run by nz_test.sh)
Sign files are named <class>_<anything>.png with a transparent background; class "none" must stay unread.
"""
import sys,glob,os,json,random
import numpy as np
from PIL import Image,ImageFilter,ImageDraw
signs,scenes,out,seed,n=sys.argv[1],sys.argv[2],sys.argv[3],int(sys.argv[4]),int(sys.argv[5])
R=random.Random(seed); N=np.random.default_rng(seed); G={}
S=[(os.path.basename(f).split("_")[0],os.path.basename(f)[:-4],Image.open(f).convert("RGBA")) for f in sorted(glob.glob(signs+"/*.png"))]
bag=[]
for k in range(n):
    im=Image.open(f"{scenes}/{450+(seed*37+k)%150:05d}.ppm").convert("RGB"); g=[]
    for slot in range(6):
        if not bag: bag=S[:]; R.shuffle(bag)
        c,name,s=bag.pop(); w=R.choice([18,22,28,36,46,60])
        s=s.resize((w*4,int(w*4*s.height/s.width)),Image.LANCZOS)
        q=lambda: R.uniform(-.04,.04)*w*4
        W,H=s.size; s=s.transform((W,H),Image.QUAD,(q(),q(),q(),H+q(),W+q(),H+q(),W+q(),q()),Image.BICUBIC).rotate(R.uniform(-5,5),Image.BICUBIC,expand=True)
        a=np.asarray(s).astype(float); L=R.uniform(.35,1.05); a[...,:3]=np.clip(a[...,:3]*L*N.uniform(.93,1.07,3)+R.uniform(0,30),0,255)
        s=Image.fromarray(a.astype(np.uint8),"RGBA"); s=s.resize((s.width//4,s.height//4),Image.BOX)
        x=100+slot*200+R.randint(0,60); y=R.randint(150,450)
        im.paste(s,(x,y),s); b=(x-8,y-8,x+s.width+8,y+s.height+8); im.paste(im.crop(b).filter(ImageFilter.GaussianBlur(R.uniform(0,.9))),b[:2])
        g.append([c,name,w,x,y,s.width,s.height])
    a=np.asarray(im).astype(float); a+=N.normal(0,R.uniform(0,5),a.shape); f=f"{seed}_{k}.ppm"; Image.fromarray(np.clip(a,0,255).astype(np.uint8)).save(f"{out}/{f}"); G[f]=g
json.dump(G,open(f"{out}/{seed}.json","w"))
