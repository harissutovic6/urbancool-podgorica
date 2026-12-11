# UrbanCool Podgorica - glavna skripta obrade
# Spaja sve satelitske snimke (vremensku seriju) i OSM podatke, svaku zonu za svaki
# datum klasifikuje pravilima iz baze znanja i priprema podatke za web aplikaciju.
#
# Pokretanje (iz foldera obrada):  python glavni.py
# Rezultat u ../web/podaci/: zone.geojson, serija.json, zelenilo.geojson, baza_znanja.json

import json
import os
import shutil
from collections import Counter
from datetime import datetime

import numpy as np

from landsat import obradi_rucne_snimke, ucitaj_seriju
from mreza import poligoni_zona, ZONA_KOLONA
from osm import pokazatelji_zona, geojson_zelenila
from zakljucivanje import zakljuci, BAZA, PUTANJA as BAZA_PUTANJA
import pragovi

WEB = os.path.join(os.path.dirname(__file__), "..", "web", "podaci")
KOD_KLASE = {"nisko": 0, "srednje": 1, "visoko": 2}


def zaokruzi(niz, decimale):
    return [None if np.isnan(v) else round(float(v), decimale) for v in niz]


def main():
    os.makedirs(WEB, exist_ok=True)
    obradi_rucne_snimke()
    serija = ucitaj_seriju()

    # zastita: ako u podaci/landsat ima manje snimaka nego u objavljenoj seriji (npr. folder nije kopiran),
    # ne prepisuj seriju - inace bi aplikacija izgubila istoriju
    postojeca = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "podaci", "serija.json")
    if os.path.exists(postojeca):
        ranije = len(json.load(open(postojeca, encoding="utf-8"))["datumi"])
        if len(serija) < ranije:
            print(f"UPOZORENJE: u podaci/landsat ima {len(serija)} snimaka, a u objavljenoj seriji {ranije}. "
                  "Serija se ne prepisuje - kopiraj folder podaci/landsat sa svim .npz fajlovima.")
            return
    if not serija:
        raise SystemExit("Nema obradjenih snimaka. Pokreni preuzmi_landsat.py ili dodaj rucne snimke.")

    zgrade, zelenilo = pokazatelji_zona()

    # pragovi pravila P1-P9 racunaju se iz podataka (i literature) i upisuju u bazu znanja
    p = pragovi.izracunaj(serija, zgrade)
    pragovi.upisi_u_bazu(BAZA, p)
    json.dump(BAZA, open(BAZA_PUTANJA, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"Pragovi: temperatura {p['temp_niska']} / {p['temp_visoka']} °C, zgrade {p['zgrade_niska']} / {p['zgrade_visoka']}")

    zgrade, zelenilo = zgrade.ravel(), zelenilo.ravel()
    poligoni = poligoni_zona()

    # zadrzavamo zone koje imaju podatak bar za jedan datum
    ima_podatak = np.any([~np.isnan(lst.ravel()) for _, lst, _ in serija], axis=0)
    indeksi = np.flatnonzero(ima_podatak)

    zone = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "id": int(j),
         "properties": {"zgrade": int(zgrade[i]), "zelenilo": int(zelenilo[i]),
                        "r": int(i // ZONA_KOLONA), "k": int(i % ZONA_KOLONA)},  # polozaj u mrezi (za rutu)
         "geometry": {"type": "Polygon", "coordinates": [poligoni[i]]}}
        for j, i in enumerate(indeksi)
    ]}

    izlaz = {"azurirano": datetime.now().strftime("%Y-%m-%d"), "datumi": [], "temp": [], "ndvi": [], "klasa": []}
    print(f"Zona: {len(indeksi)}, snimaka u seriji: {len(serija)}")
    for datum, lst, ndvi in serija:
        lst, ndvi = lst.ravel()[indeksi], ndvi.ravel()[indeksi]
        klase = []
        for i, zi in enumerate(indeksi):
            if np.isnan(lst[i]):
                klase.append(None)
                continue
            # pravila dobijaju iste zaokruzene vrijednosti koje se cuvaju i prikazuju (inace bi npr. 44,1 °C
            # zapisano kao float32 44,0999… palo ispod praga 44,1 i aplikacija bi pokazivala drugu klasu)
            cinjenice, _ = zakljuci({"temperatura": round(float(lst[i]), 1), "ndvi": round(float(ndvi[i]), 2), "zgrade": int(zgrade[zi])})
            klase.append(KOD_KLASE[cinjenice["opterecenje"]])
        izlaz["datumi"].append(datum)
        izlaz["temp"].append(zaokruzi(lst, 1))
        izlaz["ndvi"].append(zaokruzi(ndvi, 2))
        izlaz["klasa"].append(klase)
        b = Counter(k for k in klase if k is not None)
        uk = sum(b.values())
        print(f"  {datum}: nisko {b[0]/uk:.0%}, srednje {b[1]/uk:.0%}, visoko {b[2]/uk:.0%}")

    json.dump(zone, open(os.path.join(WEB, "zone.geojson"), "w", encoding="utf-8"), separators=(",", ":"))
    json.dump(izlaz, open(os.path.join(WEB, "serija.json"), "w", encoding="utf-8"), separators=(",", ":"))
    json.dump(geojson_zelenila(), open(os.path.join(WEB, "zelenilo.geojson"), "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))
    shutil.copy(BAZA_PUTANJA, os.path.join(WEB, "baza_znanja.json"))
    print("Podaci za web aplikaciju su spremni u web/podaci/")


if __name__ == "__main__":
    main()
