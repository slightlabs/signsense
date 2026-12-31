#!/usr/bin/env bash
# Download the public sign photos (about 2 GB, once), prepare them and retrain docs/model.bin.
# Usage: training/rebuild.sh [--prepare-only]     Photos live in $SIGNSENSE_DATA (default ~/signsense-data).
set -euo pipefail
cd "$(dirname "$0")/.."
D=${SIGNSENSE_DATA:-$HOME/signsense-data}; W=$D/work; HF=https://huggingface.co/datasets
mkdir -p "$D"/{gtsrb,scenes/labelled,scenes/unlabelled,fonts} "$W/crops"
get() { [ -f "$1" ] || { curl -fL --retry 5 -C - -o "$1.part" "$2" && mv "$1.part" "$1"; }; [ -z "${3:-}" ] || echo "$3  $1" | sha256sum -c --quiet; }

get "$D/gtsrb/Train.csv" $HF/bazyl/GTSRB/resolve/main/Train.csv
get "$D/gtsrb/Test.csv" $HF/bazyl/GTSRB/resolve/main/Test.csv
get "$D/gtsrb/train.parquet" $HF/bazyl/GTSRB/resolve/main/data/train-00000-of-00001-dc762c064c221993.parquet 6fbb17c156897e8d852e1a7a8304381dbc0d26cc628fdb46fa5bb2f457e7d588
get "$D/gtsrb/test.parquet" $HF/bazyl/GTSRB/resolve/main/data/test-00000-of-00001-747a54d4a6461a97.parquet 979ca6fe6db32b8f2721181c1cbc58417f2dd175fe28b0e1b8a0d3d32a718e46
get "$D/fonts/Overpass.ttf" "https://github.com/google/fonts/raw/main/ofl/overpass/Overpass%5Bwght%5D.ttf"
if [ ! -f "$D/scenes/labelled/gt.txt" ]; then
  get "$W/gtsdb.zip" $HF/GlowBond/GTSDB/resolve/main/archive.zip 6144b38827acf3989bd7cd000a424c52cfd46a49da07e586439e25cf52995547
  unzip -q -j -n "$W/gtsdb.zip" 'TestIJCNN2013/TestIJCNN2013Download/*.ppm' -d "$D/scenes/unlabelled"
  unzip -q -j -n "$W/gtsdb.zip" 'TrainIJCNN2013/TrainIJCNN2013/00???.ppm' 'TrainIJCNN2013/TrainIJCNN2013/gt.txt' -x 'TrainIJCNN2013/TrainIJCNN2013/*/*' -d "$D/scenes/labelled"
fi
[ -x "$D/venv/bin/python" ] || { python3 -m venv "$D/venv"; "$D/venv/bin/pip" install -q torch numpy pillow pyarrow --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple; }

if [ ! -f "$W/unpacked" ]; then
  rm -rf "$W/train" "$W/test"
  "$D/venv/bin/python" -I training/unpack.py "$D/gtsrb/train.parquet" "$D/gtsrb/Train.csv" train "$W/train" & a=$!
  "$D/venv/bin/python" -I training/unpack.py "$D/gtsrb/test.parquet" "$D/gtsrb/Test.csv" test "$W/test" & b=$!
  wait $a; wait $b; touch "$W/unpacked"
fi
p=(); prep() { node training/prepare.js "$W/train" "$W/test" "$W/test/gt.csv" "$D/scenes/labelled" "$W/crops" "$@" & p+=($!); }
prep train; prep test; for i in 0 75 150 225 300 375; do prep scenes $i $((i + 74)); done
for i in "${p[@]}"; do wait "$i"; done
[ "${1:-}" = --prepare-only ] || "$D/venv/bin/python" training/train.py "$W/crops" "$D/fonts/Overpass.ttf" docs
