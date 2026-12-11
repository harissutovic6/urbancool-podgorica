# UrbanCool Podgorica - preuzimanje ulicne mreze iz OpenStreetMap-a (Overpass API)
# Pokretanje (iz foldera obrada):  python preuzmi_ulice.py
# Rezultat: ../podaci/ulice.json  (sazet: vrsta puta, naziv i koordinate svake ulice)
# Koristi se za nazive ulica na mapi i da pjesacka ruta ide stvarnim ulicama.
#
# Podrucje se preuzima u 4 dijela, a ako jedan Overpass server ne odgovori
# (preopterecen, 429/504), pokusava se sljedeci.

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

SERVERI = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
JUG, ZAPAD, SJEVER, ISTOK = 42.36, 19.15, 42.51, 19.36  # isto kao satelitski snimci
VRSTE = ("trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|"
         "unclassified|residential|living_street|pedestrian|footway|path|steps|cycleway|service|track")


def upit(j, z, s, i):
    return f"""[out:json][timeout:180];
way["highway"~"^({VRSTE})$"]["access"!~"private|no"]["foot"!~"no"]({j},{z},{s},{i});
out tags geom qt;"""


def preuzmi(tekst_upita):
    podaci = urllib.parse.urlencode({"data": tekst_upita}).encode()
    for pokusaj in range(2):
        for server in SERVERI:
            try:
                zahtjev = urllib.request.Request(server, data=podaci, headers={"User-Agent": "UrbanCool-studentski-projekat"})
                with urllib.request.urlopen(zahtjev, timeout=240) as odgovor:
                    return json.loads(odgovor.read().decode("utf-8"))["elements"]
            except (urllib.error.URLError, TimeoutError, ValueError, KeyError) as greska:
                print(f"    {server.split('/')[2]} nije uspio ({greska}), probam drugi server...")
        print("    Svi serveri zauzeti, cekam 30 s pa probam ponovo...")
        time.sleep(30)
    raise SystemExit("GRESKA: Overpass serveri ne odgovaraju. Pokusaj ponovo za nekoliko minuta.")


def main():
    srednja_lat, srednja_lng = (JUG + SJEVER) / 2, (ZAPAD + ISTOK) / 2
    dijelovi = [(JUG, ZAPAD, srednja_lat, srednja_lng), (JUG, srednja_lng, srednja_lat, ISTOK),
                (srednja_lat, ZAPAD, SJEVER, srednja_lng), (srednja_lat, srednja_lng, SJEVER, ISTOK)]
    ulice, vidjeno = [], set()
    for n, d in enumerate(dijelovi, 1):
        print(f"  Dio {n}/4 ...")
        for el in preuzmi(upit(*d)):
            geo = el.get("geometry")
            if el["id"] in vidjeno or not geo or len(geo) < 2:
                continue
            vidjeno.add(el["id"])
            tagovi = el.get("tags", {})
            ulice.append({
                "id": el["id"],
                "vrsta": tagovi.get("highway"),
                "naziv": tagovi.get("name:sr-Latn") or tagovi.get("name"),
                "tacke": [[round(t["lat"], 6), round(t["lon"], 6)] for t in geo if t],
            })
        print(f"    ukupno {len(ulice)} ulica")
        time.sleep(3)  # da ne opteretimo server

    izlaz = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "podaci", "ulice.json")
    with open(izlaz, "w", encoding="utf-8") as f:
        json.dump({"izvor": "OpenStreetMap (Overpass API)", "ulice": ulice}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Gotovo: {len(ulice)} ulica, fajl podaci/ulice.json ({os.path.getsize(izlaz) / 1024 / 1024:.1f} MB)")


if __name__ == "__main__":
    print("Preuzimam ulice iz OpenStreetMap-a (1-5 minuta)...")
    main()
