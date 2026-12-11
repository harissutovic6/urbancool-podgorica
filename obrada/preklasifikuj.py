# UrbanCool Podgorica - ponovna klasifikacija bez ponovnog preuzimanja snimaka
# Cita web/podaci/serija.json i zone.geojson, racuna pragove (pragovi.py), upisuje ih
# u bazu znanja i ponovo klasifikuje svaku zonu za svaki datum.
# Pokretanje (iz foldera obrada):  python preklasifikuj.py

import json, os, shutil
from collections import Counter
import numpy as np

from zakljucivanje import zakljuci, BAZA, PUTANJA as BAZA_PUTANJA
import pragovi

WEB = os.path.join(os.path.dirname(__file__), "..", "web", "podaci")
KOD_KLASE = {"nisko": 0, "srednje": 1, "visoko": 2}

s = json.load(open(os.path.join(WEB, "serija.json"), encoding="utf-8"))
zone = json.load(open(os.path.join(WEB, "zone.geojson"), encoding="utf-8"))["features"]
zgrade = np.array([f["properties"]["zgrade"] for f in zone])
niz = lambda d: np.array([np.nan if v is None else v for v in d], dtype=float)
serija = [(d, niz(t), niz(v)) for d, t, v in zip(s["datumi"], s["temp"], s["ndvi"])]

p = pragovi.izracunaj(serija, zgrade)
pragovi.upisi_u_bazu(BAZA, p)
json.dump(BAZA, open(BAZA_PUTANJA, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
shutil.copy(BAZA_PUTANJA, os.path.join(WEB, "baza_znanja.json"))
print(f"Pragovi ({p['osnova']}): temperatura {p['temp_niska']} / {p['temp_visoka']} °C, zgrade {p['zgrade_niska']} / {p['zgrade_visoka']}")

s["klasa"] = []
for datum, t, v in serija:
    klase = [None if np.isnan(t[i]) else
             KOD_KLASE[zakljuci({"temperatura": float(t[i]), "ndvi": float(v[i]), "zgrade": int(zgrade[i])})[0]["opterecenje"]]
             for i in range(len(zone))]
    s["klasa"].append(klase)
    b = Counter(k for k in klase if k is not None); uk = sum(b.values()) or 1
    print(f"  {datum}: nisko {b[0]/uk:.0%}, srednje {b[1]/uk:.0%}, visoko {b[2]/uk:.0%}")
json.dump(s, open(os.path.join(WEB, "serija.json"), "w", encoding="utf-8"), separators=(",", ":"))
print("Gotovo: web/podaci/serija.json i baza_znanja.json su azurirani.")
