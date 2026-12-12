# UrbanCool Podgorica - ljeta od 2013. do danas: toplota i izgradjenost po godinama
#
# Za kliza godina: za svako ljeto (jun-avgust) od 2013. (Landsat 8) do danas preuzima vedre snimke
# i po zoni racuna temperaturu povrsine, NDVI i UDIO IZGRADJENE POVRSINE.
#
# Izgradjena povrsina se odredjuje iz istog Landsat snimka (nema istorijskih podataka o zgradama):
#   NDBI = (SWIR1 - NIR) / (SWIR1 + NIR)       (kanali B6 i B5; beton, asfalt i krovovi imaju visok SWIR)
#   piksel je izgradjen ako je NDBI - NDVI > 0  (indeks izgradjenosti BU, Zha i sar. 2003)
#   udio izgradjenosti zone = koliki dio njenih 49 piksela je izgradjen (0-100 %)
#
# Zatim racuna vezu izmedju nove gradnje i zagrijavanja: za svaku zonu promjenu izgradjenosti
# i promjenu relativne toplote (bez uticaja vremena) izmedju prvih i zadnjih ljeta.
#
# Pokretanje (iz foldera obrada):  python ljeta.py              (preuzme sta fali, pa izracuna)
#                                  python ljeta.py --bez-preuzimanja
# Rezultat: ../web/podaci/ljeta.json

import json
import os
import sys
from datetime import date

import numpy as np

from mreza import po_zonama

FOLDER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "podaci", "ljeta")
WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "podaci")
PRVA_GODINA = 2013
MJESECI = (6, 7, 8)
MAKS_OBLACNOST = 40
MIN_ISPRAVNIH_ZONA = 0.80
MASKA_OBLAKA = (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4)


def izracunaj_snimak(st, crveni_dn, nir_dn, swir_dn, qa):
    """Kanali na mrezi -> po zonama: LST (°C), NDVI i udio izgradjenih piksela (0-1)."""
    validno = (st > 0) & (crveni_dn > 0) & (nir_dn > 0) & (swir_dn > 0) & ((qa.astype("uint16") & MASKA_OBLAKA) == 0)
    lst = st * 0.00341802 + 149.0 - 273.15
    crveni, nir, swir = (x * 0.0000275 - 0.2 for x in (crveni_dn, nir_dn, swir_dn))
    with np.errstate(all="ignore"):
        ndvi = (nir - crveni) / (nir + crveni)
        ndbi = (swir - nir) / (swir + nir)
    izgr = ((ndbi - ndvi) > 0).astype(float)
    udio = po_zonama(validno.astype(float), np.mean)
    rez = []
    for x in (lst, ndvi, izgr):
        z = po_zonama(np.where(validno, x, np.nan))
        rez.append(np.where(udio >= 0.5, z, np.nan).astype("float32"))
    return rez


def preuzmi():
    import planetary_computer
    import pystac_client
    from mreza import ucitaj_na_mrezu, GRANICE_WGS84

    os.makedirs(FOLDER, exist_ok=True)
    katalog = pystac_client.Client.open("https://planetarycomputer.microsoft.com/api/stac/v1", modifier=planetary_computer.sign_inplace)
    for god in range(PRVA_GODINA, date.today().year + 1):
        pretraga = katalog.search(collections=["landsat-c2-l2"], bbox=GRANICE_WGS84,
                                  datetime=f"{god}-06-01/{god}-08-31",
                                  query={"eo:cloud_cover": {"lt": MAKS_OBLACNOST}, "platform": {"in": ["landsat-8", "landsat-9"]}})
        po_datumu = {}
        for s in pretraga.items():
            po_datumu.setdefault(s.datetime.date().isoformat(), []).append(s)
        print(f"{god}: {len(po_datumu)} datuma")
        for datum, snimci in sorted(po_datumu.items()):
            putanja = os.path.join(FOLDER, f"{datum}.npz")
            if os.path.exists(putanja) or os.path.exists(putanja + ".odbacen"):
                continue
            try:
                lst = ndvi = izgr = None
                for s in snimci:
                    a = s.assets
                    l, n, b = izracunaj_snimak(*(ucitaj_na_mrezu(a[k].href) for k in ("lwir11", "red", "nir08", "swir16", "qa_pixel")))
                    lst = l if lst is None else np.where(np.isnan(lst), l, lst)
                    ndvi = n if ndvi is None else np.where(np.isnan(ndvi), n, ndvi)
                    izgr = b if izgr is None else np.where(np.isnan(izgr), b, izgr)
            except Exception as e:
                print(f"  {datum}: greska ({e}), preskacem")
                continue
            ispravno = float(np.mean(~np.isnan(lst)))
            if ispravno < MIN_ISPRAVNIH_ZONA:
                open(putanja + ".odbacen", "w").write(f"{ispravno:.2f}")
                print(f"  {datum}: odbacen (oblaci)")
                continue
            np.savez_compressed(putanja, lst=lst, ndvi=ndvi, izgr=izgr)
            print(f"  {datum}: sacuvan ({ispravno:.0%} zona)")


def agregiraj(snimci, zone):
    """snimci: lista (datum, lst, ndvi, izgr) kao nizovi po zoni (redoslijed = zone.geojson).
    Vraca rjecnik za ljeta.json: medijan po ljetu + analiza veze gradnje i toplote."""
    zgrade = np.array([f["properties"]["zgrade"] for f in zone])
    po_god = {}
    for d, l, n, b in snimci:
        if int(d[5:7]) in MJESECI:
            po_god.setdefault(d[:4], []).append((l, n, b))
    godine = [g for g in sorted(po_god) if len(po_god[g]) >= 2]
    T, V, B, broj = [], [], [], []
    import warnings
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        for g in godine:
            s = po_god[g]
            T.append(np.nanmedian([x[0] for x in s], axis=0))
            V.append(np.nanmedian([x[1] for x in s], axis=0))
            B.append(np.nanmedian([x[2] for x in s], axis=0))
            broj.append(len(s))
    T, V, B = np.array(T), np.array(V), np.array(B)

    # relativna toplota bez uticaja vremena: standardizovano po ljetu (izgradjene zone)
    izgr_zone = zgrade > 0
    mu = np.nanmean(T[:, izgr_zone], axis=1)[:, None]
    sd = np.nanstd(T[:, izgr_zone], axis=1)[:, None]
    Z = (T - mu) / sd
    S = float(np.nanmean(sd))

    analiza = None
    if len(godine) >= 4:
        a, b = slice(0, 2), slice(len(godine) - 2, len(godine))       # prva i zadnja dva ljeta
        dT = (np.nanmean(Z[b], axis=0) - np.nanmean(Z[a], axis=0)) * S  # °C
        dV = np.nanmean(V[b], axis=0) - np.nanmean(V[a], axis=0)
        # Gradnja (i krcenje) se na satelitu vidi kao GUBITAK ZELENILA: zelena povrsina postaje beton, asfalt ili krov.
        # Binarni indeks izgradjenosti (NDBI - NDVI > 0) u ljetnoj Podgorici skoro nikad nije pozitivan (suva zemlja i
        # krovovi imaju slican odziv), pa se kao pokazatelj promjene koristi pad NDVI-ja izmedju prvih i zadnjih ljeta.
        grad = (zgrade > 0) & ~np.isnan(dT) & ~np.isnan(dV)
        gubitak = grad & (dV <= -0.05)
        stabilno = grad & (np.abs(dV) < 0.02)
        nagib = float(np.polyfit(dV[grad], dT[grad], 1)[0]) * -0.1
        analiza = {
            "od": f"{godine[0]}–{godine[1]}", "do": f"{godine[-2]}–{godine[-1]}",
            "pokazatelj": "pad NDVI (gubitak zelenila)",
            "r": round(float(np.corrcoef(dV[grad], dT[grad])[0, 1]), 2),
            "nagib_01": round(nagib, 2),                        # °C kad NDVI padne za 0,1
            "gubitak_zona": int(gubitak.sum()),
            "gubitak_dT": round(float(np.mean(dT[gubitak])), 2) if gubitak.any() else None,
            "stabilno_zona": int(stabilno.sum()),
            "stabilno_dT": round(float(np.mean(dT[stabilno])), 2) if stabilno.any() else None,
        }

    def niz(x, k, cijeli=False):
        return [[None if np.isnan(v) else (int(round(v * k)) if cijeli else round(float(v), k)) for v in red] for red in x]

    return {
        "izvor": "Landsat 8/9 Collection 2 Level-2 (USGS), Microsoft Planetary Computer; izgradjenost: NDBI - NDVI > 0",
        "azurirano": date.today().isoformat(),
        "godine": godine, "broj": broj,
        "temp": niz(T, 1), "ndvi": niz(V, 2), "izgr": niz(B, 100, True),
        "analiza": analiza,
    }


def main():
    if "--bez-preuzimanja" not in sys.argv:
        preuzmi()
    import glob
    zone = json.load(open(os.path.join(WEB, "zone.geojson"), encoding="utf-8"))["features"]
    rk = [(f["properties"]["r"], f["properties"]["k"]) for f in zone]
    snimci = []
    for f in sorted(glob.glob(os.path.join(FOLDER, "*.npz"))):
        d = np.load(f)
        snimci.append((os.path.basename(f)[:10], *(np.array([d[k][r, c] for r, c in rk]) for k in ("lst", "ndvi", "izgr"))))
    rez = agregiraj(snimci, zone)
    json.dump(rez, open(os.path.join(WEB, "ljeta.json"), "w", encoding="utf-8"), separators=(",", ":"))
    print(f"Ljeta: {', '.join(f'{g} ({n})' for g, n in zip(rez['godine'], rez['broj']))}")
    if rez["analiza"]:
        a = rez["analiza"]
        print(f"Zelenilo i toplota {a['od']} -> {a['do']}: r = {a['r']}, pad NDVI za 0,1 = {a['nagib_01']:+} °C; "
              f"gubitak zelenila ({a['gubitak_zona']} zona): {a['gubitak_dT']:+} °C, stabilno ({a['stabilno_zona']}): {a['stabilno_dT']:+} °C")


if __name__ == "__main__":
    main()
