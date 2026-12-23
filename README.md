# WaterWell

Alberta water wells, cross-sections and bedrock, in your browser.

**Open it:** https://chromamaps.github.io/waterwell/

- `index.html`: landing page
- `app.html`: the tool (v3.25)

## What it does
- Fetches water wells and lithology logs live from the Alberta Water Well Information Database (AWWID).
- Imports your own boreholes (CSV, TXT, TSV, Excel) or an AGS ZIP.
- Draws a section line, then builds the cross-section with a bedrock line fitted to well picks, plus a 3D view.

Your logs are processed in your browser and are not uploaded. Some coordinates and searches are sent to outside services:

- **Open-Meteo:** section line points, test boreholes, boreholes with no elevation and a grid over the area shown in 3D, to look up ground elevation
- **OpenStreetMap Nominatim:** text typed in the search box, unless it is a coordinate, a legal land location or an exact match for one loaded borehole
- **Esri and OpenTopoMap:** map tiles for the area you view
- **Government of Alberta:** the area of a water well search

## Save and restore a project
Work is kept in one browser at one web address. To back it up or move it, open the **Export** tab and choose **Save project**, then **Restore project** in the other browser.

- The `.wwproj` file holds boreholes with their logs, the section line, fences, test boreholes, ignored bedrock picks, your own bedrock grid and display preferences. The built-in grid is stored as a reference.
- Filters, corridor width, ticked boreholes and other section settings are not saved.
- Damaged, changed or unrelated files are rejected and nothing changes. A restore asks before it replaces open work, and **Undo last restore** brings that work back once.
- The file is not encrypted. Treat it like the logs inside it.

## Tests
`tests/project-file.cjs` runs the app in headless Chromium with invented data and no outside network access. From the repository folder:

    npm i --no-save playwright leaflet@1.9.4 proj4@2.11.0 shpjs@4.0.4 jszip@3.10.1 xlsx@0.18.5
    npx playwright install chromium
    node tests/project-file.cjs

## Data included in this repository
Both files are redistributed under the [Open Government Licence – Alberta](https://open.alberta.ca/licence):

- `data/btopo_tm_v2.bin.gz`: Alberta Geological Survey **DIG 2020-0022**, bedrock topography grid (`btopo_tm_v2.asc`, 500 m, NAD83 10TM). It is repacked to a compact binary form (0.1 m precision) so the online version loads it automatically. Source: https://ags.aer.ca/publications/all-publications/dig-2020-0022
- `data/DIG_2014_0012.zip`: Alberta Geological Survey **DIG 2014-0012**, borehole compilation. It is copied here because the AGS server does not allow cross-site downloads. Source: https://static.ags.aer.ca/files/document/DIG/DIG_2014_0012.zip

Other data is fetched live: AWWID (Government of Alberta), Copernicus 90 m DEM via Open-Meteo, place search via Nominatim / OpenStreetMap, and imagery from Esri.

## Grid file format
`btopo_tm_v2.bin.gz` is gzip-compressed and laid out as:
1. A uint32 (little-endian) header length.
2. A JSON header (`nc`, `nr`, `cs`, `xllcorner`, `yllcorner`, ...).
3. `nc × nr` uint16 values (little-endian), rows running north to south. Each value is elevation in decimetres + 1; 0 means no data.

Preliminary screening tool. It does not replace site-specific investigation.
