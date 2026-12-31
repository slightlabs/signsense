# SignSense

A web page that uses a phone's rear camera to record the road and speak up for New Zealand
stop, give way, no entry and speed limit signs. Everything runs on the phone.

## Try it

    python3 serve.py

Open the printed `https://` address on a phone on the same Wi-Fi and accept the certificate warning
(the certificate is made on this computer). Allow camera and location.

This is for testing at home. For driving, put the `docs/` folder on any HTTPS host: with a trusted
certificate the page also works offline after the first visit.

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
- `training/` rebuilds `docs/model.bin` from the public GTSRB and GTSDB sign datasets
- `npm test` runs the checks

## Directions

Turns over the camera view use OpenStreetMap data through [Stadia Maps](https://stadiamaps.com/) (`docs/services.json`).
It works on `localhost` as is. A public site must be registered: free Stadia Maps account > Manage Properties >
add the domain. The free plan does not allow commercial use. No live traffic is included.
