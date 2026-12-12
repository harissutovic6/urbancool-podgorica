# UrbanCool Podgorica - serija dnevne temperature vazduha (raste svake sedmice, cijele godine)
# Iz istorijske arhive Open-Meteo (ERA5) dopisuje dnevni maksimum i minimum temperature za Podgoricu
# od zadnjeg sacuvanog dana do danas (arhiva kasni oko 5 dana) i racuna pokazatelje vrucine po godinama:
# vreli dani (maksimum >= 30 °C), vrlo vreli dani (>= 35 °C) i tropske noci (minimum >= 20 °C).
# Pokretanje (iz foldera obrada):  python klima.py
# Rezultat: ../web/podaci/klima.json

import json
import os
import urllib.request
from datetime import date, timedelta

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "podaci")
PUTANJA = os.path.join(WEB, "klima.json")
LAT, LNG = 42.4411, 19.2627
POCETAK = "2021-01-01"
KASNJENJE_ARHIVE = 5  # dana


def preuzmi(od, do):
    url = ("https://archive-api.open-meteo.com/v1/archive"
           f"?latitude={LAT}&longitude={LNG}&start_date={od}&end_date={do}"
           "&daily=temperature_2m_max,temperature_2m_min&timezone=Europe%2FPodgorica")
    with urllib.request.urlopen(url, timeout=60) as odgovor:
        d = json.load(odgovor)["daily"]
    return [[t, mx, mn] for t, mx, mn in zip(d["time"], d["temperature_2m_max"], d["temperature_2m_min"])
            if mx is not None and mn is not None]


def statistika(dani):
    """Pokazatelji vrucine po godinama: [godina, broj dana, vrelih (>=30), vrlo vrelih (>=35), tropskih noci (>=20), najvisi maksimum]."""
    po = {}
    for d, mx, mn in dani:
        g = po.setdefault(d[:4], [0, 0, 0, 0, -99.0])
        g[0] += 1
        g[1] += mx >= 30
        g[2] += mx >= 35
        g[3] += mn >= 20
        g[4] = max(g[4], mx)
    return [[god, *v[:4], round(v[4], 1)] for god, v in sorted(po.items())]


def main():
    try:
        postojece = json.load(open(PUTANJA, encoding="utf-8"))
        dani = postojece.get("dani", [])
    except (OSError, ValueError):
        dani = []
    od = (date.fromisoformat(dani[-1][0]) + timedelta(days=1)).isoformat() if dani else POCETAK
    do = (date.today() - timedelta(days=KASNJENJE_ARHIVE)).isoformat()
    novi = []
    if od <= do:
        print(f"Preuzimam dnevne temperature {od} - {do} (Open-Meteo arhiva)...")
        novi = preuzmi(od, do)
        dani += novi
    rezultat = {
        "izvor": "Open-Meteo, istorijska arhiva (ERA5 reanaliza), dnevni maksimum i minimum temperature vazduha, Podgorica",
        "azurirano": date.today().isoformat(),
        "dodano_dana": len(novi),
        "po_godini": statistika(dani),
        "dani": dani,
    }
    with open(PUTANJA, "w", encoding="utf-8") as f:
        json.dump(rezultat, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Klima: dodato {len(novi)} dana, ukupno {len(dani)} (do {dani[-1][0] if dani else '-'})")


if __name__ == "__main__":
    main()
