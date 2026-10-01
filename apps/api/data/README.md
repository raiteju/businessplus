# City catalog data

This directory holds the GeoNames reference dump that feeds
`apps/api/src/scripts/seed-city-catalog.ts`. The `.txt` file is
**not committed to git** — see `.gitignore` in this directory for
the reasoning.

This README is committed on purpose. It is the only way a fresh
clone can know that this directory is *intentionally* empty and
how to populate it.

---

## What goes here

| File | Purpose | Committed? |
|---|---|---|
| `cities15000.txt` | GeoNames bulk dump: every city worldwide with population ≥ 15,000. ~25,000 rows, ~5 MB. | No |
| `cities5000.txt` | *(optional, future)* Same format, population ≥ 5,000. ~50,000 rows, ~12 MB. Upgrade path if a market needs smaller towns. | No |
| `admin1CodesASCII.txt` | *(optional, future)* Maps GeoNames admin1 codes (states/provinces) to human-readable names. Used to disambiguate city names. | No |

Today only `cities15000.txt` is required. The others are listed
so a future contributor knows where to place them without
re-reading this file.

---

## How to populate this directory

### Option A — manual download (recommended for local development)

From this directory, run:

```bash
# Linux / macOS / Git Bash on Windows
curl -O https://download.geonames.org/export/dump/cities15000.zip
unzip cities15000.zip
rm cities15000.zip