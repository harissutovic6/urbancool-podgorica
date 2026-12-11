# UrbanCool Podgorica - mjesta za osvjezenje na pjesackoj ruti (OpenStreetMap)
# Marketi i prodavnice, kiosci, pekare, kafici i brza hrana, benzinske pumpe (svi prodaju vodu) i javne cesme.
# Pokretanje (iz foldera obrada):  python preuzmi_osvjezenje.py
# Rezultat: ../web/podaci/osvjezenje.json  -> {"mjesta": [[naziv, lat, lng, vrsta], ...]}

import json
import os

from preuzmi_ulice import preuzmi, JUG, ZAPAD, SJEVER, ISTOK
from nazivi import latinica

UPIT = f"""[out:json][timeout:180];
(
  nwr["shop"~"^(supermarket|convenience|general|variety_store|kiosk|newsagent|tobacco|bakery|pastry|beverages|greengrocer|deli|dairy|chemist)$"]({JUG},{ZAPAD},{SJEVER},{ISTOK});
  nwr["amenity"~"^(cafe|fast_food|ice_cream)$"]({JUG},{ZAPAD},{SJEVER},{ISTOK});
  nwr["amenity"="drinking_water"]({JUG},{ZAPAD},{SJEVER},{ISTOK});
  nwr["amenity"="fuel"]({JUG},{ZAPAD},{SJEVER},{ISTOK});
);
out tags center qt;"""

VRSTE = {"supermarket": "market", "convenience": "market", "general": "market", "variety_store": "market",
         "greengrocer": "market", "beverages": "market", "deli": "market", "dairy": "market", "chemist": "market",
         "kiosk": "kiosk", "newsagent": "kiosk", "tobacco": "kiosk", "bakery": "pekara", "pastry": "pekara",
         "cafe": "kafic", "fast_food": "kafic", "ice_cream": "kafic"}
PODRAZUMIJEVANI_NAZIV = {"voda": "Česma (pitka voda)", "market": "Prodavnica", "kiosk": "Kiosk", "pekara": "Pekara",
                         "pumpa": "Benzinska pumpa", "kafic": "Kafić"}


def main():
    print("Preuzimam prodavnice, kioske, pumpe i cesme iz OpenStreetMap-a...")
    mjesta, vidjeno = [], set()
    for el in preuzmi(UPIT):
        t = el.get("tags", {})
        lat = el.get("lat") or (el.get("center") or {}).get("lat")
        lng = el.get("lon") or (el.get("center") or {}).get("lon")
        if lat is None or lng is None:
            continue
        if t.get("amenity") == "drinking_water":
            vrsta = "voda"
        elif t.get("amenity") == "fuel":
            vrsta = "pumpa"
        else:
            vrsta = VRSTE.get(t.get("shop")) or VRSTE.get(t.get("amenity"))
        if not vrsta or t.get("access") in ("private", "no"):
            continue
        naziv = latinica(t.get("name:sr-Latn") or t.get("name") or t.get("brand") or PODRAZUMIJEVANI_NAZIV[vrsta]).strip()
        kljuc = (round(lat, 4), round(lng, 4), vrsta)
        if kljuc in vidjeno:
            continue
        vidjeno.add(kljuc)
        mjesta.append([naziv, round(lat, 5), round(lng, 5), vrsta])

    izlaz = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "podaci", "osvjezenje.json")
    with open(izlaz, "w", encoding="utf-8") as f:
        json.dump({"izvor": "OpenStreetMap", "mjesta": mjesta}, f, ensure_ascii=False, separators=(",", ":"))
    broj = {v: sum(1 for m in mjesta if m[3] == v) for v in PODRAZUMIJEVANI_NAZIV}
    print(f"Gotovo: {len(mjesta)} mjesta ({', '.join(f'{k} {v}' for k, v in broj.items())}) -> web/podaci/osvjezenje.json")


if __name__ == "__main__":
    main()
