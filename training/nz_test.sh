#!/usr/bin/env bash
# How well are official NZ designs read? Needs drawings in $SIGNSENSE_DATA/nz-signs (see README).
set -euo pipefail
cd "$(dirname "$0")/.."
D=${SIGNSENSE_DATA:-$HOME/signsense-data}; O=$D/work/nz; mkdir -p "$O"; rm -f "$O"/*.ppm "$O"/*.json
p=(); for s in 1 2 3 4 5 6; do "$D/venv/bin/python" -I training/nz_scenes.py "$D/nz-signs" "$D/scenes/labelled" "$O" $s 25 & p+=($!); done
for i in "${p[@]}"; do wait "$i"; done
node training/nz_score.js "$O"
