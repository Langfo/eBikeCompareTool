# eBike Hill & Power Comparator

A static web app that compares e-bike models side by side (within a brand or across brands). It shows how each one takes off, cruises on flat roads and climbs hills, using your rider weight(s) and the streets you actually ride.

It ships with **Fatboy Bikes Scrambler V3 EN15194 Certified**, **Fatboy Bikes Scrambler V3 Ultra**, and **Aventon Aventure 3 Off-Road eBike (AU spec – no throttle, torque-sensing pedal assist)**.

## Run

The map tiles and elevation/routing APIs need the page to be served over HTTP (not opened as `file://`):

```powershell
python -m http.server 8080      # or: npm start
```

Then open <http://localhost:8080>.

## Features

| Tab | What it shows |
| --- | --- |
| **Verdict banner** | Effort for each bike on the selected hill, with a sweaty-face indicator and a plain-English recommendation. |
| 🏁 **Hill race** | Animated SVG race from a standstill on flat ground or 3°–45°. Includes riders with sweating faces and bodies, a live dashboard, a speed-vs-time chart and a results table (0→6/15/25 km/h, 100 m time, pedal power needed, motor load vs rating). |
| ⛰️ **Climbing ability** | Climbing speed vs gradient, pedal power needed vs gradient (shaded effort bands) and a per-degree effort strip. |
| ⚖️ **Weight vs hill** | Heat-map grid of total weight × gradient for each bike. Loads above the rated limit are hatched. |
| 🗺️ **Routes & Map** | Click start and finish on the map (drag markers to adjust), or **import a Strava `.gpx` file** (button or drag-and-drop onto the map). Routes along bike paths, shared footpaths, bush tracks or roads via BRouter/OSRM, uses embedded GPX elevations or Open-Meteo, shows the % on bike/shared paths, and rates every section for both bikes. Click any bar on the chart to pin it on the map, and save favourite routes in browser storage for instant reload. |
| 🔋 **Range & cost** | Range estimate for a given cruising speed and hill mix, plus price and electricity cost. |
| 📋 **Specs & legal** | Side-by-side specs (differences highlighted), editable model assumptions, and guidance on whether a legal EN15194 bike will suit you. |

Sidebar controls: 1 or 2 riders (with separate weights), cargo, rider fitness, road surface, pedal-assist vs throttle-only take-off, and the Ultra's power class (500/250/200 W).

## Model

`js/physics.js` models gravity, rolling resistance, aerodynamic drag, and a hub motor limited by torque and power that fades out at the assist cut-off. It also includes rider pedal power and tyre grip on the driven wheel. Effort is based on how much pedal power you must add to hold 7 km/h:

| Level | Pedal power |
| --- | --- |
| Effortless | up to 15 W |
| Easy | up to 60 W |
| Moderate | up to 120 W |
| Hard | up to 200 W |
| Very hard | up to 320 W |
| Walk it | more than that, more than the rider can manage, or the tyres lose grip |

Values marked **est.** are not published by the manufacturer, for example the EN15194 model's torque and peak power. They can be changed in the Specs tab.

## Adding bikes

Add brands/models to `js/bikes.js`; selectors are built automatically. List any unpublished fields in `assumed`.

## Tests

```powershell
npm test
```
