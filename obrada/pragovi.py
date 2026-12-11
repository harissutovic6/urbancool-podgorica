# UrbanCool Podgorica - pragovi pravila izracunati iz podataka i literature
#
# Temperatura povrsine: metoda "srednja vrijednost +/- 0,5 standardne devijacije",
#   uobicajena u studijama urbanih toplotnih ostrva. Racuna se na "tipicnom ljetnom danu"
#   (medijan svih snimaka jun-avgust po zoni), za izgradjene zone. Ako ljetnih snimaka
#   ima manje od 3, koriste se svi snimci zajedno.
# NDVI: granice 0,2 i 0,5 iz USGS/NASA tumacenja NDVI (ispod 0,2 gotovo bez vegetacije,
#   0,2-0,5 rijetka vegetacija, iznad 0,5 gusta vegetacija).
# Izgradjenost: 25. i 75. percentil broja zgrada u izgradjenim zonama (relativno za Podgoricu).

import numpy as np


def iskljuceni_snimci():
    """Datumi koje je kontrola kvaliteta (provjera.py) izbacila kao pokvarene oblacima ili izmaglicom."""
    import json, os
    putanja = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "podaci", "provjera.json")
    try:
        return set(json.load(open(putanja, encoding="utf-8")).get("iskljuceni", []))
    except (OSError, ValueError):
        return set()


def izracunaj(serija, zgrade):
    """serija: lista (datum, lst_zone, ndvi_zone); zgrade: broj zgrada po zoni (isti raspored)."""
    izbaci = iskljuceni_snimci()
    serija = [s for s in serija if str(s[0]) not in izbaci]
    izgradjene = zgrade.ravel() > 0
    ljetni = [lst.ravel() for datum, lst, _ in serija if 6 <= int(str(datum)[5:7]) <= 8]
    if len(ljetni) >= 3:
        with np.errstate(all="ignore"):
            import warnings
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                temp = np.nanmedian(np.array(ljetni), axis=0)[izgradjene]
        osnova = f"tipičan ljetni dan (medijan {len(ljetni)} snimaka jun–avgust)"
    else:
        temp = np.concatenate([lst.ravel()[izgradjene] for _, lst, _ in serija])
        osnova = f"svi snimci zajedno ({len(serija)})"
    temp = temp[~np.isnan(temp)]
    mu, sd = float(temp.mean()), float(temp.std())
    z25, z75 = np.percentile(zgrade.ravel()[izgradjene], [25, 75])
    return {
        "temp_visoka": round(mu + 0.5 * sd, 1),
        "temp_niska": round(mu - 0.5 * sd, 1),
        "temp_prosjek": round(mu, 1),
        "temp_sd": round(sd, 2),
        "ndvi_slaba": 0.2,
        "ndvi_bogata": 0.5,
        "zgrade_visoka": int(round(z75)),
        "zgrade_niska": int(round(z25)),
        "broj_snimaka": len(serija),
        "osnova": osnova,
    }


def upisi_u_bazu(baza, p):
    """Postavlja pragove u pravila P1-P9 i dodaje obrazlozenje u bazu znanja."""
    tv, tn = p["temp_visoka"], p["temp_niska"]
    nb, ns = p["ndvi_bogata"], p["ndvi_slaba"]
    zv, zn = p["zgrade_visoka"], p["zgrade_niska"]
    z = lambda x: str(x).replace(".", ",")
    pravila = {
        "P1": ([["temperatura", ">=", tv]], f"AKO je temperatura površine ≥ {z(tv)} °C ONDA je temperatura visoka"),
        "P2": ([["temperatura", ">=", tn], ["temperatura", "<", tv]], f"AKO je temperatura površine između {z(tn)} i {z(tv)} °C ONDA je temperatura srednja"),
        "P3": ([["temperatura", "<", tn]], f"AKO je temperatura površine < {z(tn)} °C ONDA je temperatura niska"),
        "P4": ([["ndvi", "<", ns]], f"AKO je NDVI < {z(ns)} ONDA je vegetacija slaba"),
        "P5": ([["ndvi", ">=", ns], ["ndvi", "<", nb]], f"AKO je NDVI između {z(ns)} i {z(nb)} ONDA je vegetacija umjerena"),
        "P6": ([["ndvi", ">=", nb]], f"AKO je NDVI ≥ {z(nb)} ONDA je vegetacija bogata"),
        "P7": ([["zgrade", ">=", zv]], f"AKO u zoni ima {zv} ili više zgrada ONDA je izgrađenost visoka"),
        "P8": ([["zgrade", ">=", zn], ["zgrade", "<", zv]], f"AKO u zoni ima od {zn} do {zv - 1} zgrada ONDA je izgrađenost srednja"),
        "P9": ([["zgrade", "<", zn]], f"AKO u zoni ima manje od {zn} zgrada ONDA je izgrađenost niska"),
    }
    for pravilo in baza["klasifikacija"]:
        if pravilo["id"] in pravila:
            pravilo["ako"], pravilo["opis"] = pravila[pravilo["id"]]
    baza["pragovi"] = {
        **p,
        "obrazlozenje": {
            "temperatura": f"Metoda srednja vrijednost ± 0,5 standardne devijacije, uobičajena u studijama urbanih toplotnih ostrva. "
                           f"Računato na izgrađenim zonama, osnova: {p['osnova']}; prosjek {z(p['temp_prosjek'])} °C, standardna devijacija {z(p['temp_sd'])} °C.",
            "ndvi": "Granice 0,2 i 0,5 prema tumačenju NDVI-ja USGS-a i NASA-e: ispod 0,2 gotovo bez vegetacije, 0,2–0,5 rijetka vegetacija, iznad 0,5 gusta vegetacija.",
            "zgrade": f"25. i 75. percentil broja zgrada u izgrađenim zonama Podgorice ({zn} i {zv} zgrada), tj. relativna gustina za ovaj grad.",
        },
    }
    return baza
