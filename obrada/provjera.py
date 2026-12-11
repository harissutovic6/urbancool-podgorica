# UrbanCool Podgorica - provjera satelitske serije nezavisnim podatkom
# Za svaki datum satelitskog snimka uzima temperaturu vazduha u Podgorici u vrijeme preleta satelita
# (oko 09:30 UTC) i maksimum tog dana iz istorijske arhive Open-Meteo (ERA5 reanaliza, zasnovana na mjerenjima).
# Zatim racuna koliko se prosjecna temperatura povrsine grada (izgradjene zone) slaze sa temperaturom vazduha.
# Ako satelitski podaci valjaju, toplijim danima mora odgovarati toplija povrsina (visoka korelacija).
#
# Pokretanje (iz foldera obrada):  python provjera.py
# Rezultat: ../web/podaci/provjera.json (aplikacija ga prikazuje u dijelu za urbaniste)
# Bez interneta (ponovo ocijeni vec preuzete parove):  python provjera.py --bez-preuzimanja

import json
import os
import urllib.request
from datetime import date

import numpy as np

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "podaci")
LAT, LNG = 42.4411, 19.2627
SAT_PRELET_UTC = 9  # Landsat preleti Podgoricu oko 09:30 UTC: prosjek 09 i 10 h


def preuzmi_vazduh(od, do):
    url = ("https://archive-api.open-meteo.com/v1/archive"
           f"?latitude={LAT}&longitude={LNG}&start_date={od}&end_date={do}"
           "&hourly=temperature_2m&daily=temperature_2m_max&timezone=UTC")
    with urllib.request.urlopen(url, timeout=60) as odgovor:
        return json.load(odgovor)


# kontrola kvaliteta: po vedrom ljetnom jutru asfalt i krovovi su znatno topliji od vazduha.
# Ako je prosjecna povrsina grada manje od PRAG_KONTROLE °C toplija od vazduha, snimak je
# vjerovatno pokvaren oblacima ili izmaglicom koje maska oblaka nije prepoznala - izbacuje se.
PRAG_KONTROLE = 3.0


def ocijeni(parovi):
    """Racuna pokazatelje iz parova [datum, temp. povrsine, temp. vazduha, maksimum dana]."""
    iskljuceni = [p[0] for p in parovi if p[1] - p[2] < PRAG_KONTROLE]
    dobri = [p for p in parovi if p[0] not in iskljuceni]
    lst = np.array([p[1] for p in dobri])
    vaz = np.array([p[2] for p in dobri])
    tmax = np.array([p[3] for p in dobri])
    nagib, odsjecak = np.polyfit(vaz, lst, 1)
    sve_l, sve_v = np.array([p[1] for p in parovi]), np.array([p[2] for p in parovi])

    # "toplotni visak grada": koliko je povrsina toplija od vazduha istog dana (uklanja uticaj vremena),
    # prosjek ljetnih snimaka (jun-avgust) po godini
    po_godini = {}
    for d, l, v, _ in dobri:
        if 6 <= int(d[5:7]) <= 8:
            po_godini.setdefault(d[:4], []).append(l - v)
    visak = [[g, len(v), round(float(np.mean(v)), 2), round(float(np.std(v)), 2)] for g, v in sorted(po_godini.items())]
    godine = np.array([int(g) for g, *_ in visak], dtype=float)
    trend = trend_se = None
    if len(visak) >= 3:
        y = np.array([v[2] for v in visak])
        trend, odsj = np.polyfit(godine, y, 1)
        ostatak = y - (trend * godine + odsj)   # standardna greska nagiba: da li je trend veci od slucajnih razlika
        trend_se = float(np.sqrt(np.sum(ostatak ** 2) / (len(y) - 2) / np.sum((godine - godine.mean()) ** 2)))

    return {
        "izvor": "Open-Meteo, istorijska arhiva (ERA5 reanaliza), temperatura vazduha na 2 m, Podgorica",
        "broj_snimaka": len(dobri),
        "r_vazduh": round(float(np.corrcoef(lst, vaz)[0, 1]), 3),
        "r_vazduh_svi": round(float(np.corrcoef(sve_l, sve_v)[0, 1]), 3),
        "r_maksimum": round(float(np.corrcoef(lst, tmax)[0, 1]), 3),
        "nagib": round(float(nagib), 2),
        "odsjecak": round(float(odsjecak), 1),
        "razlika_prosjek": round(float(np.mean(lst - vaz)), 1),
        "prag_kontrole": PRAG_KONTROLE,
        "iskljuceni": iskljuceni,
        "visak_po_godini": visak,  # [godina, broj snimaka, prosjecan visak °C, standardna devijacija]
        "trend_visak": None if trend is None else round(float(trend), 2),  # °C po godini
        "trend_greska": None if trend_se is None else round(trend_se, 2),  # standardna greska nagiba
        "parovi": parovi,  # [datum, prosjecna temp. povrsine, temp. vazduha u vrijeme preleta, maksimum dana]
    }


def izracunaj(serija, zone, arhiva):
    izgradjene = np.array([f["properties"]["zgrade"] > 0 for f in zone])
    sati = dict(zip(arhiva["hourly"]["time"], arhiva["hourly"]["temperature_2m"]))
    maks = dict(zip(arhiva["daily"]["time"], arhiva["daily"]["temperature_2m_max"]))
    parovi = []
    for datum, temp in zip(serija["datumi"], serija["temp"]):
        t = np.array([np.nan if v is None else v for v in temp])[izgradjene]
        if np.mean(~np.isnan(t)) < 0.8:
            continue  # previse zona bez podatka (oblaci) - prosjek ne bi bio uporediv
        h9, h10 = sati.get(f"{datum}T{SAT_PRELET_UTC:02d}:00"), sati.get(f"{datum}T{SAT_PRELET_UTC + 1:02d}:00")
        if h9 is None or h10 is None or maks.get(datum) is None:
            continue
        parovi.append([datum, round(float(np.nanmean(t)), 1), round((h9 + h10) / 2, 1), round(float(maks[datum]), 1)])
    return ocijeni(parovi)


def main():
    serija = json.load(open(os.path.join(WEB, "serija.json"), encoding="utf-8"))
    zone = json.load(open(os.path.join(WEB, "zone.geojson"), encoding="utf-8"))["features"]
    do = min(serija["datumi"][-1], str(date.today()))
    print(f"Preuzimam temperaturu vazduha {serija['datumi'][0]} - {do} (Open-Meteo arhiva)...")
    arhiva = preuzmi_vazduh(serija["datumi"][0], do)
    rezultat = izracunaj(serija, zone, arhiva)
    with open(os.path.join(WEB, "provjera.json"), "w", encoding="utf-8") as f:
        json.dump(rezultat, f, ensure_ascii=False, separators=(",", ":"))
    if rezultat["iskljuceni"]:
        print(f"Kontrola kvaliteta izbacuje {len(rezultat['iskljuceni'])} snimak/a: {', '.join(rezultat['iskljuceni'])}")
    print(f"Provjera: {rezultat['broj_snimaka']} snimaka, korelacija sa temperaturom vazduha r = {rezultat['r_vazduh']}, "
          f"sa maksimumom dana r = {rezultat['r_maksimum']}. Povrsina je u prosjeku {rezultat['razlika_prosjek']} °C toplija od vazduha.")
    print("Sacuvano u web/podaci/provjera.json")


if __name__ == "__main__":
    import sys
    if "--bez-preuzimanja" in sys.argv:
        putanja = os.path.join(WEB, "provjera.json")
        r = ocijeni(json.load(open(putanja, encoding="utf-8"))["parovi"])
        json.dump(r, open(putanja, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        print(f"Ponovo ocijenjeno: r = {r['r_vazduh']}, iskljuceni: {r['iskljuceni']}, trend viska {r['trend_visak']} °C/god")
    else:
        main()
