# UrbanCool Podgorica - preuzimanje podataka iz OpenStreetMap-a putem Overpass API-ja
# Pokretanje: python preuzmi_osm.py
# Rezultat: ../podaci/zelenilo.json i ../podaci/zgrade.json

import urllib.request
import urllib.parse
import json
import os
import time

API = "https://overpass-api.de/api/interpreter"
PODRUCJE = "(42.36,19.15,42.51,19.36)"  # jug, zapad, sjever, istok - isto kao satelitski snimci

UPITI = {
    "zelenilo.json": f"""
        [out:json][timeout:300];
        (
          way["leisure"~"park|garden|playground|pitch"]{PODRUCJE};
          relation["leisure"="park"]{PODRUCJE};
          way["landuse"~"grass|forest|meadow|recreation_ground|orchard|vineyard"]{PODRUCJE};
          way["natural"~"wood|scrub|grassland"]{PODRUCJE};
        );
        out geom;
    """,
    "zgrade.json": f"""
        [out:json][timeout:300];
        way["building"]{PODRUCJE};
        out center;
    """,
}

for fajl, upit in UPITI.items():
    print(f"Preuzimam {fajl} ... (moze potrajati minut-dva)")
    podaci = urllib.parse.urlencode({"data": upit}).encode()
    zahtjev = urllib.request.Request(API, data=podaci, headers={"User-Agent": "UrbanCool-studentski-projekat"})
    with urllib.request.urlopen(zahtjev, timeout=400) as odgovor:
        rezultat = json.loads(odgovor.read().decode("utf-8"))
    with open(os.path.join(os.path.dirname(__file__), "..", "podaci", fajl), "w", encoding="utf-8") as f:
        json.dump(rezultat, f)
    print(f"Gotovo: {fajl} - {len(rezultat.get('elements', []))} objekata")
    time.sleep(5)  # kratka pauza da ne opteretimo server

print("Sve zavrseno! Podaci su u folderu podaci/. Sada pokreni: python glavni.py")
