# SignSense

A web page that uses a phone's rear camera to record the road and speak up for New Zealand
stop, give way, no entry and speed limit signs. Everything runs on the phone.

## Try it

    python3 serve.py

Open the printed `https://` address on a phone on the same Wi-Fi and accept the certificate warning
(the certificate is made on this computer). Allow camera and location.

This is for testing at home. For driving, put the `docs/` folder on any HTTPS host: with a trusted
certificate the page also works offline after the first visit.

## Reporting mistakes

Press Mistake (best left to a passenger) when a sign is missed or read wrongly. The clip is kept and listed with the moment
marked, and a saved clip has it in its name, such as `drive-…-mistake-34s-showed-50.mp4`. Nothing is sent anywhere.

## With Google Maps

Enter a destination and press Navigate: Google Maps opens with driving directions, on the car screen when
Android Auto is connected. Switch back to the page and watching starts. Home and Work are set under Settings.

## Limits

- A driver aid only. It misses signs, and has not been tested on NZ roads or at night.
- 10, 40, 90 and 110 were learned from drawn signs only.
- It does not know electronic, school zone, yellow warning or "no turn" signs.
- The page must stay open with the screen on; phones stop the camera otherwise.
- A limit fades after 10 minutes without seeing the sign again. Tap it to clear it.

## Code

- `docs/detector.js` finds red shapes and runs the network; `tracker.js` decides what to announce
- `docs/app.js` screen, speech, GPS; `clips.js` recording and storage; `worker.js` keeps detection off the screen thread
- `npm test` runs the quick checks; `npm run test:browser` drives the whole app in Chrome with a fake camera and GPS

## Training

Photos are kept outside this repository, in `~/signsense-data` (set `SIGNSENSE_DATA` to change it).

- `training/rebuild.sh` downloads the public GTSRB and GTSDB photos, prepares them and retrains `docs/model.bin`
- `node training/evaluate.js ~/signsense-data/scenes/labelled` scores 150 street scenes the model never saw
- `training/nz_test.sh` scores official NZ designs pasted into street scenes. It and the browser tests need the drawings in
  `nz-signs/`, named by class (`50_round.png`, `stop_.png`, `none_noleftturn.png`). They came from Wikimedia Commons
  ("NZ road sign R1-1-50.svg" and similar) and are not included.

## Directions

The moving map (drawn by [MapLibre](https://maplibre.org/), in `docs/vendor/`) and the turns use OpenStreetMap data through [Stadia Maps](https://stadiamaps.com/) (`docs/services.json`).
It works on `localhost` as is. On a public site, either each driver links their own API key under Settings (kept only in their
browser), or the owner registers the domain: Stadia Maps account > Manage Properties > add the domain. The free plan does not allow commercial use. No live traffic is included.
