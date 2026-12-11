# UrbanCool Podgorica - AUTOMATSKO preuzimanje Landsat 8/9 snimaka
#
# Preko javnog STAC kataloga (Microsoft Planetary Computer) pronalazi sve snimke
# Podgorice u toplom dijelu godine, iz svakog cita SAMO isjecak grada (bez
# skidanja cijelog snimka od 1 GB), uklanja oblake i cuva rezultat po datumu.
# Vec obradjeni datumi se preskacu, pa svako sljedece pokretanje dodaje samo nove snimke.
#
# Pokretanje:    python preuzmi_landsat.py                (od 2021. do danas)
#                python preuzmi_landsat.py 2024-05-01     (od zadatog datuma)
# Potrebno:      pip install rasterio pystac-client planetary-computer

import json
import os
import sys
from datetime import date

import numpy as np
import planetary_computer
import pystac_client

from landsat import izracunaj, sacuvaj, FOLDER_SERIJE
from mreza import ucitaj_na_mrezu, GRANICE_WGS84

KATALOG = "https://planetarycomputer.microsoft.com/api/stac/v1"
MJESECI = range(5, 10)        # maj - septembar (sezona toplotnog opterecenja)
MAKS_OBLACNOST_SNIMKA = 40    # % oblacnosti cijelog snimka (grubi filter)
MIN_ISPRAVNIH_ZONA = 0.80     # snimak se cuva ako je bar 80% zona bez oblaka
ODBACENI = os.path.join(FOLDER_SERIJE, "odbaceni.json")

# brze citanje fajlova sa interneta (cita se samo potrebni dio)
os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("GDAL_HTTP_MAX_RETRY", "3")


def pronadji_snimke(od):
    katalog = pystac_client.Client.open(KATALOG, modifier=planetary_computer.sign_inplace)
    pretraga = katalog.search(
        collections=["landsat-c2-l2"],
        bbox=GRANICE_WGS84,
        datetime=f"{od}/{date.today()}",
        query={"eo:cloud_cover": {"lt": MAKS_OBLACNOST_SNIMKA},
               "platform": {"in": ["landsat-8", "landsat-9"]}},
    )
    po_datumu = {}
    for snimak in pretraga.items():
        d = snimak.datetime.date()
        if d.month in MJESECI:
            po_datumu.setdefault(d.isoformat(), []).append(snimak)
    return dict(sorted(po_datumu.items()))


def obradi_datum(snimci):
    """Isti prelaz satelita moze dati dva susjedna snimka (npr. red 030 i 031) - spajamo ih."""
    lst = ndvi = None
    for s in snimci:
        a = s.assets
        l, n = izracunaj(
            ucitaj_na_mrezu(a["lwir11"].href),
            ucitaj_na_mrezu(a["red"].href),
            ucitaj_na_mrezu(a["nir08"].href),
            ucitaj_na_mrezu(a["qa_pixel"].href),
        )
        lst = l if lst is None else np.where(np.isnan(lst), l, lst)
        ndvi = n if ndvi is None else np.where(np.isnan(ndvi), n, ndvi)
    return lst, ndvi


def main():
    od = sys.argv[1] if len(sys.argv) > 1 else "2021-01-01"
    os.makedirs(FOLDER_SERIJE, exist_ok=True)
    odbaceni = json.load(open(ODBACENI)) if os.path.exists(ODBACENI) else {}

    print("Pretrazujem katalog satelitskih snimaka ...")
    datumi = pronadji_snimke(od)
    print(f"Pronadjeno {len(datumi)} datuma sa snimcima u sezoni.")

    novih = 0
    for datum, snimci in datumi.items():
        if os.path.exists(os.path.join(FOLDER_SERIJE, f"{datum}.npz")) or datum in odbaceni:
            continue
        print(f"  {datum}: obradjujem {len(snimci)} snimak/a ...", end=" ", flush=True)
        try:
            lst, ndvi = obradi_datum(snimci)
        except Exception as e:  # npr. privremena greska servera - pokusace se sljedeci put
            print(f"greska ({e}), preskacem")
            continue
        ispravno = float(np.mean(~np.isnan(lst)))
        if ispravno < MIN_ISPRAVNIH_ZONA:
            print(f"odbacen (oblaci, ispravno samo {ispravno:.0%} zona)")
            odbaceni[datum] = round(ispravno, 2)
            continue
        sacuvaj(datum, lst, ndvi, ", ".join(s.id for s in snimci))
        novih += 1
        print(f"sacuvan ({ispravno:.0%} zona bez oblaka)")

    json.dump(odbaceni, open(ODBACENI, "w"), indent=1)
    print(f"Gotovo. Novih snimaka: {novih}. Sada pokreni: python glavni.py")


if __name__ == "__main__":
    main()
