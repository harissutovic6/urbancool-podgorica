# UrbanCool Podgorica

Inteligentna analiza urbanih toplotnih zona i zelenih površina.

Web aplikacija koja na osnovu satelitskih snimaka Landsat 8/9, podataka iz OpenStreetMap-a i
vremenske prognoze Open-Meteo prikazuje toplotno opterećenje djelova Podgorice i dnevni toplotni rizik.
Zone se klasifikuju ekspertnim sistemom (pravila AKO–ONDA, ulančavanje unaprijed).

Aplikacija ima dva odvojena dijela, koji se biraju na početnoj stranici ili u zaglavlju (adrese `#gradjani` i `#urbanisti`):

- **Građani** – izbor polazišta i odredišta (naselje, trenutna lokacija ili tačka na mapi), najhladnija pješačka ruta u poređenju sa najkraćom, hladna mjesta u blizini (3 najbliža parka/šume sa rutom do njih), dnevni toplotni rizik (prognoza Open-Meteo ili simulacija) i najbolje vrijeme za šetnju iz satne prognoze.
- **Urbanisti** – toplotno opterećenje zona po datumima snimaka, pokazatelji i primijenjena pravila za svaku zonu, preporuke, udio zona i promjena kroz vrijeme (Pregled); lista prioritetnih zona za ozelenjavanje (Prioriteti); poređenje naselja (Naselja); scenario „šta ako ozelenimo” koji ponovo primjenjuje pravila uz povećano zelenilo i procjenu hlađenja iz odnosa NDVI–temperatura na snimku (Scenario).

Mapa ima podloge Mapa (CARTO/OpenStreetMap) i Satelit (Esri), nazive naselja (`web/podaci/naselja.json`, koordinate sa Wikipedije) i dugme za trenutnu lokaciju. Lokacija radi samo preko https ili na localhost-u i uz dozvolu korisnika.

Ruta se računa algoritmom Dijkstra kroz zone od 210 × 210 m koje imaju zgrade ili zelene površine; težine su u `baza_znanja.json` (`ruta`). Ruta pokazuje hladniji pravac kretanja, a ne tačan put ulicama.

## Kako sistem stvara kontinuiranu vrijednost

| Sloj | Izvor | Osvježavanje |
|---|---|---|
| Vremenski uslovi i prognoza za 7 dana | Open-Meteo API | pri svakom otvaranju aplikacije |
| Dnevni toplotni rizik po zonama | pravila R1–R9 (prognoza × opterećenje zone) | svaki dan |
| Temperatura površine i NDVI po zonama | Landsat 8/9 (STAC katalog) | automatski, svake sedmice (novi snimak na ~8 dana) |
| Zgrade i zelene površine | OpenStreetMap (Overpass API) | automatski, jednom mjesečno |

Svaki novi vedri snimak dodaje se u vremensku seriju, pa se može pratiti promjena kroz sezonu i godine.

## Struktura

```
obrada/                    Python - prikupljanje i obrada podataka
  preuzmi_landsat.py       automatsko preuzimanje snimaka (STAC), uklanjanje oblaka
  preuzmi_osm.py           preuzimanje zgrada i zelenih površina (Overpass API)
  mreza.py                 fiksna mreža zona 210 x 210 m
  landsat.py               temperatura površine (LST), NDVI, maska oblaka (QA_PIXEL)
  osm.py                   broj zgrada i udio zelenila po zoni
  baza_znanja.json         BAZA ZNANJA - sva pravila (klasifikacija + dnevni rizik)
  zakljucivanje.py         mehanizam zaključivanja (ulančavanje unaprijed)
  glavni.py                pokreće obradu i priprema podatke za aplikaciju
podaci/                    ulazni podaci i obrađena vremenska serija (landsat/*.npz)
web/                       aplikacija (HTML, CSS, JavaScript, Leaflet, Chart.js)
  zakljucivanje.js         isti mehanizam zaključivanja u pretraživaču
  ruta.js                  najhladnija i najkraća ruta (Dijkstra kroz zone)
  podaci/                  rezultati obrade
.github/workflows/         automatsko sedmično ažuriranje i objava (GitHub Actions)
```

## Najbrže (Windows)

- `pokreni_sajt.bat` – dupli klik otvara sajt u pretraživaču (http://localhost:8000)
- `azuriraj_podatke.bat` – dupli klik preuzima nove satelitske snimke i ponovo klasifikuje zone
- `preuzmi_ulice.bat` – preuzima pješačku uličnu mrežu iz OSM-a (`podaci/ulice.json`) za rutu ulicama

## Pokretanje na svom računaru (ručno)

```
pip install -r requirements.txt
cd obrada
python preuzmi_landsat.py      # prvi put traje duže: preuzima sva ljeta od 2021.
python glavni.py
cd ../web
python -m http.server 8000
```

Zatim u pretraživaču otvoriti http://localhost:8000.
(Aplikacija se ne može otvoriti duplim klikom na index.html, jer pretraživač tada ne dozvoljava učitavanje podataka.)

## Napomene

- Temperatura na mapi je temperatura **površine** (asfalt, krovovi, zemlja) izmjerena oko 10:30 h, zato je viša od temperature vazduha.
- Analiza obuhvata period maj–septembar, kada je toplotno opterećenje relevantno.
- Pragovi u pravilima mogu se mijenjati u `baza_znanja.json` bez izmjene koda.

## Provjera rezultata

`obrada/provjera.py` za svaki datum satelitskog snimka uzima temperaturu vazduha u Podgorici u vrijeme preleta
satelita (istorijska arhiva Open-Meteo, ERA5) i računa korelaciju sa prosječnom temperaturom površine grada.
Rezultat (`web/podaci/provjera.json`) aplikacija prikazuje urbanistima kao dijagram rasipanja.

## Dopuna podataka (ulice, nazivi, provjera)

`dopuni_podatke.bat` preuzima ulice iz OpenStreetMap-a (`obrada/preuzmi_ulice.py`), pravi nazive za mapu
(`obrada/nazivi.py`: ulice, važni objekti i parkovi) i pokreće provjeru (`obrada/provjera.py`).

## Automatski testovi

`pokreni_testove.bat` (ili `python -m unittest discover testovi -v` i `node testovi/test_web.js`):
- ekspertni sistem: klasifikacija, granice pragova, ulančavanje unaprijed, dnevni rizik, preporuke;
- pragovi: metoda srednja vrijednost ± 0,5 standardne devijacije;
- podaci: usklađenost vremenske serije, realne temperature, sačuvane klase = zaključak pravila;
- ista pravila daju iste zaključke u Pythonu i u pretraživaču;
- pješačka ruta: Dijkstra zaobilazi vruće zone i ne prolazi kroz neprohodne.

Testovi se pokreću i u GitHub Actions prije svakog objavljivanja; ako padnu, sajt se ne objavljuje.

## Voda i osvježenje na ruti

`preuzmi_prodavnice.bat` (`obrada/preuzmi_osvjezenje.py`) preuzima iz OpenStreetMap-a prodavnice, kioske, pekare,
benzinske pumpe i javne česme (`web/podaci/osvjezenje.json`). Aplikacija ispod rute prikazuje stanice do 60 m od rute,
a opcija „Svrati po vodu otprilike na pola puta“ računa najhladniju rutu preko stanice koja je između 30 i 70 % puta
(dva Dijkstra stabla: od polazišta i od odredišta). Kada se stanica preporučuje, odlučuju pravila O1–O4 iz baze znanja
(dužina rute i prognozirani maksimum).

## Kontinuitet tokom cijele godine

- `obrada/klima.py` svake sedmice dopisuje dnevni maksimum i minimum temperature vazduha (Open-Meteo arhiva, od 2021)
  i računa vrele dane (≥ 30 °C), vrlo vrele (≥ 35 °C) i tropske noći (≥ 20 °C) po godinama (`web/podaci/klima.json`).
- `obrada/status.py` na kraju svakog automatskog pokretanja upisuje kada je sistem radio i šta je dodato
  (`web/podaci/status.json`); aplikacija to prikazuje ispod panela („Automatsko ažuriranje“).

## Klizač godina: toplota i gradnja od 2013.

`preuzmi_ljeta.bat` (`obrada/ljeta.py`) za svako ljeto (jun–avgust) od 2013. preuzima vedre Landsat 8/9 snimke i po zoni
računa temperaturu površine, NDVI i udio izgrađene površine (indeks izgrađenosti NDBI − NDVI > 0, kanali B4, B5, B6).
Rezultat `web/podaci/ljeta.json` koristi klizač godina kod urbanista (prikazi Toplota, Promjena toplote, Izgradnja), a
analiza poredi prva i zadnja dva ljeta: koliko su se zone sa novom gradnjom zagrijale u odnosu na zone bez promjene.
