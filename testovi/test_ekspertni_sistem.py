# UrbanCool Podgorica - automatski testovi ekspertnog sistema i obrade (Python)
# Pokretanje iz foldera projekta:  python -m unittest discover testovi -v
import json
import os
import sys
import unittest

import numpy as np

KORIJEN = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(KORIJEN, "obrada"))

from zakljucivanje import zakljuci, BAZA  # noqa: E402
import pragovi  # noqa: E402

P = BAZA["pragovi"]
VRUCE, MLAKO, HLADNO = P["temp_visoka"] + 2, (P["temp_niska"] + P["temp_visoka"]) / 2, P["temp_niska"] - 2


class Klasifikacija(unittest.TestCase):
    def opterecenje(self, temperatura, ndvi, zgrade):
        cinjenice, _ = zakljuci({"temperatura": temperatura, "ndvi": ndvi, "zgrade": zgrade})
        return cinjenice

    def test_vruca_izgradjena_zona_bez_zelenila_je_visoko(self):
        c = self.opterecenje(VRUCE, 0.1, 40)
        self.assertEqual(c["opterecenje"], "visoko")
        self.assertEqual(c["preporuka"], "Zeleni krovovi, svijetle površine i hladovina")

    def test_vruca_zona_sa_malo_zelenila_je_prioritet_za_sadnju(self):
        c = self.opterecenje(VRUCE, 0.3, 5)
        self.assertEqual(c["opterecenje"], "visoko")
        self.assertEqual(c["preporuka"], "Prioritet za sadnju drveća i nove zelene površine")

    def test_vruca_zona_sa_bogatim_zelenilom_nije_prioritet(self):
        c = self.opterecenje(VRUCE, 0.6, 5)
        self.assertEqual(c["opterecenje"], "srednje")
        self.assertNotIn("preporuka", c)

    def test_srednja_temperatura_i_bogato_zelenilo_je_nisko(self):
        self.assertEqual(self.opterecenje(MLAKO, 0.6, 2)["opterecenje"], "nisko")

    def test_srednja_temperatura_je_srednje(self):
        self.assertEqual(self.opterecenje(MLAKO, 0.3, 10)["opterecenje"], "srednje")

    def test_hladna_zelena_zona_se_cuva(self):
        c = self.opterecenje(HLADNO, 0.7, 0)
        self.assertEqual(c["opterecenje"], "nisko")
        self.assertEqual(c["preporuka"], "Očuvati kao prirodno rashladno područje")

    def test_granice_pragova(self):
        # tacno na pragu vazi visa klasa (>=), malo ispod - niza
        self.assertEqual(self.opterecenje(P["temp_visoka"], 0.3, 10)["temp"], "visoka")
        self.assertEqual(self.opterecenje(P["temp_visoka"] - 0.01, 0.3, 10)["temp"], "srednja")
        self.assertEqual(self.opterecenje(MLAKO, 0.5, 10)["vegetacija"], "bogata")
        self.assertEqual(self.opterecenje(MLAKO, 0.2, 10)["vegetacija"], "umjerena")

    def test_ulancavanje_unaprijed_izvodi_vise_nivoa(self):
        # iz 3 polazne cinjenice izvodi se 3 osnovne, pa opterecenje, pa preporuka
        cinjenice, primijenjena = zakljuci({"temperatura": VRUCE, "ndvi": 0.1, "zgrade": 40})
        self.assertEqual(primijenjena, ["P1", "P4", "P7", "P10", "P17"])
        self.assertEqual(len(cinjenice), 3 + 5)

    def test_svaka_kombinacija_daje_tacno_jedno_opterecenje(self):
        for t in (HLADNO, MLAKO, VRUCE):
            for v in (0.1, 0.3, 0.7):
                for z in (0, 10, 50):
                    self.assertIn(self.opterecenje(t, v, z).get("opterecenje"), ("nisko", "srednje", "visoko"), (t, v, z))

    def test_nema_podataka_nema_zakljucka(self):
        cinjenice, _ = zakljuci({"temperatura": None, "ndvi": None, "zgrade": 5})
        self.assertNotIn("opterecenje", cinjenice)


class DnevniRizik(unittest.TestCase):
    def rizik(self, tmax, opterecenje):
        return zakljuci({"tmax": tmax, "opterecenje": opterecenje}, "dnevni_rizik")[0]

    def test_tabela_rizika(self):
        self.assertEqual(self.rizik(38, "visoko")["rizik"], "vrlo visok")
        self.assertEqual(self.rizik(38, "srednje")["rizik"], "visok")
        self.assertEqual(self.rizik(32, "visoko")["rizik"], "visok")
        self.assertEqual(self.rizik(32, "nisko")["rizik"], "umjeren")
        self.assertEqual(self.rizik(25, "visoko")["rizik"], "nizak")

    def test_savjet_slijedi_iz_rizika(self):
        self.assertIn("11 do 17", self.rizik(38, "visoko")["savjet"])


class Osvjezenje(unittest.TestCase):
    def test_pravila_za_stanicu_za_vodu(self):
        z = lambda c: zakljuci(c, "osvjezenje")[0]
        self.assertNotIn("stanica", z({"duzina_km": 0.8, "tmax": 38}))             # kratka ruta - ne treba
        self.assertEqual(z({"duzina_km": 1.2, "tmax": 31})["stanica"], "preporucena")  # O1
        self.assertIn("pola puta", z({"duzina_km": 1.2, "tmax": 31})["savjet"])        # O4
        self.assertIn("ponesite vodu", z({"duzina_km": 1.2, "tmax": 36})["savjet"])    # O3 ima prednost
        self.assertEqual(z({"duzina_km": 3.0})["stanica"], "preporucena")              # O2, bez prognoze
        self.assertNotIn("stanica", z({"duzina_km": 1.5}))                             # bez prognoze i kratko


class Klima(unittest.TestCase):
    def test_vreli_dani_i_tropske_noci(self):
        import klima
        dani = [["2025-07-01", 31.0, 21.0], ["2025-07-02", 36.2, 19.0], ["2025-07-03", 29.9, 20.0], ["2026-01-01", 5.0, -2.0]]
        self.assertEqual(klima.statistika(dani), [["2025", 3, 2, 1, 2, 36.2], ["2026", 1, 0, 0, 0, 5.0]])

    def test_dopisuje_samo_nove_dane(self):
        import klima, tempfile
        stari = (klima.PUTANJA, klima.preuzmi)
        with tempfile.TemporaryDirectory() as d:
            klima.PUTANJA = os.path.join(d, "klima.json")
            json.dump({"dani": [["2021-01-01", 10.0, 2.0]]}, open(klima.PUTANJA, "w"))
            pozivi = []
            klima.preuzmi = lambda od, do: pozivi.append(od) or [[od, 12.0, 3.0]]
            try:
                klima.main()
            finally:
                klima.PUTANJA, klima.preuzmi = stari[0], stari[1]
            self.assertEqual(pozivi, ["2021-01-02"])
            self.assertEqual(len(json.load(open(os.path.join(d, "klima.json")))["dani"]), 2)


class LjetaIGradnja(unittest.TestCase):
    def test_izgradjen_piksel_po_indeksu_ndbi_minus_ndvi(self):
        import ljeta
        from mreza import VISINA, SIRINA
        jedan = lambda v: np.full((VISINA, SIRINA), v, dtype=float)
        dn = lambda refl: (refl + 0.2) / 0.0000275       # refleksija -> DN
        # beton: NIR 0.25, SWIR 0.35 (NDBI > 0), crveni 0.2 (NDVI ~ 0.11) -> izgradjeno
        _, _, b = ljeta.izracunaj_snimak(jedan(45000), jedan(dn(0.20)), jedan(dn(0.25)), jedan(dn(0.35)), jedan(0))
        self.assertTrue(np.all(b == 1))
        # trava: NIR 0.40, SWIR 0.20, crveni 0.05 -> nije izgradjeno
        _, _, b = ljeta.izracunaj_snimak(jedan(45000), jedan(dn(0.05)), jedan(dn(0.40)), jedan(dn(0.20)), jedan(0))
        self.assertTrue(np.all(b == 0))

    def test_gubitak_zelenila_i_zagrijavanje(self):
        import ljeta
        zone = json.load(open(os.path.join(KORIJEN, "web", "podaci", "zone.geojson"), encoding="utf-8"))["features"]
        n = len(zone)
        rng = np.random.default_rng(0)
        osnova, nove = rng.normal(42, 3, n), np.zeros(n, bool)
        nove[::25] = True
        snimci = []
        for g in range(2013, 2019):
            k = (g - 2013) / 5
            for d in ("07-01", "07-17"):
                snimci.append((f"{g}-{d}", osnova + nove * 2 * k + (g % 2), 0.4 - nove * 0.25 * k, 0.2 + nove * 0.5 * k))
        a = ljeta.agregiraj(snimci, zone)["analiza"]
        self.assertGreater(a["gubitak_dT"], 1.0)        # zone koje su izgubile zelenilo su se zagrijale
        self.assertLess(abs(a["stabilno_dT"]), 0.3)
        self.assertLess(a["r"], -0.5)                    # manje zelenila -> toplije


class Pragovi(unittest.TestCase):
    def test_srednja_vrijednost_plus_minus_pola_standardne_devijacije(self):
        zgrade = np.array([[1, 2, 3, 4, 0]])
        lst = np.array([[40.0, 42.0, 44.0, 46.0, 99.0]])  # zadnja zona nema zgrada - ne ulazi u racun
        serija = [("2025-07-01", lst, None), ("2025-07-15", lst, None), ("2025-08-01", lst, None)]
        p = pragovi.izracunaj(serija, zgrade)
        sd = np.std([40, 42, 44, 46])
        self.assertAlmostEqual(p["temp_visoka"], round(43 + 0.5 * sd, 1))
        self.assertAlmostEqual(p["temp_niska"], round(43 - 0.5 * sd, 1))
        self.assertEqual((p["ndvi_slaba"], p["ndvi_bogata"]), (0.2, 0.5))

    def test_pragovi_u_bazi_odgovaraju_pravilima(self):
        pravila = {r["id"]: r for r in BAZA["klasifikacija"]}
        self.assertEqual(pravila["P1"]["ako"][0][2], P["temp_visoka"])
        self.assertEqual(pravila["P3"]["ako"][0][2], P["temp_niska"])
        self.assertEqual(pravila["P7"]["ako"][0][2], P["zgrade_visoka"])


class KontrolaKvaliteta(unittest.TestCase):
    def test_snimak_hladniji_od_ocekivanog_se_izbacuje(self):
        import provjera
        parovi = [[f"2025-07-{d:02d}", 30 + d, 22 + d * 0.8, 30 + d] for d in range(1, 12)]
        parovi.append(["2025-07-20", 26.0, 25.0, 28.0])   # povrsina samo 1 °C toplija od vazduha - oblaci
        r = provjera.ocijeni(parovi)
        self.assertEqual(r["iskljuceni"], ["2025-07-20"])
        self.assertEqual(r["broj_snimaka"], 11)
        self.assertGreater(r["r_vazduh"], 0.99)


class Podaci(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        web = os.path.join(KORIJEN, "web", "podaci")
        cls.serija = json.load(open(os.path.join(web, "serija.json"), encoding="utf-8"))
        cls.zone = json.load(open(os.path.join(web, "zone.geojson"), encoding="utf-8"))["features"]

    def test_serija_je_uskladjena(self):
        s, n = self.serija, len(self.zone)
        self.assertEqual(len(s["datumi"]), len(s["temp"]))
        self.assertEqual(len(s["datumi"]), len(s["klasa"]))
        self.assertEqual(s["datumi"], sorted(s["datumi"]))
        for niz in s["temp"] + s["ndvi"] + s["klasa"]:
            self.assertEqual(len(niz), n)

    def test_id_zone_je_redni_broj(self):
        self.assertTrue(all(f["id"] == i for i, f in enumerate(self.zone)))

    def test_temperature_su_realne(self):
        sve = np.array([v for d in self.serija["temp"] for v in d if v is not None])
        self.assertGreater(sve.min(), -10)
        self.assertLess(sve.max(), 75)

    def test_klase_odgovaraju_pravilima(self):
        # sacuvana klasa za najnoviji snimak = ono sto pravila danas zakljucuju
        kod = {"nisko": 0, "srednje": 1, "visoko": 2}
        s, i = self.serija, -1
        for z in range(0, len(self.zone), 37):
            t, v = s["temp"][i][z], s["ndvi"][i][z]
            if t is None or v is None:
                continue
            c, _ = zakljuci({"temperatura": t, "ndvi": v, "zgrade": self.zone[z]["properties"]["zgrade"]})
            self.assertEqual(s["klasa"][i][z], kod[c["opterecenje"]], z)


if __name__ == "__main__":
    unittest.main(verbosity=2)
