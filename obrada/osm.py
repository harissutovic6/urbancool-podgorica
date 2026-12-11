# UrbanCool Podgorica - pokazatelji iz OpenStreetMap-a po zonama
# (broj zgrada, udio zelenih povrsina) i sloj zelenih povrsina za mapu.

import json
import os
import numpy as np
from rasterio.features import rasterize
from rasterio.warp import transform as transformisi
from mreza import CRS, TRANSFORM, VISINA, SIRINA, po_zonama, u_mrezu

PODACI = os.path.join(os.path.dirname(__file__), "..", "podaci")


def _ucitaj(ime):
    return json.load(open(os.path.join(PODACI, ime), encoding="utf-8"))["elements"]


def zelene_povrsine():
    """Zatvoreni OSM poligoni zelenih povrsina (lista: naziv, vrsta, koordinate)."""
    rezultat = []
    for el in _ucitaj("zelenilo.json"):
        geo = el.get("geometry")
        if not geo or len(geo) < 4 or geo[0] != geo[-1]:
            continue
        tagovi = el.get("tags", {})
        vrsta = tagovi.get("leisure") or tagovi.get("landuse") or tagovi.get("natural")
        rezultat.append({
            "naziv": tagovi.get("name"),
            "vrsta": vrsta,
            "koordinate": [[round(t["lon"], 6), round(t["lat"], 6)] for t in geo],
        })
    return rezultat


def pokazatelji_zona():
    # broj zgrada po zoni (centri zgrada)
    zgrade = [e["center"] for e in _ucitaj("zgrade.json") if "center" in e]
    red, kol = u_mrezu([z["lon"] for z in zgrade], [z["lat"] for z in zgrade])
    mreza = np.zeros((VISINA, SIRINA))
    unutra = (red >= 0) & (red < VISINA) & (kol >= 0) & (kol < SIRINA)
    np.add.at(mreza, (red[unutra], kol[unutra]), 1)
    broj_zgrada = po_zonama(mreza, np.sum).astype(int)

    # udio zelenih povrsina po zoni
    oblici = []
    for p in zelene_povrsine():
        lon, lat = zip(*p["koordinate"])
        x, y = transformisi("EPSG:4326", CRS, lon, lat)
        oblici.append({"type": "Polygon", "coordinates": [list(zip(x, y))]})
    maska = rasterize(oblici, out_shape=(VISINA, SIRINA), transform=TRANSFORM, fill=0, default_value=1, dtype="uint8")
    udio_zelenila = np.round(po_zonama(maska.astype(float), np.mean) * 100).astype(int)
    return broj_zgrada, udio_zelenila


def geojson_zelenila():
    return {"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"naziv": p["naziv"], "vrsta": p["vrsta"]},
         "geometry": {"type": "Polygon", "coordinates": [p["koordinate"]]}}
        for p in zelene_povrsine()
    ]}
