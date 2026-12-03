# Kaizen

<p align="center">
  <img src="docs/screenshots/home.png" width="32%" alt="Home: daily habits and streak">
  <img src="docs/screenshots/focus.png" width="32%" alt="Focus: cassette timer">
  <img src="docs/screenshots/map.png" width="32%" alt="Offline map of Pune with a ride">
</p>

A personal habit app for Android: walks and rides on an offline map of Pune, sleep, a camera
heart check, water and workouts, and a focus timer. Built with Vite and Capacitor; everything
runs on the phone, with no server and no account.

Built by Om Patil over about six weeks (24 October to 3 December 2026), in 79 working sessions.

## Run it

```
npm install
npm run dev          # in a browser, at localhost
npm run build        # into dist/
npx cap sync android # then build the APK in Android Studio
```

The map tiles, road graph and place names ship in `public/` and are rebuilt with the
`npm run fetch-tiles`, `build-graph`, `build-places` and `build-foot` scripts.

## Checks

The scripts in `tools/` check the trickier logic with known answers. Each file's first lines say
how to run it.

## Licence and credit

GNU AGPL-3.0 (see [LICENSE](LICENSE)) with one extra term in [NOTICE](NOTICE): if you use this
code, keep the NOTICE file and credit the author in your docs and your app with

> Based on Kaizen by Om Patil

and share your changes under the same licence.

Map data © OpenStreetMap contributors, OpenMapTiles, OpenFreeMap. Sounds are credited in
`public/sounds/CREDITS.txt` and `public/focuscat/CREDITS.txt`.
