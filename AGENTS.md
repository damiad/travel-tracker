# AGENTS.md

Guidance for AI agents (and humans) working in the **Travel Tracker** repository.
Read this before making changes.

## What this project is

A browser-only travel journal. The user adds photos from an iPhone or camera; the app reads only GPS and date EXIF metadata, snaps each stop to the nearest major city, and shows a world map, a journey timeline, and city/country lists. Nothing is uploaded or stored on a server.

- **Frontend:** React 18 + TypeScript + Vite
- **Styling:** Tailwind CSS v4 (via `@tailwindcss/vite`)
- **Map:** Leaflet with CARTO dark tiles
- **EXIF:** `exifr`, running in the browser
- **Icons:** lucide-react
- **Data:** `src/data/cities.json` (offline, cities with population >= 100k, generated from `all-the-cities`)

## Repository layout

```
src/
  main.tsx                    # React entry point
  App.tsx                     # Page shell, state, exports, tabs
  index.css                   # Tailwind + Leaflet theme overrides
  types.ts                    # Shared types (PhotoPoint, CityVisit, CitySummary, ...)
  components/
    DropZone.tsx              # Photo/folder picker and import progress
    WorldMap.tsx              # Leaflet map, markers, journey path
  lib/
    exif.ts                   # EXIF extraction (client-side, batched)
    geo.ts                    # Nearest-city snapping, visit grouping, aggregates
    sampleData.ts             # Built-in sample journey
    storage.ts                # localStorage persistence of parsed points
  data/cities.json            # Offline major-city dataset
```

## Build / run

```bash
npm install
npm run dev          # local dev server (Vite)
npm run build        # tsc -b && vite build; must pass before every commit
```

## Domain conventions

- **Privacy is the product.** Photos are read in the browser only. Never add an upload path, a server endpoint that receives photo data, or analytics that sends photo metadata anywhere. Only persist the parsed `PhotoPoint` list (lat, lon, timestamp, file name) in `localStorage`.
- **Snap to major cities.** Each photo maps to the nearest city above the selected population threshold (`minPopulation`). Do not add per-point or neighbourhood-level places; the goal is city-level journeys.
- **Visits** are chronological runs at the same city. A new visit starts when the city changes or when there is a gap of more than 5 days.
- **Home city** can be hidden from the journey, cities and countries views. The default home-city candidate is the city with the most photos.
- **Sample data is labelled.** Anything from `generateSamplePoints()` must keep the "Sample Journey" badge visible.
- **Photos without GPS are skipped** and counted in the import note. Do not guess coordinates for them.

## Git & deployment workflow

- **Always merge to `main` when the change is done, without waiting for confirmation.** Work on a feature branch named `cursor/<descriptive-name>-0976`, open a PR, and merge it into `main` in the same run. Do not leave PRs open for approval or a "say the word" step.
- Merge with `git merge --no-ff` into `main`, then `git push origin main`. This keeps the merge commit visible in history.
- After merging, delete the feature branch on the remote and locally (`git push origin --delete <branch>`, `git branch -d <branch>`).
- One logical change per commit, with a descriptive message.
- Run `npm run build` before committing. Do not commit `node_modules`, `dist`, or `*.tsbuildinfo`.
- Do not commit photos, exports, or any personal location data. Keep test photos outside the repository.
- **GitHub Pages:** `.github/workflows/pages.yml` builds `dist/` and deploys it on every push to `main`. The Vite `base` is `/travel-tracker/` only when `GITHUB_ACTIONS` is set, so local dev and preview keep serving from `/`. Pages must be enabled in the repository settings with source "GitHub Actions".
- **Grok Build publishing** is a separate step that the owner confirms in the publish dialog. Visibility (private, team, or public) is chosen there.

## Conventions for changes

- Keep copy in English and avoid machine-translation hooks. Keep styling consistent with the existing dark slate theme.
- Keep data-processing logic in `src/lib/` as pure functions so it can be unit-tested later without touching React.
- Do not add a backend, auth library, or database without the owner asking for one.
