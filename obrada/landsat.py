# UrbanCool Podgorica - obrada jednog Landsat 8/9 Level-2 snimka
# Iz kanala racuna temperaturu povrsine (LST) i NDVI po zonama,
# a pomocu QA_PIXEL kanala uklanja oblake i sjenke oblaka.

import glob
import os
import numpy as np
from mreza import ucitaj_na_mrezu, po_zonama, N

FOLDER_SERIJE = os.path.join(os.path.dirname(__file__), "..", "podaci", "landsat")
FOLDER_PODATAKA = os.path.join(os.path.dirname(__file__), "..", "podaci")

# QA_PIXEL: bit 1 = prosireni oblak, 2 = cirus, 3 = oblak, 4 = sjenka oblaka
MASKA_OBLAKA = (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4)
MIN_POKRIVENOST_ZONE = 0.5  # zona se racuna ako je bar pola njenih piksela ispravno


def izracunaj(st, crveni_dn, nir_dn, qa=None):
    """Ulaz: kanali na fiksnoj mrezi. Izlaz: LST i NDVI po zonama (NaN = nema podatka)."""
    validno = (st > 0) & (crveni_dn > 0) & (nir_dn > 0)
    if qa is not None:
        validno &= (qa.astype("uint16") & MASKA_OBLAKA) == 0

    # Landsat Collection 2 Level-2 faktori skaliranja
    lst = st * 0.00341802 + 149.0 - 273.15                 # stepeni Celzijusa
    crveni = crveni_dn * 0.0000275 - 0.2
    nir = nir_dn * 0.0000275 - 0.2
    with np.errstate(all="ignore"):
        ndvi = (nir - crveni) / (nir + crveni)

    lst = np.where(validno, lst, np.nan)
    ndvi = np.where(validno, ndvi, np.nan)

    udio = po_zonama(validno.astype(float), np.mean)
    lst_z = np.where(udio >= MIN_POKRIVENOST_ZONE, po_zonama(lst), np.nan)
    ndvi_z = np.where(udio >= MIN_POKRIVENOST_ZONE, po_zonama(ndvi), np.nan)
    return lst_z.astype("float32"), ndvi_z.astype("float32")


def sacuvaj(datum, lst_z, ndvi_z, izvor):
    os.makedirs(FOLDER_SERIJE, exist_ok=True)
    np.savez_compressed(os.path.join(FOLDER_SERIJE, f"{datum}.npz"), lst=lst_z, ndvi=ndvi_z, izvor=izvor)


def obradi_rucne_snimke():
    """Snimci preuzeti rucno sa EarthExplorer-a, nazvani rucno_GGGGMMDD_<KANAL>.tif."""
    for st_fajl in sorted(glob.glob(os.path.join(FOLDER_PODATAKA, "rucno_*_ST_B10.tif"))):
        d = os.path.basename(st_fajl).split("_")[1]
        datum = f"{d[:4]}-{d[4:6]}-{d[6:]}"
        if os.path.exists(os.path.join(FOLDER_SERIJE, f"{datum}.npz")):
            continue
        prefiks = st_fajl.replace("_ST_B10.tif", "")
        qa_fajl = prefiks + "_QA_PIXEL.tif"
        lst_z, ndvi_z = izracunaj(
            ucitaj_na_mrezu(st_fajl),
            ucitaj_na_mrezu(prefiks + "_SR_B4.tif"),
            ucitaj_na_mrezu(prefiks + "_SR_B5.tif"),
            ucitaj_na_mrezu(qa_fajl) if os.path.exists(qa_fajl) else None,
        )
        sacuvaj(datum, lst_z, ndvi_z, "EarthExplorer (rucno)")
        print(f"Obradjen rucni snimak {datum}")


def ucitaj_seriju():
    """Vraca listu (datum, lst_z, ndvi_z) za sve obradjene snimke, hronoloski."""
    serija = []
    for f in sorted(glob.glob(os.path.join(FOLDER_SERIJE, "*.npz"))):
        d = np.load(f)
        serija.append((os.path.basename(f)[:-4], d["lst"], d["ndvi"]))
    return serija
