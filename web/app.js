// UrbanCool Podgorica - web aplikacija
// Dvije odvojene sekcije (adresa #gradjani ili #urbanisti):
//   GRADJANI  - izbor polazista i odredista (naselje, moja lokacija, tacka na mapi), najhladnija ruta,
//               dnevni toplotni rizik (prognoza ili simulacija), najblizi park
//   URBANISTI - toplotno opterecenje zona po datumima snimaka, pravila, preporuke, grafikoni

const BOJE_OPTERECENJA = { nisko: "#2a9db5", srednje: "#f2c53d", visoko: "#d7372f" };
const BOJE_RIZIKA = { nizak: "#2a9db5", umjeren: "#f2c53d", visok: "#ef8a2b", "vrlo visok": "#b3211b" };
const KLASE = ["nisko", "srednje", "visoko"];
const OPEN_METEO =
  "https://api.open-meteo.com/v1/forecast?latitude=42.44&longitude=19.26" +
  "&current=temperature_2m,relative_humidity_2m&daily=temperature_2m_max,temperature_2m_min&hourly=temperature_2m" +
  "&timezone=Europe%2FPodgorica&forecast_days=7";

const stanje = {
  sekcija: null,         // "gradjani", "urbanisti" ili null (pocetni izbor)
  datumIndeks: 0,        // snimak koji gleda urbanista
  promjena: false,       // urbanisti: prikaz promjene relativne toplote u odnosu na prva ljeta
  izgradnja: false,      // urbanisti: prikaz udjela izgradjene povrsine u izabranom ljetu
  danIndeks: 0,          // izabrani dan prognoze
  prognoza: null,        // [{datum, tmax, tmin}] ili null ako API nije dostupan
  simulacija: false,
  simTemp: 38,
  lokacija: null,        // {lat, lng, tacnost} trenutna lokacija korisnika
  ruta: { od: null, do: null, voda: false }, // od/do: {latlng: [lat, lng], naziv}; voda: ruta preko stanice za vodu
  cekaKlik: null,        // "od" ili "do" dok korisnik bira tacku na mapi
  satno: null,           // {vrijeme: [...], temp: [...]} satna prognoza
  podkartica: "pregled", // urbanisti: pregled, prioriteti, naselja, scenario
  scenario: null,        // {centar, radijus, dNdvi, hladjenje, zone: Map(id -> rezultat)}
  prikazZona: "glatko",  // "glatko" ili "kvadrati"
  podlogaRucno: false,   // korisnik je sam izabrao podlogu
};
let baza, serija, zone, zelenilo, naselja, nazivi, provjera, osvjezenje, klima, statusSistema, ljetaPodaci, mrezaUlica, stanice = [], linijeRute = null, slojNaziva, mapa, mrezaZona;
let slojZona, slojZelenila, slojNaselja, slojRute, slojLokacije, slojScenarija, legendaKontrola, grafUdio, grafSerija;
let centriZelenila = [];
let podloge, aktivnaPodloga, slojGlatki;

// ---------------------------------------------------------------- ucitavanje
async function ucitajJSON(putanja) {
  const odgovor = await fetch(putanja);
  if (!odgovor.ok) throw new Error(`Ne mogu da učitam ${putanja}`);
  return odgovor.json();
}

const podaciSpremni = (async () => {
  [baza, serija, zone, zelenilo, naselja, nazivi, provjera, osvjezenje, klima, statusSistema, ljetaPodaci] = await Promise.all([
    ucitajJSON("podaci/baza_znanja.json"),
    ucitajJSON("podaci/serija.json"),
    ucitajJSON("podaci/zone.geojson"),
    ucitajJSON("podaci/zelenilo.geojson"),
    ucitajJSON("podaci/naselja.json"),
    ucitajJSON("podaci/nazivi.json").catch(() => null), // ulice i objekti nisu obavezni
    ucitajJSON("podaci/provjera.json").catch(() => null), // provjera se pravi skriptom obrada/provjera.py
    ucitajJSON("podaci/osvjezenje.json").catch(() => null), // prodavnice, pumpe i cesme (obrada/preuzmi_osvjezenje.py)
    ucitajJSON("podaci/klima.json").catch(() => null),      // dnevna temperatura vazduha, dopisuje se svake sedmice (obrada/klima.py)
    ucitajJSON("podaci/status.json").catch(() => null),     // kada je sistem zadnji put radio (obrada/status.py)
    ucitajJSON("podaci/ljeta.json").catch(() => null),      // ljeta od 2013: toplota i izgradjenost po godinama (obrada/ljeta.py)
  ]);
  naselja = naselja.naselja;
  izbaciSumnjiveSnimke();
  napraviTipicnoLjeto();
  napraviLjetaPoGodinama();
  stanje.datumIndeks = serija.tipicno ? serija.tipicno.indeks : serija.datumi.length - 1;
  mrezaZona = napraviMrezuZona(zone);
  mrezaUlica = napraviMrezuUlica(nazivi, mrezaZona); // null ako nema ulica - ruta tada ide kroz zone
  if (mrezaUlica) stanice = pridruziStanice(mrezaUlica, mjestaZaOsvjezenje());
  pripremiZelenilo();
})();

// ---------------------------------------------------------------- pomocne
function esc(tekst) {
  return String(tekst).replace(/[&<>"']/g, (z) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[z]));
}
const zarez = (broj, dec) => broj.toFixed(dec).replace(".", ",");

function formatDatum(iso) {
  const [g, m, d] = iso.split("-").map(Number);
  return `${d}. ${m}. ${g}.`;
}

function formatUdaljenost(km) {
  return km < 1 ? Math.round(km * 1000) + " m" : zarez(km, 1) + " km";
}

// kontrola kvaliteta (obrada/provjera.py): snimci pokvareni oblacima ili izmaglicom se ne prikazuju
function izbaciSumnjiveSnimke() {
  const izbaci = new Set((provjera && provjera.iskljuceni) || []);
  serija.iskljuceni = serija.datumi.filter((d) => izbaci.has(d));
  if (!serija.iskljuceni.length) return;
  const ostaju = serija.datumi.map((d, i) => (izbaci.has(d) ? -1 : i)).filter((i) => i >= 0);
  for (const k of ["datumi", "temp", "ndvi", "klasa"]) serija[k] = ostaju.map((i) => serija[k][i]);
}

// "Tipičan ljetni dan": medijan svih snimaka od juna do avgusta, po zoni.
// Dodaje se na kraj nizova temp/ndvi/klasa (indeks = broj snimaka) i klasifikuje istim pravilima.
function napraviTipicnoLjeto() {
  const ljetni = serija.datumi.map((d, i) => [Number(d.slice(5, 7)), i]).filter(([m]) => m >= 6 && m <= 8).map(([, i]) => i);
  if (ljetni.length < 3) return;
  const medijan = (niz) => {
    const v = niz.filter((x) => x !== null).sort((a, b) => a - b);
    if (!v.length) return null;
    const s = v.length >> 1;
    return v.length % 2 ? v[s] : (v[s - 1] + v[s]) / 2;
  };
  const n = serija.temp[0].length, temp = [], ndvi = [], klasa = [];
  for (let z = 0; z < n; z++) {
    const t = medijan(ljetni.map((i) => serija.temp[i][z]));
    const v = medijan(ljetni.map((i) => serija.ndvi[i][z]));
    temp.push(t === null ? null : Math.round(t * 10) / 10);
    ndvi.push(v === null ? null : Math.round(v * 1000) / 1000);
    if (t === null || v === null) { klasa.push(null); continue; }
    const o = zakljuci(baza, "klasifikacija", { temperatura: t, ndvi: v, zgrade: zone.features[z].properties.zgrade }).cinjenice.opterecenje;
    klasa.push(KLASE.indexOf(o));
  }
  const indeks = serija.datumi.length;
  serija.temp[indeks] = temp; serija.ndvi[indeks] = ndvi; serija.klasa[indeks] = klasa;
  const godine = [...new Set(ljetni.map((i) => serija.datumi[i].slice(0, 4)))];
  serija.tipicno = { indeks, broj: ljetni.length, od: godine[0], do: godine.at(-1) };
}

// po jedan "tipican ljetni dan" za svako ljeto (medijan snimaka jun-avgust te godine), klasifikovan istim pravilima.
// Za poredjenje godina koristi se RELATIVNA toplota zone: njena temperatura minus prosjek izgradjenih zona
// tog ljeta - tako se uklanja uticaj vremena (vrelije ili blaze ljeto) i ostaje ono sto se promijenilo u gradu.
function napraviLjetaPoGodinama() {
  const n = serija.temp[0].length, izgradjena = zone.features.map((f) => f.properties.zgrade > 0);
  serija.ljeta = [];
  // 1) ljeta.json: medijan po ljetu od 2013. sa udjelom izgradjene povrsine (obrada/ljeta.py)
  // 2) inace: medijan ljetnih snimaka iz serije (od 2021, bez izgradjenosti)
  let izvori = [];
  if (ljetaPodaci && ljetaPodaci.godine && ljetaPodaci.godine.length >= 2) {
    izvori = ljetaPodaci.godine.map((god, j) => ({ god, broj: ljetaPodaci.broj[j], temp: ljetaPodaci.temp[j], ndvi: ljetaPodaci.ndvi[j], izgr: ljetaPodaci.izgr[j] }));
  } else {
    const poGodini = {};
    serija.datumi.forEach((d, i) => { const m = Number(d.slice(5, 7)); if (m >= 6 && m <= 8) (poGodini[d.slice(0, 4)] ||= []).push(i); });
    const medijan = (niz) => {
      const v = niz.filter((x) => x !== null).sort((a, b) => a - b);
      if (!v.length) return null;
      const h = v.length >> 1;
      return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
    };
    for (const god of Object.keys(poGodini).sort()) {
      const snimci = poGodini[god];
      if (snimci.length < 3) continue;
      const temp = [], ndvi = [];
      for (let z = 0; z < n; z++) {
        const t = medijan(snimci.map((i) => serija.temp[i][z])), v = medijan(snimci.map((i) => serija.ndvi[i][z]));
        temp.push(t === null ? null : Math.round(t * 10) / 10);
        ndvi.push(v === null ? null : Math.round(v * 100) / 100);
      }
      izvori.push({ god, broj: snimci.length, temp, ndvi, izgr: null });
    }
  }
  for (const { god, broj: brojSnimaka, temp, ndvi, izgr } of izvori) {
    const klasa = temp.map((t, z) => (t === null || ndvi[z] === null ? null
      : KLASE.indexOf(zakljuci(baza, "klasifikacija", { temperatura: t, ndvi: ndvi[z], zgrade: zone.features[z].properties.zgrade }).cinjenice.opterecenje)));
    let suma = 0, suma2 = 0, broj = 0;
    temp.forEach((t, z) => { if (t !== null && izgradjena[z]) { suma += t; suma2 += t * t; broj++; } });
    const prosjek = suma / broj, sd = Math.sqrt(suma2 / broj - prosjek * prosjek);
    const indeks = serija.temp.length;
    serija.temp[indeks] = temp; serija.ndvi[indeks] = ndvi; serija.klasa[indeks] = klasa;
    serija.ljeta.push({
      god, indeks, broj: brojSnimaka, prosjek, sd, izgr,
      relativno: temp.map((t) => (t === null ? null : t - prosjek)),      // °C iznad prosjeka grada tog ljeta
      z: temp.map((t) => (t === null ? null : (t - prosjek) / sd)),       // standardizovano (bez uticaja vremena)
    });
  }
  // osnova za poredjenje: prosjek prva dva ljeta (jedno ljeto sa malo snimaka bilo bi nepouzdano)
  const lj = serija.ljeta;
  if (lj.length >= 2) {
    const osnova = lj.slice(0, Math.min(2, lj.length - 1));
    serija.ljetaOsnova = {
      opis: osnova.length > 1 ? `${osnova[0].god}–${osnova.at(-1).god}` : osnova[0].god,
      broj: osnova.length,
      z: lj[0].z.map((_, i) => (osnova.some((o) => o.z[i] === null) ? null : osnova.reduce((a, o) => a + o.z[i], 0) / osnova.length)),
      sd: lj.reduce((a, l) => a + l.sd, 0) / lj.length,
    };
  }
}

// promjena relativne toplote zone (°C) izmedju osnove (prva ljeta) i izabranog ljeta
function promjenaZaLjeto(lj, id) {
  const o = serija.ljetaOsnova, a = o && o.z[id], b = lj.z[id];
  return a === null || a === undefined || b === null ? null : (b - a) * o.sd;
}

const ljetoZaIndeks = (di) => (serija.ljeta || []).find((l) => l.indeks === di);

function opisSnimka(di) {
  const lj = ljetoZaIndeks(di);
  if (lj) return `ljeto ${lj.god}, medijan ${lj.broj} snimaka jun–avgust`;
  const t = serija.tipicno;
  return t && di === t.indeks ? `tipičan ljetni dan, medijan ${t.broj} snimaka jun–avgust ${t.od}–${t.do}` : `snimak od ${formatDatum(serija.datumi[di])}`;
}

// gradjani gledaju tipičan ljetni dan (ako postoji), urbanista bira datum
function aktivniDatum() {
  if (stanje.sekcija === "gradjani") return serija.tipicno ? serija.tipicno.indeks : serija.datumi.length - 1;
  return stanje.datumIndeks;
}

function opterecenjeZone(id) {
  const k = serija.klasa[aktivniDatum()][id];
  return k === null ? null : KLASE[k];
}

function aktuelniMaksimum() {
  if (stanje.simulacija) return stanje.simTemp;
  return stanje.prognoza ? stanje.prognoza[stanje.danIndeks].tmax : null;
}

// mapa rizika ima smisla samo kad je toplo: kad je prognozirani maksimum ispod praga pravila R4
// (rizik je tada "nizak" u cijelom gradu, npr. zimi), gradjanima se prikazuje tipican ljetni dan
const pragRizika = () => (baza.dnevni_rizik.find((p) => p.id === "R4")?.ako[0][2]) ?? 30;
function prikaziRizikDanas() {
  const t = aktuelniMaksimum();
  return stanje.sekcija === "gradjani" && t !== null && t >= pragRizika();
}

function opisDana() {
  if (stanje.simulacija) return `simulirani dan (${stanje.simTemp} °C)`;
  const d = stanje.prognoza[stanje.danIndeks];
  return `${formatDatum(d.datum)}, maksimum ${Math.round(d.tmax)} °C`;
}

function rizikZone(id) {
  const opterecenje = opterecenjeZone(id);
  const tmax = aktuelniMaksimum();
  if (opterecenje === null || tmax === null) return null;
  return zakljuci(baza, "dnevni_rizik", { opterecenje, tmax });
}

// imenovani parkovi i sume za savjet "najblize hladno mjesto"
function pripremiZelenilo() {
  centriZelenila = zelenilo.features
    .filter((f) => f.properties.naziv && ["park", "garden", "wood", "forest"].includes(f.properties.vrsta))
    .map((f) => {
      const c = f.geometry.coordinates[0], n = c.length - 1;
      let x = 0, y = 0;
      for (let i = 0; i < n; i++) { x += c[i][0]; y += c[i][1]; }
      return { naziv: f.properties.naziv, centar: [y / n, x / n] };
    });
}

function najblizeZelenilo(tacka) {
  let najbolje = null;
  for (const z of centriZelenila) {
    const d = udaljenostM(tacka, z.centar) / 1000;
    if (!najbolje || d < najbolje.d) najbolje = { ...z, d };
  }
  return najbolje;
}

// zona ciji je centar najblizi tacki (zona je 210 m, pa je unutar ~150 m od centra)
function zonaNaTacki(latlng) {
  let najbolja = null, min = 160;
  for (const id in mrezaZona.centri) {
    const d = udaljenostM([latlng.lat, latlng.lng], mrezaZona.centri[id]);
    if (d < min) { min = d; najbolja = zone.features[id]; }
  }
  return najbolja;
}

function poruka(tekst) {
  const el = document.getElementById("mapa-poruka");
  el.textContent = tekst;
  el.hidden = false;
  clearTimeout(poruka.tajmer);
  poruka.tajmer = setTimeout(() => (el.hidden = true), 7000);
}

// ---------------------------------------------------------------- podloge mape
const MAKS_ZUM = 18; // vlastite podloge su oko 9 m po pikselu, ali ulice i nazivi se crtaju ostro
const CENTAR_GRADA = [42.4411, 19.2627]; // Centar (Trg nezavisnosti)
let GRANICE;                              // podrucje analize; mapa nikad ne izlazi van njega

// najmanji zum je onaj pri kojem podrucje analize jos uvijek pokriva cijeli prikaz mape,
// pa se oko mape nikad ne vidi prazan prostor (racuna se ponovo kad se promijeni velicina prozora)
function prilagodiGraniceZuma() {
  const minZum = mapa.getBoundsZoom(GRANICE, true);
  mapa.setMinZoom(minZum);
  if (mapa.getZoom() < minZum) mapa.setZoom(minZum, { animate: false });
  mapa.panInsideBounds(GRANICE, { animate: false });
}

// pocetni prikaz: centar grada, malo blize od najmanjeg zuma
function pocetniPrikaz() {
  mapa.setView(CENTAR_GRADA, Math.min(MAKS_ZUM, Math.max(14, mapa.getMinZoom() + 1)), { animate: false });
  mapa.panInsideBounds(GRANICE, { animate: false });
}
function napraviPodloge() {
  // PODLOGE-START
  // vlastite podloge napravljene iz stvarnih podataka (zgrade i zelenilo iz OpenStreetMap-a, vode iz Landsat 9);
  // ne zavise od tudjih servera ni API kljuceva. Ulice i nazive crta sloj naziva (nazivi.js).
  const granice = [[42.35683991644583, 19.145583528689333], [42.51319627012093, 19.364011056613343]]; // podaci/podloga.json
  const slika = (fajl, opis) => L.imageOverlay("podaci/" + fajl, granice, { pane: "podloga", attribution: opis });
  return {
    "Svijetla": slika("mapa_svijetla.png", "OpenStreetMap · Landsat 9 (USGS/NASA)"),
    "Gradska": slika("mapa.png", "OpenStreetMap · Landsat 9 (USGS/NASA)"),
    "Tamna": slika("mapa_tamna.png", "OpenStreetMap · Landsat 9 (USGS/NASA)"),
    "Satelit": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 19, attribution: "Esri, Maxar, Earthstar Geographics",
    }),
    "OpenStreetMap": L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }),
  };
  // PODLOGE-END
}

// ---------------------------------------------------------------- toplotni sloj: glatka povrsina ili kvadrati
// Glatko: svaka zona se upise u mali raster (oko 30 m po pikselu) kao nivo (0, 1, 2...) i prozirnost,
// raster se zamuti, pa se nivo pretvori u boju. Podaci su isti kao kod kvadrata, mijenja se samo prikaz.
const PALETE = {
  opterecenje: ["#2a9db5", "#f2c53d", "#d7372f"],
  rizik: ["#2a9db5", "#f2c53d", "#ef8a2b", "#b3211b"],
};
const NIVOI_RIZIKA = ["nizak", "umjeren", "visok", "vrlo visok"];
PALETE.promjena = ["#2166ac", "#92c5de", "#f2efe6", "#f4a582", "#b2182b"];
// gradnja i krcenje se na satelitu vide kao GUBITAK ZELENILA: promjena NDVI-ja zone u odnosu na prva dva ljeta
PALETE.izgradnja = ["#7f3b08", "#e08214", "#f2efe6", "#80cdc1", "#018571"];
const BOJE_IZGRADNJE = { "manje > 0,10": "#7f3b08", "manje 0,05–0,10": "#e08214", "± 0,05": "#f2efe6", "više 0,05–0,10": "#80cdc1", "više > 0,10": "#018571" };
const nivoIzgradnje = (d) => (d <= -0.1 ? 0 : d <= -0.05 ? 1 : d < 0.05 ? 2 : d < 0.1 ? 3 : 4);
const ALFA_IZGRADNJE = [0.72, 0.5, 0.05, 0.45, 0.6];
function promjenaZelenila(lj, id) {
  const o = serija.ljeta.slice(0, serija.ljetaOsnova.broj).map((l) => serija.ndvi[l.indeks][id]);
  const v = serija.ndvi[lj.indeks][id];
  return v === null || o.some((x) => x === null) ? null : v - o.reduce((a, x) => a + x, 0) / o.length;
}
function izgradnjaZone(id) {
  const lj = stanje.sekcija === "urbanisti" && stanje.izgradnja && ljetoZaIndeks(stanje.datumIndeks);
  if (!lj) return undefined;
  return promjenaZelenila(lj, id);
}
const BOJE_PROMJENE = { "hladnije > 2 °C": "#2166ac", "hladnije 1–2": "#92c5de", "± 1 °C": "#f2efe6", "toplije 1–2": "#f4a582", "toplije > 2 °C": "#b2182b" };

// razlika relativne toplote zone: izabrano ljeto minus prvo ljeto (null ako nije rezim promjene)
function promjenaZone(id) {
  const lj = stanje.sekcija === "urbanisti" && stanje.promjena && ljetoZaIndeks(stanje.datumIndeks);
  if (!lj) return undefined;
  return promjenaZaLjeto(lj, id);
}
const nivoPromjene = (d) => (d <= -2 ? 0 : d <= -1 ? 1 : d < 1 ? 2 : d < 2 ? 3 : 4);
let toplotniRaster = null; // {platno, sirina, visina, uglovi: {id: [[x,y]...]}, granice}

// nivo i prozirnost zone za trenutni prikaz (isto pravilo kao boje kvadrata u stilZone)
function nivoZone(id) {
  const gradjani = stanje.sekcija === "gradjani";
  if (gradjani && prikaziRizikDanas()) {
    const r = rizikZone(id);
    if (!r) return null;
    const n = NIVOI_RIZIKA.indexOf(r.cinjenice.rizik);
    return { paleta: "rizik", nivo: n, alfa: [0.12, 0.38, 0.52, 0.62][n] };   // gradjanima se isticu samo toplija mjesta
  }
  const iz = izgradnjaZone(id);
  if (iz !== undefined) {
    if (iz === null) return null;
    const n = nivoIzgradnje(iz);
    return { paleta: "izgradnja", nivo: n, alfa: ALFA_IZGRADNJE[n] };
  }
  const d = promjenaZone(id);
  if (d !== undefined) {
    if (d === null) return null;
    const n = nivoPromjene(d);
    return { paleta: "promjena", nivo: n, alfa: [0.7, 0.5, 0.08, 0.5, 0.72][n] };
  }
  const sc = stanje.sekcija === "urbanisti" && stanje.scenario && stanje.scenario.zone.get(id);
  const o = sc ? sc.opterecenje : opterecenjeZone(id);
  if (o === null) return null;
  const n = KLASE.indexOf(o);
  // gradjanima van toplog dana (npr. zimi ili noću) tipican ljetni dan se prikazuje blijedo - nije trenutno stanje
  return { paleta: "opterecenje", nivo: n, alfa: gradjani ? [0.08, 0.2, 0.34][n] : [0.5, 0.5, 0.62][n] };
}

function pripremiToplotniRaster() {
  const granice = slojZona.getBounds();
  const crs = mapa.options.crs;
  const sz = crs.project(granice.getSouthWest()), sj = crs.project(granice.getNorthEast());
  const sirina = Math.round((sj.x - sz.x) / 30), visina = Math.round((sj.y - sz.y) / 30);
  const uglovi = {};
  for (const f of zone.features) {
    uglovi[f.id] = f.geometry.coordinates[0].slice(0, 4).map(([lng, lat]) => {
      const p = crs.project(L.latLng(lat, lng));
      return [(p.x - sz.x) / (sj.x - sz.x) * sirina, (sj.y - p.y) / (sj.y - sz.y) * visina];
    });
  }
  const platno = document.createElement("canvas");
  platno.width = sirina; platno.height = visina;
  toplotniRaster = { platno, sirina, visina, uglovi, granice };
}

// trostruko zamucenje kutijom (priblizno Gaussovo), odvojeno po redovima i kolonama
function zamuti(niz, w, h, r) {
  const pom = new Float32Array(niz.length);
  for (let prolaz = 0; prolaz < 3; prolaz++) {
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let x = -r; x <= r; x++) s += niz[y * w + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        pom[y * w + x] = s / (2 * r + 1);
        s += niz[y * w + Math.min(w - 1, x + r + 1)] - niz[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += pom[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        niz[y * w + x] = s / (2 * r + 1);
        s += pom[Math.min(h - 1, y + r + 1) * w + x] - pom[Math.max(0, y - r) * w + x];
      }
    }
  }
}

function hexURgb(h) { return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); }

function nacrtajGlatkiSloj() {
  if (!toplotniRaster) pripremiToplotniRaster();
  const { platno, sirina: w, visina: h, uglovi } = toplotniRaster;
  const ctx = platno.getContext("2d");
  // 1. upis zona: R = nivo * 60, G = prozirnost * 255, kanal A = pokrivenost piksela
  ctx.clearRect(0, 0, w, h);
  let paleta = "opterecenje";
  for (const f of zone.features) {
    const n = nivoZone(f.id);
    if (!n) continue;
    paleta = n.paleta;
    ctx.fillStyle = `rgb(${n.nivo * 60},${Math.round(n.alfa * 255)},0)`;
    const u = uglovi[f.id];
    ctx.beginPath(); ctx.moveTo(u[0][0], u[0][1]);
    for (let i = 1; i < 4; i++) ctx.lineTo(u[i][0], u[i][1]);
    ctx.closePath(); ctx.fill();
  }
  const slika = ctx.getImageData(0, 0, w, h), px = slika.data, N = w * h;
  const nivo = new Float32Array(N), alfa = new Float32Array(N), maska = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const m = px[i * 4 + 3] / 255;
    maska[i] = m; nivo[i] = (px[i * 4] / 60) * m; alfa[i] = (px[i * 4 + 1] / 255) * m;
  }
  zamuti(nivo, w, h, 4); zamuti(alfa, w, h, 4); zamuti(maska, w, h, 4);
  // 2. nivo -> boja (prelaz izmedju susjednih boja palete)
  const boje = PALETE[paleta].map(hexURgb), max = boje.length - 1;
  for (let i = 0; i < N; i++) {
    const m = maska[i];
    if (m < 0.02) { px[i * 4 + 3] = 0; continue; }
    const v = Math.min(max, Math.max(0, nivo[i] / m)), a = Math.floor(Math.min(v, max - 1e-6)), t = v - a;
    const c0 = boje[a], c1 = boje[Math.min(max, a + 1)];
    px[i * 4] = c0[0] + (c1[0] - c0[0]) * t;
    px[i * 4 + 1] = c0[1] + (c1[1] - c0[1]) * t;
    px[i * 4 + 2] = c0[2] + (c1[2] - c0[2]) * t;
    px[i * 4 + 3] = Math.min(255, alfa[i] * 255 * 1.1);
  }
  ctx.putImageData(slika, 0, 0);
  const url = platno.toDataURL("image/png");
  if (!slojGlatki) slojGlatki = L.imageOverlay(url, toplotniRaster.granice, { interactive: false, pane: "toplota", className: "glatki-sloj" });
  else slojGlatki.setUrl(url);
}

// jedno mjesto koje osvjezava toplotni sloj u izabranom prikazu
function osvjeziToplotniSloj() {
  const ukljucen = document.getElementById("sloj-toplota")?.checked ?? true;
  if (stanje.prikazZona === "glatko") {
    mapa.removeLayer(slojZona);
    nacrtajGlatkiSloj();
    if (ukljucen) slojGlatki.addTo(mapa); else mapa.removeLayer(slojGlatki);
  } else {
    if (slojGlatki) mapa.removeLayer(slojGlatki);
    slojZona.setStyle(stilZone);
    if (ukljucen) slojZona.addTo(mapa); else mapa.removeLayer(slojZona);
  }
}

// podloga: korisnik moze izabrati, inace svaki dio aplikacije ima svoju podrazumijevanu
const PODRAZUMIJEVANA_PODLOGA = { gradjani: "Gradska", urbanisti: "Svijetla" };
function postaviPodlogu(ime, rucno) {
  if (!podloge[ime]) return;
  if (aktivnaPodloga) mapa.removeLayer(aktivnaPodloga);
  aktivnaPodloga = podloge[ime].addTo(mapa);
  if (rucno) stanje.podlogaRucno = true;
  document.querySelectorAll("button[data-podloga]").forEach((b) => b.classList.toggle("aktivno", b.dataset.podloga === ime));
  mapa.getContainer().classList.toggle("tamna-podloga", ime === "Tamna" || ime === "Satelit");
  if (slojNaziva) slojNaziva.osvjezi();
}

// ---------------------------------------------------------------- mapa
function napraviMapu() {
  mapa = L.map("mapa", {
    preferCanvas: true, zoomControl: false, maxZoom: MAKS_ZUM,
    zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 90,
    maxBoundsViscosity: 1.0,          // mapa se ne moze odvuci van granica
    bounceAtZoomLimits: false,
  }).setView(CENTAR_GRADA, 14);
  mapa.createPane("podloga").style.zIndex = 250;   // podloga uvijek ispod toplotnih zona
  mapa.createPane("toplota").style.zIndex = 350;   // toplotni sloj iznad podloge, ispod rute i oznaka
  L.control.zoom({ position: "topright" }).addTo(mapa);
  podloge = napraviPodloge();
  postaviPodlogu(PODRAZUMIJEVANA_PODLOGA[stanje.sekcija] || "Gradska", false);

  // dugme "moja lokacija"
  const LokacijaKontrola = L.Control.extend({
    onAdd() {
      const b = L.DomUtil.create("button", "dugme-mapa dugme-lokacija");
      b.type = "button";
      b.title = "Moja lokacija (ostaje samo u vašem pregledniku)";
      b.setAttribute("aria-label", "Prikaži moju lokaciju");
      b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4" stroke="currentColor" stroke-width="2"/></svg>';
      L.DomEvent.disableClickPropagation(b);
      L.DomEvent.on(b, "click", () => lociraj(true));
      return b;
    },
  });

  // dugme "slojevi": podloga (Mapa / Satelit) i slojevi koji se ukljucuju
  const SlojeviKontrola = L.Control.extend({
    onAdd() {
      const div = L.DomUtil.create("div", "slojevi");
      div.innerHTML = `<button type="button" class="dugme-mapa" aria-expanded="false" aria-label="Slojevi mape" title="Slojevi mape">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5 9-5Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="m3 13 9 5 9-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg></button>
        <div class="slojevi-meni" hidden>
          <b>Podloga</b>
          <div class="izbor-podloge">${Object.keys(podloge).map((ime) => `<button type="button" class="${aktivnaPodloga === podloge[ime] ? "aktivno" : ""}" data-podloga="${ime}">${ime}</button>`).join("")}</div>
          <b>Prikaz zona</b>
          <div class="izbor-podloge izbor-prikaza">
            <button type="button" class="aktivno" data-prikaz="glatko">Glatko</button>
            <button type="button" data-prikaz="kvadrati">Kvadrati</button>
          </div>
          <b>Slojevi</b>
          <label class="potvrda"><input type="checkbox" id="sloj-toplota" checked> Toplotne zone</label>
          <label class="potvrda"><input type="checkbox" id="sloj-zelenilo"> Parkovi i zelene površine</label>
          <label class="potvrda"><input type="checkbox" id="sloj-naselja" checked> Nazivi naselja</label>
          ${nazivi ? `<label class="potvrda"><input type="checkbox" id="sloj-nazivi" checked> ${nazivi.ulice && nazivi.ulice.length ? "Ulice, objekti i parkovi" : "Objekti i parkovi"}</label>` : ""}
        </div>`;
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      const dugme = div.querySelector(".dugme-mapa"), meni = div.querySelector(".slojevi-meni");
      dugme.addEventListener("click", () => { meni.hidden = !meni.hidden; dugme.setAttribute("aria-expanded", !meni.hidden); });
      div.querySelectorAll("button[data-podloga]").forEach((b) => b.addEventListener("click", () => postaviPodlogu(b.dataset.podloga, true)));
      div.querySelectorAll("button[data-prikaz]").forEach((b) => b.addEventListener("click", () => {
        stanje.prikazZona = b.dataset.prikaz;
        div.querySelectorAll("button[data-prikaz]").forEach((x) => x.classList.toggle("aktivno", x === b));
        osvjeziToplotniSloj();
      }));
      return div;
    },
  });
  new SlojeviKontrola({ position: "topright" }).addTo(mapa);
  new LokacijaKontrola({ position: "topright" }).addTo(mapa);

  legendaKontrola = L.control({ position: "topleft" });
  legendaKontrola.onAdd = () => {
    const d = L.DomUtil.create("div", "legenda-mapa");
    L.DomEvent.disableClickPropagation(d);   // klik na legendu (i dugme u njoj) ne smije otvoriti zonu ispod
    return d;
  };
  legendaKontrola.addTo(mapa);

  const porukaEl = L.DomUtil.create("div", "mapa-poruka", mapa.getContainer());
  porukaEl.id = "mapa-poruka";
  porukaEl.hidden = true;
  porukaEl.setAttribute("role", "status");

  // zone ne primaju klik same: jedan klik na mapi se obradjuje samo jednom (klikNaMapu)
  slojZona = L.geoJSON(zone, { style: stilZone, interactive: false, renderer: L.canvas({ pane: "toplota" }) });
  // granice: podrucje zona, malo suzeno jer satelitski snimak na samim uglovima nema podataka
  GRANICE = slojZona.getBounds().pad(-0.04);
  mapa.setMaxBounds(GRANICE);
  prilagodiGraniceZuma();
  pocetniPrikaz();
  mapa.on("resize", prilagodiGraniceZuma);
  mapa.on("click", (e) => klikNaMapu(e.latlng));

  slojZelenila = L.geoJSON(zelenilo, {
    style: { color: "#0b5d2e", weight: 1.5, fillColor: "#1f9d55", fillOpacity: 0.35 },
    onEachFeature: (f, sloj) => f.properties.naziv && sloj.bindTooltip(esc(f.properties.naziv)),
  });
  slojNaselja = L.layerGroup(naselja.map((n) =>
    L.marker([n.lat, n.lng], {
      interactive: false, keyboard: false,
      icon: L.divIcon({ className: "naselje", html: `<span>${esc(n.naziv)}</span>`, iconSize: null }),
    })
  )).addTo(mapa);
  if (nazivi) slojNaziva = new SlojNaziva(nazivi).addTo(mapa);
  slojRute = L.layerGroup().addTo(mapa);
  slojLokacije = L.layerGroup().addTo(mapa);
  slojScenarija = L.layerGroup();

  // nazivi naselja: skriveni pri malom zumu i kad bi ih ivica mape odsjekla
  const naseljaPoZumu = () => {
    mapa.getContainer().classList.toggle("bez-naselja", mapa.getZoom() < 13);
    const v = mapa.getSize();
    slojNaselja.eachLayer((m) => {
      const t = mapa.latLngToContainerPoint(m.getLatLng()), el = m.getElement();
      if (el) el.classList.toggle("na-ivici", t.x < 60 || t.x > v.x - 60 || t.y < 14 || t.y > v.y - 14);
    });
  };
  mapa.on("zoomend moveend resize", naseljaPoZumu);
  naseljaPoZumu();
}

function stilZone(f) {
  let boja = null;
  const iz = izgradnjaZone(f.id);
  if (iz !== undefined) {
    return iz === null ? { stroke: false, fillOpacity: 0 }
      : { stroke: false, fillColor: PALETE.izgradnja[nivoIzgradnje(iz)], fillOpacity: ALFA_IZGRADNJE[nivoIzgradnje(iz)] };
  }
  const d = promjenaZone(f.id);
  if (d !== undefined) {
    return d === null ? { stroke: false, fillOpacity: 0 }
      : { stroke: false, fillColor: PALETE.promjena[nivoPromjene(d)], fillOpacity: [0.7, 0.5, 0.08, 0.5, 0.72][nivoPromjene(d)] };
  }
  if (prikaziRizikDanas()) {
    const r = rizikZone(f.id);
    boja = r && BOJE_RIZIKA[r.cinjenice.rizik];
  } else {
    const sc = stanje.sekcija === "urbanisti" && stanje.scenario && stanje.scenario.zone.get(f.id);
    const o = sc ? sc.opterecenje : opterecenjeZone(f.id);
    boja = o && BOJE_OPTERECENJA[o];
  }
  const prozirnost = stanje.sekcija === "gradjani" ? (prikaziRizikDanas() ? 0.42 : 0.26) : 0.6;
  return boja
    ? { stroke: false, fillColor: boja, fillOpacity: prozirnost }
    : { stroke: false, fillOpacity: 0 };
}

function klikNaMapu(latlng) {
  if (stanje.sekcija === "gradjani" && stanje.cekaKlik) { postaviTackuSaMape(latlng); return; }
  if (stanje.sekcija === "urbanisti" && stanje.podkartica === "scenario") { postaviScenario([latlng.lat, latlng.lng]); return; }
  const zona = zonaNaTacki(latlng);
  if (!zona) return;
  prikaziPopupZone(zona, latlng);
}

function prikaziPopupZone(zona, latlng) {
  const html = stanje.sekcija === "urbanisti" ? popupUrbanista(zona) : popupGradjanina(zona, latlng);
  L.popup({ maxWidth: 340 }).setLatLng(latlng).setContent(`<div class="popup">${html}</div>`).openOn(mapa);
}

// popup za urbaniste: pokazatelji, primijenjena pravila, preporuka, istorija zone
function popupUrbanista(f) {
  const id = f.id, di = stanje.datumIndeks, p = f.properties;
  const temp = serija.temp[di][id], ndvi = serija.ndvi[di][id];
  let html = `<h3>Zona ${id}</h3>`;
  if (temp === null) return html + `<p>Za ${opisSnimka(di)} nema podataka (oblaci).</p>`;

  const { cinjenice, primijenjena } = zakljuci(baza, "klasifikacija", { temperatura: temp, ndvi, zgrade: p.zgrade });
  const o = cinjenice.opterecenje;
  html += `<table>
    <tr><td>Temperatura površine</td><td><b>${zarez(temp, 1)} °C</b></td></tr>
    <tr><td>Indeks vegetacije (NDVI)</td><td><b>${zarez(ndvi, 2)}</b></td></tr>
    <tr><td>Broj zgrada</td><td><b>${p.zgrade}</b></td></tr>
    <tr><td>Zelene površine (OSM)</td><td><b>${p.zelenilo} %</b></td></tr>
  </table>
  Toplotno opterećenje: <span class="oznaka" style="background:${BOJE_OPTERECENJA[o]}">${o}</span>
  <div class="blok"><span class="naslov">Primijenjena pravila (${opisSnimka(di)})</span>
    <ul>${primijenjena.map((r) => `<li><b>${r.id}</b>: ${r.opis}</li>`).join("")}</ul></div>`;
  if (cinjenice.preporuka) html += `<div class="blok"><span class="naslov">Preporuka</span><br>${cinjenice.preporuka}</div>`;

  if (serija.ljeta && serija.ljeta.length >= 2) {
    const red = serija.ljeta.map((l) => {
      const v = l.relativno[id];
      return `<td>${l.god.slice(2)}<br><b>${v === null ? "–" : (v > 0 ? "+" : "") + zarez(v, 1)}</b></td>`;
    }).join("");
    const redIzgr = `<tr class="izgr-red">${serija.ljeta.map((l) => `<td>${serija.ndvi[l.indeks][id] === null ? "–" : zarez(serija.ndvi[l.indeks][id], 2)}</td>`).join("")}</tr>`;
    html += `<div class="blok"><span class="naslov">Po ljetima: relativna toplota (°C iznad prosjeka grada) i zelenilo (NDVI)</span>
      <div class="ljeta-skrol"><table class="ljeta-zone"><tr>${red}</tr>${redIzgr}</table></div></div>`;
  }

  const sc = stanje.scenario && stanje.scenario.zone.get(id);
  if (sc) {
    html += `<div class="blok scenario-blok"><span class="naslov">Scenario ozelenjavanja (procjena)</span><br>
      NDVI ${zarez(ndvi, 2)} → <b>${zarez(sc.ndvi, 2)}</b>, temperatura površine ${zarez(temp, 1)} → <b>${zarez(sc.temp, 1)} °C</b><br>
      Opterećenje: ${o} → <span class="oznaka" style="background:${BOJE_OPTERECENJA[sc.opterecenje]}">${sc.opterecenje}</span>
      <small>(pravila ${sc.primijenjena.join(", ")})</small></div>`;
  }

  if (serija.datumi.length > 1) {
    const istorija = serija.datumi
      .map((d, i) => (serija.temp[i][id] === null ? null : `${formatDatum(d)} ${zarez(serija.temp[i][id], 1)} °C`))
      .filter(Boolean)
      .slice(-6);
    html += `<div class="blok"><span class="naslov">Temperatura površine ove zone kroz vrijeme</span><br><small>${istorija.join(" · ")}</small></div>`;
  }
  return html;
}

// popup za gradjane: rizik za izabrani dan, savjet, najblize zelenilo
function popupGradjanina(f, latlng) {
  const o = opterecenjeZone(f.id);
  let html = `<h3>Ovaj dio grada</h3>`;
  if (o === null) html += `<p>Za ovu zonu nema satelitskih podataka.</p>`;
  else {
    html += `Toplotno opterećenje: <span class="oznaka" style="background:${BOJE_OPTERECENJA[o]}">${o}</span>
      <small>(${opisSnimka(aktivniDatum())})</small>`;
    const r = rizikZone(f.id);
    if (r) {
      html += `<div class="blok"><span class="naslov">Toplotni rizik – ${opisDana()}</span><br>
        <span class="oznaka" style="background:${BOJE_RIZIKA[r.cinjenice.rizik]}">${r.cinjenice.rizik}</span>
        ${r.cinjenice.savjet} <small>(pravila ${r.primijenjena.map((x) => x.id).join(", ")})</small></div>`;
    } else {
      html += `<div class="blok">Za dnevni rizik izaberite dan iz prognoze ili uključite simulaciju.</div>`;
    }
  }
  const z = najblizeZelenilo([latlng.lat, latlng.lng]);
  if (z) html += `<div class="blok"><span class="naslov">Najbliži park ili šuma</span><br>${esc(z.naziv)} (${formatUdaljenost(z.d)})</div>`;
  html += `<div class="popup-dugmad"><button type="button" data-postavi="od">Polazak odavde</button><button type="button" data-postavi="do">Dolazak ovdje</button></div>`;
  setTimeout(() => document.querySelectorAll(".popup-dugmad button").forEach((b) =>
    b.addEventListener("click", () => {
      postaviTacku(b.dataset.postavi, { latlng: [latlng.lat, latlng.lng], naziv: "Tačka na mapi" }, "mapa");
      mapa.closePopup();
    })
  ));
  return html;
}

// ---------------------------------------------------------------- moja lokacija
function lociraj(centriraj) {
  return new Promise((gotovo) => {
    if (!navigator.geolocation) {
      poruka("Ovaj pretraživač ne podržava određivanje lokacije. Izaberite naselje ili tačku na mapi.");
      return gotovo(null);
    }
    poruka("Određujem vašu lokaciju…");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        stanje.lokacija = { lat: p.coords.latitude, lng: p.coords.longitude, tacnost: p.coords.accuracy };
        nacrtajLokaciju();
        osvjeziHladnaMjesta();
        const unutra = GRANICE.contains([stanje.lokacija.lat, stanje.lokacija.lng]);
        if (!unutra) poruka("Vaša lokacija je izvan područja koje aplikacija analizira (Podgorica).");
        else document.getElementById("mapa-poruka").hidden = true;
        if (centriraj && unutra) mapa.flyTo([stanje.lokacija.lat, stanje.lokacija.lng], 16);
        gotovo(unutra ? stanje.lokacija : null);
      },
      (greska) => {
        poruka(greska.code === 1
          ? "Pristup lokaciji nije dozvoljen. Dozvolite ga u pretraživaču ili izaberite naselje ili tačku na mapi."
          : "Lokaciju trenutno nije moguće odrediti. Izaberite naselje ili tačku na mapi.");
        gotovo(null);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  });
}

function nacrtajLokaciju() {
  const l = stanje.lokacija;
  slojLokacije.clearLayers();
  L.circle([l.lat, l.lng], { radius: l.tacnost, stroke: false, fillColor: "#1a73e8", fillOpacity: 0.12, interactive: false }).addTo(slojLokacije);
  L.circleMarker([l.lat, l.lng], { radius: 8, color: "#fff", weight: 3, fillColor: "#1a73e8", fillOpacity: 1, interactive: false })
    .bindTooltip("Vi ste ovdje", { direction: "top" }).addTo(slojLokacije);
}

// ---------------------------------------------------------------- ruta (gradjani)
function napuniIzbornike() {
  const opcije = (natpis) => `<option value="" disabled>${natpis}</option>
    <option value="lokacija">Moja lokacija</option>
    <option value="mapa">Tačka na mapi…</option>
    <option value="cilj" hidden></option>
    <optgroup label="Naselja">${naselja.map((n, i) => `<option value="n${i}">${esc(n.naziv)}</option>`).join("")}</optgroup>`;
  for (const polje of ["od", "do"]) {
    const s = document.getElementById("ruta-" + polje);
    s.innerHTML = opcije(polje === "od" ? "Polazište (A): izaberite…" : "Odredište (B): izaberite…");
    s.value = "";
    s.addEventListener("change", () => izborPolja(polje, s.value));
  }
  document.getElementById("ruta-rezultat").addEventListener("change", (e) => {
    if (e.target.id !== "ruta-voda") return;
    stanje.ruta.voda = e.target.checked;
    izracunajRutu(false);
  });
  document.getElementById("ruta-zamijeni").addEventListener("click", () => {
    [stanje.ruta.od, stanje.ruta.do] = [stanje.ruta.do, stanje.ruta.od];
    const a = document.getElementById("ruta-od"), b = document.getElementById("ruta-do");
    const [va, vb] = [a.value, b.value];
    uskladiIzbornik("od", vb);
    uskladiIzbornik("do", va);
    osvjeziRutu();
  });
}

async function izborPolja(polje, vrijednost) {
  stanje.cekaKlik = null;
  document.getElementById("mapa").classList.remove("biranje");
  if (vrijednost === "mapa") {
    stanje.cekaKlik = polje;
    document.getElementById("mapa").classList.add("biranje");
    document.getElementById("ruta-uputstvo").textContent = `Kliknite na mapi tačku ${polje === "od" ? "A (polazište)" : "B (odredište)"}.`;
    if (window.matchMedia("(max-width: 860px)").matches) document.getElementById("mapa").scrollIntoView({ behavior: "smooth" });
    return;
  }
  if (vrijednost === "lokacija") {
    const l = stanje.lokacija || (await lociraj(false));
    if (!l) { document.getElementById("ruta-" + polje).value = ""; stanje.ruta[polje] = null; osvjeziRutu(); return; }
    postaviTacku(polje, { latlng: [l.lat, l.lng], naziv: "Moja lokacija" }, "lokacija");
    return;
  }
  const n = naselja[Number(vrijednost.slice(1))];
  postaviTacku(polje, { latlng: [n.lat, n.lng], naziv: n.naziv }, vrijednost);
}

function postaviTackuSaMape(latlng) {
  const polje = stanje.cekaKlik;
  stanje.cekaKlik = null;
  document.getElementById("mapa").classList.remove("biranje");
  postaviTacku(polje, { latlng: [latlng.lat, latlng.lng], naziv: "Tačka na mapi" }, "mapa");
}

function postaviTacku(polje, tacka, vrijednostIzbornika) {
  stanje.ruta[polje] = tacka;
  uskladiIzbornik(polje, vrijednostIzbornika);
  osvjeziRutu();
}

// izbornik prikazuje i cilj koji nije u listi (npr. park izabran iz "Hladna mjesta")
function uskladiIzbornik(polje, vrijednost) {
  const s = document.getElementById("ruta-" + polje);
  if (vrijednost === "cilj") s.querySelector('option[value="cilj"]').textContent = stanje.ruta[polje].naziv;
  s.value = vrijednost;
}

function osvjeziRutu() {
  slojRute.clearLayers();
  sakrijNaziveIspodTacaka();
  osvjeziLegendu();
  osvjeziHladnaMjesta();
  document.getElementById("ruta-rezultat").innerHTML = "";
  for (const polje of ["od", "do"]) {
    const t = stanje.ruta[polje];
    if (!t) continue;
    L.circleMarker(t.latlng, { radius: 9, color: "#fff", weight: 2, fillColor: polje === "od" ? "#13242e" : "#d6127e", fillOpacity: 1, interactive: false })
      .bindTooltip(`${polje === "od" ? "A" : "B"} · ${esc(t.naziv)}`, { permanent: true, direction: "top", offset: [0, -8], className: "oznaka-tacke " + polje })
      .addTo(slojRute);
  }
  const uputstvo = document.getElementById("ruta-uputstvo");
  if (!stanje.ruta.od || !stanje.ruta.do) {
    uputstvo.textContent = !stanje.ruta.od && !stanje.ruta.do
      ? "Izaberite naselje, svoju lokaciju ili tačku na mapi. Lokacija ostaje samo u vašem pregledniku."
      : `Još izaberite ${stanje.ruta.od ? "odredište (B)" : "polazište (A)"}.`;
    return;
  }
  izracunajRutu();
}

function izracunajRutu(prilagodiMapu = true) {
  if (linijeRute) slojRute.removeLayer(linijeRute);
  linijeRute = L.layerGroup().addTo(slojRute);
  if (mrezaUlica) return izracunajRutuUlicama(prilagodiMapu);
  const di = aktivniDatum(), klase = serija.klasa[di], temp = serija.temp[di];
  const uputstvo = document.getElementById("ruta-uputstvo");
  const [a, b] = [stanje.ruta.od, stanje.ruta.do].map((t) => najblizaZona(mrezaZona, t.latlng, klase));
  if (a.udaljenost > 500 || b.udaljenost > 500) {
    uputstvo.textContent = "Tačka je predaleko od naseljenog dijela grada. Izaberite polazište i odredište u gradu.";
    return;
  }
  if (a.id === b.id) { uputstvo.textContent = "Polazište i odredište su u istoj zoni. Izaberite udaljenije tačke."; return; }
  const { tezine, prag_temperature, dodatak_po_stepenu } = baza.ruta;
  const tezinaZone = (id) => tezine[KLASE[klase[id]]] * (1 + Math.max(0, temp[id] - prag_temperature) * dodatak_po_stepenu);
  const najkraca = dijkstra(mrezaZona, a.id, b.id, klase, () => 1);
  const najhladnija = dijkstra(mrezaZona, a.id, b.id, klase, tezinaZone);
  if (!najkraca || !najhladnija) {
    uputstvo.textContent = "Između ove dvije tačke nema povezanog pješačkog pravca kroz grad. Pokušajte bliže tačke.";
    return;
  }
  uputstvo.textContent = `${stanje.ruta.od.naziv} → ${stanje.ruta.do.naziv}`;
  const linija = (put) => [stanje.ruta.od.latlng, ...put.map((id) => mrezaZona.centri[id]), stanje.ruta.do.latlng];
  L.polyline(linija(najkraca), { color: "#5f6b64", weight: 4, dashArray: "6 6", opacity: 0.9, interactive: false }).addTo(linijeRute);
  L.polyline(linija(najhladnija), { color: "#ffffff", weight: 9, opacity: 0.9, interactive: false }).addTo(linijeRute);
  L.polyline(linija(najhladnija), { color: "#d6127e", weight: 5, opacity: 1, interactive: false }).addTo(linijeRute);

  prikaziRezultatRute(opisRute(mrezaZona, najkraca, temp, klase), opisRute(mrezaZona, najhladnija, temp, klase));
  if (prilagodiMapu) mapa.fitBounds(L.polyline(linija(najkraca).concat(linija(najhladnija))).getBounds(), { padding: [50, 50], maxZoom: 16 });
}

function prikaziRezultatRute(k, h, dodatak = "", nazivHladne = "Najhladnija") {
  const razlikaT = k.prosjekT - h.prosjekT, razlikaV = k.udioVisoko - h.udioVisoko, duze = h.duzinaKm - k.duzinaKm;
  const isti = razlikaT < 0.3 && razlikaV <= 0;
  const kartica = (naziv, o, preporuka, linijaKlasa) => `<div class="opcija-rute${preporuka ? " preporuka" : ""}">
      <div class="opcija-naziv"><i class="linija ${linijaKlasa}"></i>${naziv}${preporuka ? ' <span class="znacka">preporuka</span>' : ""}</div>
      <div class="opcija-vrijeme">${o.minuta} min<small>${formatUdaljenost(o.duzinaKm)}</small></div>
      <div class="opcija-podaci">Površina u prosjeku ${o.prosjekT === null ? "–" : zarez(o.prosjekT, 1) + " °C"} · kroz visoko opterećenje ${o.udioVisoko} %</div>
    </div>`;
  const prekoStanice = nazivHladne !== "Najhladnija";
  const zakljucak = prekoStanice
    ? `Svraćanje po vodu produžava put za ${formatUdaljenost(Math.max(0, duze))} u odnosu na najkraću rutu; površina duž ove rute je u prosjeku ${zarez(h.prosjekT, 1)} °C.`
    : isti
    ? "Na ovoj relaciji nema znatno hladnijeg pravca: najkraća ruta je ujedno i najpovoljnija."
    : `Najhladnija ruta je ${duze >= 0.05 ? "duža za " + formatUdaljenost(duze) : "iste dužine"}, a površina duž nje je u prosjeku ${zarez(razlikaT, 1)} °C hladnija` +
      (razlikaV > 0 ? ` i manje prolazi kroz zone visokog opterećenja (${h.udioVisoko} % umjesto ${k.udioVisoko} %).` : ".");
  const r = aktuelniMaksimum() !== null ? zakljuci(baza, "dnevni_rizik", { opterecenje: "srednje", tmax: aktuelniMaksimum() }) : null;
  document.getElementById("ruta-rezultat").innerHTML = `<div class="opcije-rute">
      ${kartica(nazivHladne, h, !isti || prekoStanice, "")}${kartica("Najkraća", k, false, "kratka")}</div>
    <p class="napomena zakljucak">${zakljucak}</p>${dodatak}
    ${r ? `<p class="napomena">Za ${opisDana()}: ${r.cinjenice.savjet}</p>` : ""}`;
}

// ista ruta, ali stvarnim ulicama i pjesackim stazama iz OpenStreetMap-a
function izracunajRutuUlicama(prilagodiMapu) {
  const di = aktivniDatum(), klase = serija.klasa[di], temp = serija.temp[di];
  const uputstvo = document.getElementById("ruta-uputstvo");
  const [a, b] = [stanje.ruta.od, stanje.ruta.do].map((t) => najbliziCvor(mrezaUlica, t.latlng));
  if (a.udaljenost > 400 || b.udaljenost > 400) {
    uputstvo.textContent = "Tačka je predaleko od ulica u gradu. Izaberite polazište i odredište u gradu.";
    return;
  }
  if (a.id === b.id) { uputstvo.textContent = "Polazište i odredište su preblizu. Izaberite udaljenije tačke."; return; }
  const { tezine, prag_temperature, dodatak_po_stepenu } = baza.ruta;
  const tezinaZone = (zona) => zona === null || klase[zona] === null ? tezine.srednje
    : tezine[KLASE[klase[zona]]] * (1 + Math.max(0, temp[zona] - prag_temperature) * dodatak_po_stepenu);
  const najkraca = dijkstraUlice(mrezaUlica, a.id, b.id, () => 1);
  let najhladnija = dijkstraUlice(mrezaUlica, a.id, b.id, tezinaZone), izabrana = null;
  if (!najkraca || !najhladnija) { uputstvo.textContent = "Između ove dvije tačke nema povezanog pješačkog puta."; return; }
  const postavke = baza.osvjezenje_postavke;
  if (stanje.ruta.voda && stanice.length) {
    const preko = rutaPrekoStanice(mrezaUlica, a.id, b.id, stanice, tezinaZone, postavke.od, postavke.do);
    if (preko) { najhladnija = preko.put; izabrana = preko.stanica; }
  }
  uputstvo.textContent = `${stanje.ruta.od.naziv} → ${stanje.ruta.do.naziv}`;
  const g = mrezaUlica;
  const linija = (put) => [stanje.ruta.od.latlng, ...put.map((i) => [g.lat[i], g.lng[i]]), stanje.ruta.do.latlng];
  L.polyline(linija(najkraca), { color: "#5f6b64", weight: 4, dashArray: "6 6", opacity: 0.9, interactive: false }).addTo(linijeRute);
  L.polyline(linija(najhladnija), { color: "#ffffff", weight: 9, opacity: 0.9, interactive: false }).addTo(linijeRute);
  L.polyline(linija(najhladnija), { color: "#d6127e", weight: 5, opacity: 1, interactive: false }).addTo(linijeRute);
  const h = opisRuteUlice(g, najhladnija, temp, klase);
  const uzRutu = stanice.length ? staniceUzRutu(g, najhladnija, stanice, postavke.do_rute_m) : [];
  for (const s of uzRutu) {
    const glavna = izabrana && s.naziv === izabrana.naziv && s.cvor === izabrana.cvor;
    const m = L.marker([s.lat, s.lng], { icon: ikonaStanice(s.vrsta, glavna), keyboard: false, zIndexOffset: glavna ? 500 : 0 })
      .bindTooltip(`${esc(s.naziv)} · ${formatUdaljenost(s.odStarta / 1000)} od starta`, { direction: "top", offset: [0, -10], permanent: glavna, className: glavna ? "oznaka-stanice" : "" });
    m.addTo(linijeRute);
  }
  prikaziRezultatRute(opisRuteUlice(g, najkraca, temp, klase), h, blokOsvjezenja(h, uzRutu, izabrana), izabrana ? "Najhladnija, preko stanice za vodu" : "Najhladnija");
  if (prilagodiMapu) mapa.fitBounds(L.polyline(linija(najkraca).concat(linija(najhladnija))).getBounds(), { padding: [50, 50], maxZoom: 16 });
}

// ---------------------------------------------------------------- osvjezenje na ruti (prodavnice, kiosci, pumpe, cesme)
const VRSTE_STANICA = { voda: "česma", market: "prodavnica", kiosk: "kiosk", pekara: "pekara", pumpa: "benzinska pumpa", kafic: "kafić" };

// izvor: osvjezenje.json (sve prodavnice iz OSM-a); dok on ne postoji - imenovane prodavnice i pumpe iz nazivi.json
function mjestaZaOsvjezenje() {
  if (osvjezenje && osvjezenje.mjesta && osvjezenje.mjesta.length) return osvjezenje.mjesta;
  if (!nazivi || !nazivi.mjesta) return [];
  const market = /voli|idea|aroma|maxi|lida|diskont|market|merci|ribarnica|gaga|julija|city|koko|biseri/i, pumpa = /^(petrol|lukoil|eko|euro petrol|avio petrol)$/i, pekara = /pekara/i;
  return nazivi.mjesta.flatMap(([n, lat, lng]) =>
    pekara.test(n) ? [[n, lat, lng, "pekara"]] : market.test(n) ? [[n, lat, lng, "market"]] : pumpa.test(n) ? [[n, lat, lng, "pumpa"]] : []);
}

function ikonaStanice(vrsta, glavna) {
  const v = glavna ? 26 : 18;
  return L.divIcon({
    className: "ikona-stanice" + (glavna ? " glavna" : ""), iconSize: [v, v], iconAnchor: [v / 2, v / 2],
    html: vrsta === "voda"
      ? '<svg viewBox="0 0 24 24"><path d="M12 3s-6 7-6 11a6 6 0 0 0 12 0c0-4-6-11-6-11z" fill="currentColor"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M6 8h12l-1 12H7L6 8zm3 0a3 3 0 0 1 6 0" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/></svg>',
  });
}

// pravila O1-O4 iz baze znanja odlucuju da li se preporucuje stanica za vodu
function blokOsvjezenja(h, uzRutu, izabrana) {
  if (!stanice.length) return "";
  const tmax = aktuelniMaksimum();
  const cinjenice = { duzina_km: h.duzinaKm };
  if (tmax !== null) cinjenice.tmax = tmax;
  const { cinjenice: z, primijenjena } = zakljuci(baza, "osvjezenje", cinjenice);
  const preporuka = z.stanica === "preporucena";
  // na dugoj ruti ima desetine mjesta - prikazuje se po jedno iz svake petine puta (cesma i market imaju prednost)
  const prednost = { voda: 0, market: 1, kiosk: 2, pekara: 3, pumpa: 4, kafic: 5 };
  const naPola = uzRutu.filter((s) => s.udio >= 0.3 && s.udio <= 0.7).sort((a, b) => Math.abs(a.udio - 0.5) - Math.abs(b.udio - 0.5))[0];
  const prikaz = [];
  for (let k = 0; k < 5; k++) {
    const u = uzRutu.filter((s) => s.udio >= k / 5 && s.udio < (k + 1) / 5 + (k === 4 ? 0.01 : 0)).sort((a, b) => prednost[a.vrsta] - prednost[b.vrsta]);
    if (u.length) prikaz.push(u[0]);
  }
  for (const s of [izabrana && uzRutu.find((x) => x.cvor === izabrana.cvor), naPola]) if (s && !prikaz.includes(s)) prikaz.push(s);
  prikaz.sort((a, b) => a.odStarta - b.odStarta);
  const lista = uzRutu.length
    ? prikaz.map((s) => `<li${izabrana && s.cvor === izabrana.cvor ? ' class="izabrana"' : ""}><b>${esc(s.naziv)}</b> <span>${VRSTE_STANICA[s.vrsta]} · ${formatUdaljenost(s.odStarta / 1000)} od starta</span></li>`).join("") +
      (uzRutu.length > prikaz.length ? `<li class="jos">ukupno ${uzRutu.length} mjesta uz rutu (sva su na mapi)</li>` : "")
    : `<li class="jos">Na ovoj ruti nema prodavnice ni česme bliže od ${baza.osvjezenje_postavke.do_rute_m} m.</li>`;
  return `<div class="osvjezenje${preporuka ? " preporuka" : ""}">
      <div class="osvjezenje-naslov">Voda i osvježenje usput</div>
      ${preporuka ? `<p class="osvjezenje-savjet">${esc(z.savjet)} <small>(pravilo ${primijenjena.map((p) => p.id).join(" → ")})</small></p>` : ""}
      <label class="potvrda"><input type="checkbox" id="ruta-voda"${stanje.ruta.voda ? " checked" : ""}> Svrati po vodu otprilike na pola puta</label>
      ${stanje.ruta.voda && !izabrana ? '<p class="napomena">Na sredini ove rute nema prodavnice ni česme, pa ruta ostaje ista.</p>' : ""}
      ${izabrana ? `<p class="napomena">Ruta ide preko: <b>${esc(izabrana.naziv)}</b> (${VRSTE_STANICA[izabrana.vrsta]}).</p>`
        : naPola && !stanje.ruta.voda ? `<p class="napomena">Otprilike na pola puta već prolazite pored: <b>${esc(naPola.naziv)}</b> (${VRSTE_STANICA[naPola.vrsta]}, ${formatUdaljenost(naPola.odStarta / 1000)} od starta).</p>` : ""}
      <ul class="stanice-lista">${lista}</ul>
    </div>`;
}

// ---------------------------------------------------------------- hladna mjesta u blizini (gradjani)
// imenovani parkovi i sume najblizi polazistu (ili trenutnoj lokaciji), sa temperaturom povrsine i rutom do njih
function osvjeziHladnaMjesta() {
  const el = document.getElementById("hladna-mjesta");
  const ref = stanje.ruta.od ? { latlng: stanje.ruta.od.latlng, opis: "polazišta (A)" }
    : stanje.lokacija ? { latlng: [stanje.lokacija.lat, stanje.lokacija.lng], opis: "vaše lokacije" } : null;
  document.getElementById("hladna-blok").hidden = !ref;   // blok se pojavi tek kad postoji polaziste ili lokacija
  if (!ref) { el.innerHTML = ""; return; }
  const poNazivu = new Map();
  for (const z of centriZelenila) {
    const d = udaljenostM(ref.latlng, z.centar);
    if (!poNazivu.has(z.naziv) || d < poNazivu.get(z.naziv).d) poNazivu.set(z.naziv, { ...z, d });
  }
  const najbliza = [...poNazivu.values()].sort((a, b) => a.d - b.d).slice(0, 3);
  const di = aktivniDatum();
  el.innerHTML = `<p class="napomena uvod">Najbliže od ${ref.opis}:</p><ul class="hladna-lista">` + najbliza.map((z, i) => {
    const zona = zonaNaTacki({ lat: z.centar[0], lng: z.centar[1] });
    const t = zona && serija.temp[di][zona.id];
    return `<li><div><b>${esc(z.naziv)}</b><span>${formatUdaljenost(z.d / 1000)} · oko ${Math.round(z.d / 1000 / 4.5 * 60)} min hoda` +
      `${t != null ? ` · površina ${zarez(t, 1)} °C` : ""}</span></div>` +
      (z.d > 250 ? `<button type="button" class="sporedno-dugme" data-park="${i}">Ruta do parka</button>` : `<span class="blizu">na par koraka</span>`) + `</li>`;
  }).join("") + `</ul>`;
  el.querySelectorAll("button[data-park]").forEach((b) => b.addEventListener("click", () => {
    const z = najbliza[Number(b.dataset.park)];
    if (!stanje.ruta.od) postaviTacku("od", { latlng: [stanje.lokacija.lat, stanje.lokacija.lng], naziv: "Moja lokacija" }, "lokacija");
    postaviTacku("do", { latlng: z.centar, naziv: z.naziv }, "cilj");
  }));
}

// ---------------------------------------------------------------- najbolje vrijeme za setnju (gradjani)
function osvjeziNajboljeVrijeme() {
  const el = document.getElementById("najbolje-vrijeme");
  if (!stanje.satno || !stanje.prognoza) { el.innerHTML = ""; return; }
  if (stanje.simulacija) { el.innerHTML = `<p class="napomena">Satna prognoza postoji samo za stvarne dane, ne za simulaciju.</p>`; return; }
  const { prag_ugodno, od, do: doSata } = baza.setnja;
  const datum = stanje.prognoza[stanje.danIndeks].datum;
  const sati = [];
  stanje.satno.vrijeme.forEach((v, i) => {
    const [d, h] = v.split("T");
    const sat = Number(h.slice(0, 2));
    if (d === datum && sat >= od && sat <= doSata) sati.push({ sat, t: stanje.satno.temp[i] });
  });
  if (!sati.length) { el.innerHTML = ""; return; }
  const ugodni = sati.filter((x) => x.t < prag_ugodno).map((x) => x.sat);
  // spajanje uzastopnih sati u raspone: 6, 7, 8 -> "6–9 h"
  const rasponi = [];
  for (const s of ugodni) {
    const zadnji = rasponi[rasponi.length - 1];
    if (zadnji && s === zadnji[1] + 1) zadnji[1] = s; else rasponi.push([s, s]);
  }
  let tekst;
  if (ugodni.length === sati.length) tekst = `Cijeli dan je pogodan za šetnju (temperatura vazduha ispod ${prag_ugodno} °C).`;
  else if (!ugodni.length) tekst = `Cijeli dan je ${prag_ugodno} °C ili više: šetnju planirajte kratko i kroz hlad.`;
  else tekst = `Najugodnije za šetnju: ${rasponi.map(([a, b]) => `${a}–${b + 1} h`).join(" i ")} (ispod ${prag_ugodno} °C).`;
  const min = Math.min(...sati.map((x) => x.t)), max = Math.max(...sati.map((x) => x.t));
  el.innerHTML = `<div class="satno" aria-hidden="true">${sati.map((x) =>
      `<span title="${x.sat} h: ${zarez(x.t, 1)} °C" class="${x.t < prag_ugodno ? "ugodno" : "toplo"}" style="height:${20 + 80 * (x.t - min) / Math.max(1, max - min)}%"></span>`).join("")}</div>
    <div class="satno-ose"><span>${od} h</span><span>${doSata} h</span></div>
    <p class="napomena zakljucak">${tekst}</p>`;
}

// ---------------------------------------------------------------- urbanisti: podkartice
function promijeniPodkarticu(ime) {
  stanje.podkartica = ime;
  document.querySelectorAll(".podkartice button").forEach((b) => {
    b.classList.toggle("aktivno", b.dataset.pod === ime);
    b.setAttribute("aria-selected", b.dataset.pod === ime);
  });
  document.querySelectorAll(".podsadrzaj").forEach((d) => (d.hidden = d.dataset.podsadrzaj !== ime));
  document.getElementById("mapa").classList.toggle("biranje", ime === "scenario");
  mapa.closePopup();
  osvjeziUrbanistickeAnalize();
}

function osvjeziUrbanistickeAnalize() {
  if (stanje.sekcija !== "urbanisti") return;
  osvjeziKpi();
  if (stanje.podkartica === "prioriteti") osvjeziPrioritete();
  if (stanje.podkartica === "naselja") osvjeziNaselja();
  if (stanje.podkartica === "scenario") osvjeziScenarioPanel();
}

// zona -> najblize naselje (do 1,5 km); racuna se jednom
let naseljeZone = null;
function naseljeZa(id) {
  if (!naseljeZone) {
    naseljeZone = {};
    for (const f of zone.features) {
      let najb = null, min = 1500;
      for (let i = 0; i < naselja.length; i++) {
        const d = udaljenostM(mrezaZona.centri[f.id], [naselja[i].lat, naselja[i].lng]);
        if (d < min) { min = d; najb = i; }
      }
      naseljeZone[f.id] = najb;
    }
  }
  return naseljeZone[id];
}

function prikaziZonuNaMapi(id) {
  const c = mrezaZona.centri[id];
  mapa.flyTo(c, Math.max(mapa.getZoom(), 16));
  mapa.once("moveend", () => prikaziPopupZone(zone.features[id], L.latLng(c[0], c[1])));
}

// ---------------------------------------------------------------- urbanisti: prioritetne zone
function osvjeziPrioritete() {
  const di = stanje.datumIndeks, el = document.getElementById("lista-prioriteta");
  const kandidati = [];
  zone.features.forEach((f) => {
    if (serija.klasa[di][f.id] !== 2 || f.properties.zgrade < baza.pragovi.zgrade_niska) return; // samo naseljeni dio grada
    const temp = serija.temp[di][f.id], ndvi = serija.ndvi[di][f.id];
    const { cinjenice } = zakljuci(baza, "klasifikacija", { temperatura: temp, ndvi, zgrade: f.properties.zgrade });
    if (cinjenice.preporuka) kandidati.push({ id: f.id, temp, ndvi, zgrade: f.properties.zgrade, preporuka: cinjenice.preporuka });
  });
  kandidati.sort((a, b) => b.temp - a.temp);
  if (!kandidati.length) { el.innerHTML = `<li>Za ovaj snimak nema zona sa visokim opterećenjem.</li>`; return; }
  el.innerHTML = kandidati.slice(0, 15).map((k) => {
    const n = naseljeZa(k.id);
    return `<li><button type="button" data-zona="${k.id}">
      <span class="pr-naslov">Zona ${k.id}${n !== null ? " · " + esc(naselja[n].naziv) : ""}</span>
      <span class="pr-brojevi">${zarez(k.temp, 1)} °C · NDVI ${zarez(k.ndvi, 2)} · ${k.zgrade} zgrada</span>
      <span class="pr-preporuka">${k.preporuka}</span></button></li>`;
  }).join("") + (kandidati.length > 15 ? `<li class="napomena">Prikazano 15 od ${kandidati.length} zona sa preporukom.</li>` : "");
  el.querySelectorAll("button[data-zona]").forEach((b) => b.addEventListener("click", () => prikaziZonuNaMapi(Number(b.dataset.zona))));
}

// ---------------------------------------------------------------- urbanisti: pokazatelji na vrhu
function osvjeziKpi() {
  const di = stanje.datumIndeks, u = udjeli(di), t = prosjecnaTemperaturaGrada(di);
  const najtoplije = statistikaNaselja(di)[0];
  document.getElementById("kpi").innerHTML = `
    <div class="vruce"><b>${zarez(u[2], 1)} %</b><span>zona sa visokim opterećenjem</span></div>
    <div><b>${t === null ? "–" : zarez(t, 1) + " °C"}</b><span>Ø temperatura površine izgrađenih zona</span></div>
    <div class="naziv"><b>${najtoplije ? esc(najtoplije.naziv) : "–"}</b><span>najtoplije naselje${najtoplije ? ` (${zarez(najtoplije.sumaT / najtoplije.nT, 1)} °C)` : ""}</span></div>`;
}

// ---------------------------------------------------------------- urbanisti: poredjenje naselja
function statistikaNaselja(di) {
  const stat = naselja.map((n) => ({ ...n, zona: 0, sumaT: 0, nT: 0, visoko: 0, sumaN: 0, zelenilo: 0 }));
  zone.features.forEach((f) => {
    if (f.properties.zgrade === 0) return;          // samo izgradjene zone
    const n = naseljeZa(f.id);
    if (n === null || serija.temp[di][f.id] === null) return;
    const s = stat[n];
    s.zona++; s.sumaT += serija.temp[di][f.id]; s.nT++;
    s.sumaN += serija.ndvi[di][f.id]; s.zelenilo += f.properties.zelenilo;
    if (serija.klasa[di][f.id] === 2) s.visoko++;
  });
  return stat.filter((s) => s.zona).sort((a, b) => b.sumaT / b.nT - a.sumaT / a.nT);
}

function osvjeziNaselja() {
  const redovi = statistikaNaselja(stanje.datumIndeks);
  const tabela = document.getElementById("tabela-naselja");
  tabela.innerHTML = `<thead><tr><th>Naselje</th><th>Ø temp. površine</th><th>Visoko opt.</th><th>Ø NDVI</th><th>Zelenilo (OSM)</th></tr></thead><tbody>` +
    redovi.map((s) => `<tr data-naselje="${naselja.indexOf(naselja.find((n) => n.naziv === s.naziv))}">
      <td>${esc(s.naziv)}</td><td>${zarez(s.sumaT / s.nT, 1)} °C</td><td>${Math.round(100 * s.visoko / s.zona)} %</td>
      <td>${zarez(s.sumaN / s.nT, 2)}</td><td>${Math.round(s.zelenilo / s.zona)} %</td></tr>`).join("") + `</tbody>`;
  tabela.querySelectorAll("tr[data-naselje]").forEach((tr) => tr.addEventListener("click", () => {
    const n = naselja[Number(tr.dataset.naselje)];
    mapa.flyTo([n.lat, n.lng], 15);
  }));
}

// ---------------------------------------------------------------- urbanisti: scenario ozelenjavanja
// nagib odnosa NDVI -> temperatura povrsine iz izgradjenih zona istog snimka (linearna regresija)
function nagibNdviTemperatura(di) {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  zone.features.forEach((f) => {
    const t = serija.temp[di][f.id], v = serija.ndvi[di][f.id];
    if (t === null || v === null || f.properties.zgrade === 0) return;
    n++; sx += v; sy += t; sxx += v * v; sxy += v * t;
  });
  const nagib = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const r = (n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * sumKv(di) - sy * sy));
  return { nagib, r, n };
  function sumKv(d) { let s = 0; zone.features.forEach((f) => { const t = serija.temp[d][f.id]; if (t !== null && serija.ndvi[d][f.id] !== null && f.properties.zgrade) s += t * t; }); return s; }
}

function postaviScenario(centar) {
  stanje.scenario = { centar };
  izracunajScenario();
}

function izracunajScenario() {
  const sc = stanje.scenario;
  if (!sc) return;
  const di = stanje.datumIndeks;
  sc.radijus = Number(document.getElementById("sc-radijus").value);
  sc.dNdvi = Number(document.getElementById("sc-ndvi").value);
  sc.hladjenje = document.getElementById("sc-hladjenje").checked;
  const { nagib } = nagibNdviTemperatura(di);
  sc.zone = new Map();
  let prije = [0, 0, 0], poslije = [0, 0, 0], sumaPrije = 0, sumaPoslije = 0, oprezno = 0;
  zone.features.forEach((f) => {
    const t = serija.temp[di][f.id], v = serija.ndvi[di][f.id];
    if (t === null || udaljenostM(sc.centar, mrezaZona.centri[f.id]) > sc.radijus) return;
    const noviNdvi = Math.min(baza.scenario.maks_ndvi, Math.max(v, v + sc.dNdvi));
    const novaT = sc.hladjenje ? t + nagib * (noviNdvi - v) : t;
    oprezno += sc.hladjenje ? t + 0.5 * nagib * (noviNdvi - v) : t;
    const { cinjenice, primijenjena } = zakljuci(baza, "klasifikacija", { temperatura: novaT, ndvi: noviNdvi, zgrade: f.properties.zgrade });
    sc.zone.set(f.id, { ndvi: noviNdvi, temp: novaT, opterecenje: cinjenice.opterecenje, primijenjena: primijenjena.map((p) => p.id) });
    prije[serija.klasa[di][f.id]]++; poslije[KLASE.indexOf(cinjenice.opterecenje)]++;
    sumaPrije += t; sumaPoslije += novaT;
  });
  sc.stat = { prije, poslije, n: sc.zone.size, tPrije: sumaPrije / Math.max(1, sc.zone.size), tPoslije: sumaPoslije / Math.max(1, sc.zone.size), tOprezno: oprezno / Math.max(1, sc.zone.size) };
  slojScenarija.clearLayers();
  L.circle(sc.centar, { radius: sc.radijus, color: "#1565c0", weight: 2, dashArray: "6 5", fill: false, interactive: false }).addTo(slojScenarija);
  osvjeziToplotniSloj();
  osvjeziScenarioPanel();
}

function osvjeziScenarioPanel() {
  const dN = Number(document.getElementById("sc-ndvi").value);
  document.getElementById("sc-ndvi-vrijednost").textContent = "+" + zarez(dN, 2);
  document.getElementById("sc-ndvi-opis").textContent = dN <= 0.1 ? "Otprilike: drvoredi i zelene trake uz ulice."
    : dN <= 0.25 ? "Otprilike: drvoredi, zeleni krovovi i ozelenjena dvorišta." : "Otprilike: novi park ili gusto ozelenjen blok.";
  const { nagib, r } = nagibNdviTemperatura(stanje.datumIndeks);
  document.getElementById("sc-nagib").textContent =
    `Procjena hlađenja iz podataka (${opisSnimka(stanje.datumIndeks)}): u izgrađenim zonama temperatura površine se mijenja za ${zarez(nagib / 10, 1)} °C na svakih +0,1 NDVI (korelacija ${zarez(r, 2)}).`;
  const el = document.getElementById("sc-rezultat"), dugme = document.getElementById("sc-ponisti");
  const sc = stanje.scenario;
  dugme.hidden = !sc;
  if (!sc || !sc.stat) { el.innerHTML = ""; return; }
  const s = sc.stat;
  if (!s.n) { el.innerHTML = `<p class="napomena">U izabranom krugu nema zona sa podacima. Kliknite bliže gradu.</p>`; return; }
  const red = (i) => `<tr><td><i class="kvadrat" style="background:${BOJE_OPTERECENJA[KLASE[i]]}"></i>${KLASE[i]}</td><td>${s.prije[i]}</td><td>${s.poslije[i]}</td></tr>`;
  el.innerHTML = `<div class="tabela-omot"><table class="ruta-tabela scenario-tabela">
      <thead><tr><th>Opterećenje</th><th>Sada</th><th>Scenario</th></tr></thead>
      <tbody>${red(2)}${red(1)}${red(0)}</tbody></table></div>
    <p class="napomena zakljucak">U krugu je ${s.n} zona. Zona sa visokim opterećenjem: ${s.prije[2]} → ${s.poslije[2]}.` +
    (sc.hladjenje ? ` Prosječna temperatura površine: ${zarez(s.tPrije, 1)} → ${zarez(s.tPoslije, 1)} °C, a uz opreznu procjenu (pola izmjerenog odnosa) ${zarez(s.tOprezno, 1)} °C.` : "") +
    `</p><p class="napomena">Ovo je simulacija, a ne izmjereni podatak. Hlađenje je procijenjeno iz razlika između zona na istom snimku (korelacija), a ne iz mjerenja prije i poslije ozelenjavanja, pa stvarni efekat može biti manji. Zato je prikazana i oprezna procjena.</p>`;
}

function ponistiScenario() {
  stanje.scenario = null;
  slojScenarija.clearLayers();
  osvjeziToplotniSloj();
  osvjeziScenarioPanel();
}

// naziv naselja se ne crta ispod oznake A ili B (oznaka vec nosi naziv), da se tekst ne preklapa
function sakrijNaziveIspodTacaka() {
  const tacke = [stanje.ruta.od, stanje.ruta.do].filter(Boolean).map((t) => t.latlng);
  slojNaselja.eachLayer((m) => {
    const ll = m.getLatLng(), el = m.getElement();
    if (el) el.classList.toggle("ispod-tacke", tacke.some((t) => udaljenostM(t, [ll.lat, ll.lng]) < 450));
  });
}

// ---------------------------------------------------------------- status automatskog sistema (dokaz kontinuiteta)
const datumBezTacke = (d) => formatDatum(d).replace(/\.$/, "");

function prikaziStatusSistema() {
  const s = statusSistema, el = document.getElementById("status-sistema");
  if (!s || !s.provjera) return;
  const dan = new Date(s.provjera);
  const kada = `${["ned", "pon", "uto", "sri", "čet", "pet", "sub"][dan.getDay()]} ${datumBezTacke(s.provjera.slice(0, 10))}`;
  const ljeto = (m) => m >= 5 && m <= 9;
  const sad = new Date().getMonth() + 1;
  const dijelovi = [
    `${s.broj_snimaka} satelitskih snimaka${s.novih_snimaka ? ` (+${s.novih_snimaka} nova)` : ""}, zadnji ${datumBezTacke(s.zadnji_snimak)}${ljeto(sad) ? "" : "; novi stižu od maja"}`,
    s.klima_do ? `temperatura vazduha do ${datumBezTacke(s.klima_do)}${s.klima_dodano ? ` (+${s.klima_dodano} dana)` : ""}` : "",
    s.osm ? `OpenStreetMap ${datumBezTacke(s.osm)}` : "",
  ].filter(Boolean);
  el.innerHTML = `<span class="tacka-status"></span><b>Automatsko ažuriranje</b> · zadnja provjera ${esc(kada)}<br>${dijelovi.map(esc).join(" · ")}`;
  el.hidden = false;
}

// vreli dani po godinama iz serije dnevne temperature vazduha (raste svake sedmice, cijele godine)
function napraviGrafikonKlime() {
  const g = klima && klima.po_godini;
  if (!g || g.length < 2) return;
  document.getElementById("klima-blok").hidden = false;
  new Chart(document.getElementById("graf-klima"), {
    type: "bar",
    data: {
      labels: g.map(([god, n]) => (n < 360 ? `${god}*` : god)),
      datasets: [
        { label: "vreli dani (≥ 30 °C)", data: g.map((x) => x[2]), backgroundColor: "#ef8a2b", borderRadius: 3 },
        { label: "vrlo vreli (≥ 35 °C)", data: g.map((x) => x[3]), backgroundColor: "#b3211b", borderRadius: 3 },
        { label: "tropske noći (≥ 20 °C)", data: g.map((x) => x[4]), backgroundColor: "#7a5ea8", borderRadius: 3 },
      ],
    },
    options: {
      plugins: { legend: { labels: { boxWidth: 12, font: { size: 11 } } } },
      scales: { y: { beginAtZero: true, title: { display: true, text: "broj dana" } }, x: { grid: { display: false } } },
    },
  });
  const zadnja = g.at(-1), pune = g.filter((x) => x[1] >= 360 && x !== zadnja);
  const prosjek = (i) => Math.round(pune.reduce((a, x) => a + x[i], 0) / Math.max(1, pune.length));
  const doDana = klima.dani.length ? datumBezTacke(klima.dani.at(-1)[0]) : "";
  document.getElementById("klima-tekst").textContent =
    `${zadnja[0]}. (do ${doDana}): ${zadnja[2]} vrelih dana, ${zadnja[3]} vrlo vrelih i ${zadnja[4]} tropskih noći; ` +
    (pune.length ? `prosjek punih godina ${pune[0][0]}–${pune.at(-1)[0]}: ${prosjek(2)}, ${prosjek(3)} i ${prosjek(4)}. ` : "") +
    `Najviši maksimum ove godine: ${zarez(zadnja[5], 1)} °C. Serija se dopunjuje automatski svake sedmice (* nepotpuna godina). Izvor: ${klima.izvor}.`;
}

// ---------------------------------------------------------------- metodologija i ogranicenja (panel "O podacima")
function popuniMetodologiju() {
  const o = baza.pragovi.obrazlozenje, n = serija.datumi.length;
  const brojPravila = baza.klasifikacija.length, brojRizik = baza.dnevni_rizik.length;
  document.getElementById("metodologija").innerHTML = `
    <h4>Stanje podataka</h4>
    <p>Satelitskih snimaka u analizi: <b>${n}</b>${serija.iskljuceni.length ? ` (kontrola kvaliteta je izbacila još ${serija.iskljuceni.length}: ${serija.iskljuceni.map(formatDatum).join(", ")}, jer je površina grada bila tek malo toplija od vazduha, što znači oblake ili izmaglicu)` : ""}, od ${formatDatum(serija.datumi[0])} do ${formatDatum(serija.datumi.at(-1))} (maj–septembar, samo vedri snimci). Obrada traži nove snimke Landsat 8/9 i dodaje ih u vremensku seriju; zadnja obrada: ${formatDatum(serija.azurirano)}</p>
    ${serija.tipicno ? `<p><b>Tipičan ljetni dan</b> je medijan temperature i NDVI-ja svake zone iz ${serija.tipicno.broj} snimaka od juna do avgusta (${serija.tipicno.od}–${serija.tipicno.do}). Građani vide njega, jer jedan snimak može biti neuobičajeno hladan ili vreo dan; urbanista može izabrati i pojedinačni snimak.</p>` : ""}
    ${klima && klima.dani && klima.dani.length ? `<p>Dnevna temperatura vazduha (maksimum i minimum) prikuplja se od 1. 1. 2021. i dopisuje svake sedmice, cijele godine: ${klima.dani.length} dana, zadnji ${formatDatum(klima.dani.at(-1)[0])}.</p>` : ""}
    <h4>Izvori</h4>
    <p>Landsat 8/9 Level-2 (USGS/NASA): temperatura površine iz termalnog kanala, NDVI iz crvenog i bliskog infracrvenog kanala, oblaci uklonjeni pomoću QA kanala. OpenStreetMap: zgrade i zelene površine. Open-Meteo: prognoza vremena. Wikipedia: koordinate naselja.</p>
    <h4>Zone</h4>
    <p>Zona od 210 × 210 m sastoji se od 7 × 7 piksela Landsat snimka (30 m). Prosjek 49 piksela smanjuje šum pojedinačnih piksela, a veličina odgovara gradskom bloku.</p>
    <h4>Pragovi u pravilima</h4>
    <ul><li><b>Temperatura:</b> ${esc(o.temperatura)}</li><li><b>Vegetacija:</b> ${esc(o.ndvi)}</li><li><b>Izgrađenost:</b> ${esc(o.zgrade)}</li></ul>
    <h4>Zaključivanje</h4>
    <p>${brojPravila} pravila klasifikacije i ${brojRizik} pravila dnevnog rizika u obliku AKO–ONDA. Mehanizam ulančavanja unaprijed primjenjuje pravila dok se ne može izvesti nova činjenica; kad više pravila zaključuje istu stvar, važi ono koje je prvo po redoslijedu.</p>
    <h4>Privatnost</h4>
    <p>Vaša lokacija se koristi samo u pregledniku, za polazište rute i najbliže parkove. Ne šalje se nigdje i ne čuva se. Aplikacija nema naloge, kolačiće ni praćenje.</p>
    <h4>Ograničenja</h4>
    <ul>
      <li>Mjeri se temperatura <em>površine</em> (asfalt, krovovi, zemlja) oko 10:30 h, a ne temperatura vazduha. Dnevni rizik je kombinuje sa prognozom temperature vazduha.</li>
      <li>Landsat ne snima noću, a toplotno ostrvo je najizraženije noću. Zone koje se danju najviše zagrijavaju (asfalt, beton, gusta gradnja) su i one koje noću najsporije otpuštaju toplotu, pa dnevna slika pokazuje gdje je problem, ali ne i koliko je noću toplo.</li>
      <li>Izgrađenost je broj zgrada iz OpenStreetMap-a, a ne njihova površina; OSM podaci za Podgoricu nisu potpuni.</li>
      <li>Naselja nemaju zvanične granice: zone su pridružene najbližoj tački naselja.</li>
      <li>${mrezaUlica ? "Pješačka ruta ide ulicama i stazama iz OpenStreetMap-a; vrućina dionice uzima se iz zone od 210 m kroz koju prolazi, pa hladovina pojedinačnog drveta nije uključena." : "Pješačka ruta prolazi kroz zone od 210 m i pokazuje pravac, a ne tačan put ulicama."}</li>
      <li>Klizač godina poredi ljeta relativno (zona u odnosu na ostatak grada, standardizovano po ljetu), pa pokazuje gdje se grad zagrijava više nego ranije. Podaci o zgradama su samo trenutni (OpenStreetMap), pa se uzrok promjene (nova gradnja, asfalt, uklonjeno zelenilo) procjenjuje iz promjene NDVI-ja i treba ga provjeriti na terenu.</li>
      <li>Scenario ozelenjavanja koristi korelaciju između zona, a ne mjerenje prije i poslije, pa je samo procjena.</li>
      <li>${imaProvjeru() ? `Serija je provjerena nezavisnim podatkom (temperatura vazduha iz arhive Open-Meteo, ${provjera.broj_snimaka} datuma, r = ${zarez(provjera.r_vazduh, 2)}), ali ne i terenskim mjerenjem temperature površine u pojedinim zonama.` : "Rezultati još nisu upoređeni sa nezavisnim mjerenjima temperature (skripta obrada/provjera.py)."}</li>
    </ul>`;
}

// ---------------------------------------------------------------- kontrole
function napraviKontrole() {
  napuniIzbornike();

  const izbor = document.getElementById("datum");
  izbor.innerHTML = (serija.tipicno ? `<option value="${serija.tipicno.indeks}">Tipičan ljetni dan (medijan ${serija.tipicno.broj} snimaka)</option>` : "") +
    (serija.ljeta || []).slice().reverse().map((l) => `<option value="${l.indeks}">Ljeto ${l.god} (medijan ${l.broj} snimaka)</option>`).join("") +
    serija.datumi.map((d, i) => `<option value="${i}">${formatDatum(d)}</option>`).reverse().join("");
  izbor.value = stanje.datumIndeks;
  izbor.addEventListener("change", () => izaberiDatum(Number(izbor.value)));
  napraviKlizacGodina();

  const prekidac = (id, sloj) => document.getElementById(id).addEventListener("change", (e) =>
    e.target.checked ? sloj.addTo(mapa) : mapa.removeLayer(sloj));
  document.getElementById("sloj-toplota").addEventListener("change", osvjeziToplotniSloj);
  prekidac("sloj-zelenilo", slojZelenila);
  prekidac("sloj-naselja", slojNaselja);
  if (slojNaziva) prekidac("sloj-nazivi", slojNaziva);

  const simUkljuci = document.getElementById("sim-ukljuci");
  const simTemp = document.getElementById("sim-temp");
  simUkljuci.addEventListener("change", () => {
    stanje.simulacija = simUkljuci.checked;
    simTemp.disabled = !simUkljuci.checked;
    osvjeziPrognozu();
    osvjezi();
  });
  simTemp.addEventListener("input", () => {
    stanje.simTemp = Number(simTemp.value);
    document.getElementById("sim-vrijednost").textContent = simTemp.value;
    osvjezi();
  });

  popuniMetodologiju();
  prikaziStatusSistema();

  // urbanisti: podkartice i scenario
  document.querySelectorAll(".podkartice button").forEach((b) => b.addEventListener("click", () => promijeniPodkarticu(b.dataset.pod)));
  document.getElementById("sc-ndvi").addEventListener("input", () => (stanje.scenario ? izracunajScenario() : osvjeziScenarioPanel()));
  document.getElementById("sc-radijus").addEventListener("change", izracunajScenario);
  document.getElementById("sc-hladjenje").addEventListener("change", izracunajScenario);
  document.getElementById("sc-ponisti").addEventListener("click", ponistiScenario);
  osvjeziHladnaMjesta();
}

function izaberiDatum(i) {
  stanje.datumIndeks = i;
  document.getElementById("datum").value = i;
  osvjeziKlizacGodina();
  osvjezi();
}

// ---------------------------------------------------------------- klizac godina (urbanisti): kako se toplota mijenjala
function napraviKlizacGodina() {
  const lj = serija.ljeta || [], blok = document.getElementById("godine-blok");
  if (lj.length < 2) return;
  blok.hidden = false;
  const k = document.getElementById("godina");
  k.max = lj.length - 1;
  // oznake godina: kad ih je mnogo, svaka druga (prva i zadnja uvijek)
  document.getElementById("godine-oznake").innerHTML = lj.map((l, i) =>
    `<span>${lj.length <= 8 || i % 2 === 0 || i === lj.length - 1 ? l.god : ""}</span>`).join("");
  k.addEventListener("input", () => izaberiDatum(lj[Number(k.value)].indeks));
  const imaIzgradnju = !!lj[0].izgr && lj.length >= 4;   // samo kad postoje ljeta od 2013 (ljeta.json)
  document.querySelector('[data-rezim="izgradnja"]').hidden = !imaIzgradnju;
  document.querySelector('[data-rezim="promjena"]').title = `Promjena u odnosu na ${serija.ljetaOsnova.opis}`;
  document.querySelectorAll("[data-rezim]").forEach((d) => d.addEventListener("click", () => {
    stanje.promjena = d.dataset.rezim === "promjena";
    stanje.izgradnja = d.dataset.rezim === "izgradnja";
    document.querySelectorAll("[data-rezim]").forEach((x) => x.classList.toggle("aktivno", x === d));
    if ((stanje.promjena || stanje.izgradnja) && !ljetoZaIndeks(stanje.datumIndeks)) izaberiDatum(lj.at(-1).indeks);
    else { osvjeziKlizacGodina(); osvjezi(); }
  }));
  let tajmer = null;
  const pusti = document.getElementById("godina-pusti");
  pusti.addEventListener("click", () => {
    if (tajmer) { clearInterval(tajmer); tajmer = null; pusti.textContent = "▶"; pusti.setAttribute("aria-label", "Pusti kroz godine"); return; }
    pusti.textContent = "❚❚"; pusti.setAttribute("aria-label", "Zaustavi");
    let i = ljetoZaIndeks(stanje.datumIndeks) ? lj.findIndex((l) => l.indeks === stanje.datumIndeks) : -1;
    const korak = () => {
      i = (i + 1) % lj.length;
      izaberiDatum(lj[i].indeks);
    };
    korak();
    tajmer = setInterval(korak, 1400);
  });
  osvjeziKlizacGodina();
}

function osvjeziKlizacGodina() {
  const lj = serija.ljeta || [], blok = document.getElementById("godine-blok");
  if (!blok || blok.hidden) return;
  const i = lj.findIndex((l) => l.indeks === stanje.datumIndeks);
  const k = document.getElementById("godina");
  k.classList.toggle("neaktivan", i < 0);
  if (i >= 0) k.value = i;
  document.getElementById("godina-oznaka").textContent = i >= 0 ? lj[i].god : "—";
  const info = document.getElementById("godine-info"), o = serija.ljetaOsnova;
  if (i < 0) { info.innerHTML = "Pomjerite klizač da vidite pojedinačna ljeta."; document.getElementById("lista-promjena").innerHTML = ""; return; }
  if (stanje.izgradnja) {
    const a = ljetaPodaci && ljetaPodaci.analiza;
    const zn = (x, d) => `${x > 0 ? "+" : ""}${zarez(x, d)}`;
    info.innerHTML = i < o.broj ? `Izaberite ljeto poslije ${o.opis} da vidite promjenu zelenila.`
      : `Smeđe: zona je u ${lj[i].god}. imala manje zelenila nego ${o.opis}. (zelena površina zamijenjena betonom, asfaltom ili krovovima, ili krčenje); zeleno: više zelenila. Pustite ▶ da vidite kako se grad mijenjao.`;
    if (a && a.gubitak_dT !== undefined)
      info.innerHTML += `<span class="analiza-gradnje"><b>Gradnja i toplota ${a.od} → ${a.do}:</b> zone koje su izgubile zelenilo (${a.gubitak_zona} zona) zagrijale su se u prosjeku <b>${zn(a.gubitak_dT, 1)} °C</b> u odnosu na ostatak grada, a zone gdje se zelenilo nije mijenjalo ${zn(a.stabilno_dT, 1)} °C. Pad NDVI-ja za 0,1 ≈ <b>${zn(a.nagib_01, 1)} °C</b> (korelacija r = ${zarez(a.r, 2)}).</span>`;
  } else if (stanje.promjena) {
    info.innerHTML = i < o.broj ? `Izaberite ljeto poslije ${o.opis} da vidite promjenu.`
      : `Crveno: zona se ${lj[i].god}. zagrijava više u odnosu na ostatak grada nego ${o.opis}. (prosjek), plavo: manje. Uticaj vremena je uklonjen: svako ljeto je standardizovano (prosjek i rasipanje temperatura grada tog ljeta).`;
  } else {
    info.innerHTML = `Ljeto ${lj[i].god}: medijan ${lj[i].broj} snimaka; prosjek izgrađenih zona ${zarez(lj[i].prosjek, 1)} °C.`;
  }
  napraviListuPromjena(i);
}

// liste uz klizac: najvise zatoplile zone (promjena) ili najvise nove gradnje (izgradnja)
function napraviListuPromjena(i) {
  const el = document.getElementById("lista-promjena"), lj = serija.ljeta, o = serija.ljetaOsnova;
  if (!(stanje.promjena || stanje.izgradnja) || i < o.broj) { el.innerHTML = ""; return; }
  const prvi = lj[0], sad = lj[i], ndviA = serija.ndvi[prvi.indeks], ndviB = serija.ndvi[sad.indeks];
  const kandidati = [];
  zone.features.forEach((f) => {
    const d = promjenaZaLjeto(sad, f.id);
    // samo gradski dio: zone sa zgradama unutar naselja (polja na periferiji mijenjaju se zbog zetve, ne gradnje)
    if (d === null || f.properties.zgrade < baza.pragovi.zgrade_niska || naseljeZa(f.id) == null) return;
    kandidati.push({ f, d, dz: promjenaZelenila(sad, f.id), dn: ndviB[f.id] - ndviA[f.id] });
  });
  const poGradnji = stanje.izgradnja;
  // gradnja: zone koje su izgubile zelenilo (NDVI -0,05 ili vise), poredane po zagrijavanju
  const lista = poGradnji ? kandidati.filter((k) => k.dz !== null && k.dz <= -0.05).sort((x, y) => y.d - x.d) : kandidati.sort((x, y) => y.d - x.d);
  const naslov = poGradnji ? `Izgubile zelenilo i najviše se zagrijale ${o.opis} → ${sad.god}` : `Najviše zatoplile zone ${o.opis} → ${sad.god}`;
  el.innerHTML = `<span class="naslov-liste">${naslov}</span>` + lista.slice(0, 6).map(({ f, d, dz, dn }) => {
    const ni = naseljeZa(f.id), n = ni === null || ni === undefined ? "van naselja" : naselja[ni].naziv;
    const opis = poGradnji && dz !== null
      ? `zelenilo (NDVI) ${zarez(dz, 2)} · toplota ${d >= 0 ? "+" : ""}${zarez(d, 1)} °C u odnosu na grad`
      : `NDVI ${zarez(ndviA[f.id], 2)} → ${zarez(ndviB[f.id], 2)} · ${dn <= -0.05 ? "manje zelenila: moguća nova gradnja ili uklonjeno rastinje" : "zelenilo slično: moguć novi krov, asfalt ili parking"}`;
    const glavno = `${d >= 0 ? "+" : ""}${zarez(d, 1)} °C`;
    return `<li><button type="button" data-zona="${f.id}">
      <span class="vrijednost${poGradnji ? " gradnja" : ""}">${glavno}</span>
      <span><b>${esc(n)}</b>, zona ${f.id}<br><small>${opis}</small></span></button></li>`;
  }).join("");
  el.querySelectorAll("button[data-zona]").forEach((b) => b.addEventListener("click", () => {
    const f = zone.features[Number(b.dataset.zona)];
    const c = L.geoJSON(f).getBounds().getCenter();
    mapa.setView(c, 16);
    prikaziPopupZone(f, c);
  }));
}

function legenda(naslov, boje) {
  return `<b>${naslov}:</b>` +
    Object.entries(boje).map(([ime, boja]) => `<span><i style="background:${boja}"></i>${ime}</span>`).join("");
}

function osvjeziLegendu() {
  const el = legendaKontrola.getContainer();
  const rizik = prikaziRizikDanas();
  const ljetoGradjanima = stanje.sekcija === "gradjani" && !rizik;
  const ljPromjena = stanje.sekcija === "urbanisti" && stanje.promjena && ljetoZaIndeks(stanje.datumIndeks);
  const ljIzgr = stanje.sekcija === "urbanisti" && stanje.izgradnja && ljetoZaIndeks(stanje.datumIndeks);
  let html = ljIzgr ? legenda(`Zelenilo (NDVI) ${serija.ljetaOsnova.opis} → ${ljIzgr.god}`, BOJE_IZGRADNJE)
    : ljPromjena ? legenda(`Promjena relativne toplote ${serija.ljetaOsnova.opis} → ${ljPromjena.god}`, BOJE_PROMJENE)
    : rizik ? legenda(stanje.simulacija ? `Toplotni rizik, simulirani dan ${stanje.simTemp}\u00a0°C` : "Toplotni rizik danas", BOJE_RIZIKA)
    : legenda(ljetoGradjanima ? "Tipičan ljetni dan" : "Toplotno opterećenje", BOJE_OPTERECENJA);
  if (stanje.sekcija === "gradjani" && (stanje.ruta.od || stanje.ruta.do))
    html += `<span><i class="linija"></i>najhladnija</span><span><i class="linija kratka"></i>najkraća</span>`;
  if (ljetoGradjanima) {
    const t = aktuelniMaksimum();
    html += `<div class="legenda-napomena">Nije trenutno stanje: ovako se grad zagrijava ljeti${t !== null ? ` · danas najviše ${Math.round(t)}\u00a0°C, bez toplotnog rizika` : ""}.
      <button type="button" id="legenda-vreo-dan">Prikaži vreo dan</button></div>`;
  }
  el.innerHTML = html;
  const dugme = el.querySelector("#legenda-vreo-dan");
  if (dugme) {
    dugme.addEventListener("click", (e) => {
      e.stopPropagation();
      const sim = document.getElementById("sim-ukljuci");
      document.getElementById("napredno").open = true;
      sim.checked = true;
      sim.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  if (stanje.sekcija === "gradjani") {
    const info = document.getElementById("rizik-info");
    const t = aktuelniMaksimum();
    info.textContent = rizik ? `Mapa prikazuje toplotni rizik za ${opisDana()}.`
      : t !== null ? `Za ${opisDana()} nema toplotnog rizika (ispod ${pragRizika()} °C), pa mapa prikazuje tipičan ljetni dan: gdje se grad najviše zagrijava. Za mapu rizika uključite „Simuliraj vreo dan“.`
      : "";
    info.hidden = !info.textContent;
  }
}

// ---------------------------------------------------------------- prognoza (Open-Meteo)
async function ucitajPrognozu() {
  const polje = document.getElementById("vrijeme-sada");
  try {
    const p = await ucitajJSON(OPEN_METEO);
    stanje.prognoza = p.daily.time.map((datum, i) => ({
      datum, tmax: p.daily.temperature_2m_max[i], tmin: p.daily.temperature_2m_min[i],
    }));
    if (p.hourly) stanje.satno = { vrijeme: p.hourly.time, temp: p.hourly.temperature_2m };
    polje.innerHTML = `<span class="velika">${Math.round(p.current.temperature_2m)} °C</span>
      vlažnost ${p.current.relative_humidity_2m} %`;
  } catch (e) {
    polje.textContent = "Prognoza trenutno nije dostupna.";
    polje.classList.add("poruka");
    document.getElementById("napredno").open = true;
  }
  osvjeziPrognozu();
  osvjezi();
}

function osvjeziPrognozu() {
  const kontejner = document.getElementById("prognoza");
  osvjeziNajboljeVrijeme();
  if (!stanje.prognoza) { kontejner.innerHTML = ""; return; }
  const dani = ["ned", "pon", "uto", "sri", "čet", "pet", "sub"];
  kontejner.innerHTML = stanje.prognoza.map((d, i) => {
    const naziv = i === 0 ? "danas" : dani[new Date(d.datum + "T12:00").getDay()];
    const izabran = !stanje.simulacija && i === stanje.danIndeks ? " izabran" : "";
    return `<button type="button" class="dan${izabran}" data-i="${i}">${naziv}<strong>${Math.round(d.tmax)}°</strong>${Math.round(d.tmin)}°</button>`;
  }).join("");
  kontejner.querySelectorAll(".dan").forEach((b) =>
    b.addEventListener("click", () => {
      stanje.danIndeks = Number(b.dataset.i);
      stanje.simulacija = false;
      document.getElementById("sim-ukljuci").checked = false;
      document.getElementById("sim-temp").disabled = true;
      osvjeziPrognozu();
      osvjezi();
    })
  );
}

// ---------------------------------------------------------------- grafikoni (urbanisti)
function udjeli(datumIndeks) {
  const broj = [0, 0, 0];
  serija.klasa[datumIndeks].forEach((k) => k !== null && broj[k]++);
  const ukupno = broj.reduce((a, b) => a + b, 0) || 1;
  return broj.map((b) => Math.round((b / ukupno) * 1000) / 10);
}

function prosjecnaTemperaturaGrada(datumIndeks) {
  // prosjek za izgradjene zone (8 ili vise zgrada) - "grad", bez okolnih brda
  let suma = 0, n = 0;
  zone.features.forEach((f) => {
    const t = serija.temp[datumIndeks][f.id];
    if (t !== null && f.properties.zgrade >= 8) { suma += t; n++; }
  });
  return n ? Math.round((suma / n) * 10) / 10 : null;
}

function napraviGrafikone() {
  const css = getComputedStyle(document.body);
  const tekst = css.color;
  Chart.defaults.font.family = "Overpass, system-ui, sans-serif";
  Chart.defaults.color = tekst;
  Chart.defaults.borderColor = css.getPropertyValue("--linija").trim() || "#ddd";

  grafUdio = new Chart(document.getElementById("graf-udio"), {
    type: "bar",
    data: {
      labels: KLASE,
      datasets: [{ data: udjeli(stanje.datumIndeks), backgroundColor: KLASE.map((k) => BOJE_OPTERECENJA[k]), borderRadius: 4 }],
    },
    options: {
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.raw} % zona` } } },
      scales: { y: { beginAtZero: true, ticks: { callback: (v) => v + " %" } }, x: { grid: { display: false } } },
    },
  });

  napraviGrafikonProvjere();
  napraviGrafikonKlime();

  if (serija.datumi.length < 2) {   // grafikon kroz vrijeme ima smisla tek sa bar dva snimka
    document.getElementById("graf-serija").hidden = true;
    document.getElementById("serija-napomena").textContent =
      "Grafikon promjene kroz vrijeme pojavljuje se kad budu obrađena bar dva satelitska snimka (sada je obrađen jedan). Novi snimci se dodaju pokretanjem obrade.";
    return;
  }
  // kontinuirani podaci: jedna tacka po ljetu (prosjek snimaka jun-avgust te godine)
  const poGodini = {};
  serija.datumi.forEach((d, i) => {
    const m = Number(d.slice(5, 7));
    if (m < 6 || m > 8) return;
    (poGodini[d.slice(0, 4)] ||= []).push(i);
  });
  const godine = Object.keys(poGodini).sort();
  const prosjek = (niz) => Math.round((niz.reduce((x, y) => x + y, 0) / niz.length) * 10) / 10;
  const tempGodine = godine.map((g) => prosjek(poGodini[g].map(prosjecnaTemperaturaGrada)));
  const visokoGodine = godine.map((g) => prosjek(poGodini[g].map((i) => udjeli(i)[2])));
  grafSerija = new Chart(document.getElementById("graf-serija"), {
    type: "bar",
    data: {
      labels: godine.map((g) => `${g} (${poGodini[g].length})`),
      datasets: [
        { type: "bar", label: "Ø temp. površine, ljeto (°C)", data: tempGodine, backgroundColor: "#e8746d", yAxisID: "y", order: 2 },
        { type: "line", label: "Zone visokog opterećenja (%)", data: visokoGodine, borderColor: tekst, backgroundColor: tekst, yAxisID: "y2", tension: 0.25, pointRadius: 4, order: 1 },
      ],
    },
    options: {
      plugins: { legend: { labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: { callbacks: { label: (c) => c.datasetIndex ? `${zarez(c.raw, 1)} % zona` : `${zarez(c.raw, 1)} °C` } } },
      scales: {
        y: { position: "left", min: Math.floor(Math.min(...tempGodine) - 3), title: { display: true, text: "°C" } },
        y2: { position: "right", beginAtZero: true, grid: { display: false }, title: { display: true, text: "%" } },
        x: { grid: { display: false }, ticks: { font: { size: 10 } } },
      },
    },
  });
  document.getElementById("serija-napomena").textContent =
    `${serija.datumi.length} vedrih snimaka od ${formatDatum(serija.datumi[0])} do ${formatDatum(serija.datumi.at(-1))} ` +
    `Svaki stubac je prosjek ljetnih snimaka (jun–avgust) te godine; u zagradi je broj snimaka. Pojedinačni snimak se bira iznad, u izborniku datuma.`;
}

// provjera: da li prosjecna temperatura povrsine grada prati izmjerenu temperaturu vazduha istih dana
const imaProvjeru = () => !!(provjera && provjera.parovi && provjera.parovi.length >= 5 && typeof provjera.r_vazduh === "number");

function napraviGrafikonProvjere() {
  if (!imaProvjeru()) return;
  document.getElementById("provjera-blok").hidden = false;
  const tekst = getComputedStyle(document.documentElement).getPropertyValue("--tekst").trim() || "#13242e";
  const izbaceni = new Set(provjera.iskljuceni || []);
  const tacke = provjera.parovi.filter(([d]) => !izbaceni.has(d)).map(([d, lst, vaz]) => ({ x: vaz, y: lst, d }));
  const losi = provjera.parovi.filter(([d]) => izbaceni.has(d)).map(([d, lst, vaz]) => ({ x: vaz, y: lst, d, los: true }));
  const xs = tacke.map((t) => t.x), x0 = Math.min(...xs), x1 = Math.max(...xs);
  new Chart(document.getElementById("graf-provjera"), {
    type: "scatter",
    data: {
      datasets: [
        { label: "Snimak", data: tacke, backgroundColor: "rgba(215,55,47,.55)", pointRadius: 3.5 },
        { label: "Izbačen", data: losi, backgroundColor: "transparent", borderColor: "#7a8a92", borderWidth: 1.5, pointRadius: 5, pointStyle: "crossRot" },
        { label: "Linearni trend", type: "line", data: [{ x: x0, y: provjera.nagib * x0 + provjera.odsjecak }, { x: x1, y: provjera.nagib * x1 + provjera.odsjecak }],
          borderColor: tekst, borderWidth: 1.5, pointRadius: 0 },
      ],
    },
    options: {
      plugins: { legend: { display: false },
        tooltip: { callbacks: { label: (c) => c.raw.d ? `${formatDatum(c.raw.d)}: vazduh ${zarez(c.raw.x, 1)} °C, površina ${zarez(c.raw.y, 1)} °C${c.raw.los ? " (izbačen: oblaci ili izmaglica)" : ""}` : "" } } },
      scales: {
        x: { title: { display: true, text: "Temperatura vazduha u vrijeme snimka (°C)" } },
        y: { title: { display: true, text: "Ø temp. površine grada (°C)" } },
      },
    },
  });
  const r = provjera.r_vazduh, jacina = r >= 0.8 ? "jaka" : r >= 0.6 ? "umjerena" : "slaba";
  document.getElementById("provjera-tekst").textContent =
    `Svaka tačka je jedan satelitski snimak (${provjera.broj_snimaka}). Korelacija sa temperaturom vazduha iz nezavisnog izvora je ${jacina}: r = ${zarez(r, 2)} ` +
    `(sa maksimumom dana r = ${zarez(provjera.r_maksimum, 2)}). Kad je vazduh topliji 1 °C, površina grada je toplija oko ${zarez(provjera.nagib, 1)} °C; ` +
    `površina je u prosjeku ${zarez(provjera.razlika_prosjek, 1)} °C toplija od vazduha. Izvor: ${provjera.izvor}.` +
    (losi.length ? ` Snimci označeni sa × su izbačeni kontrolom kvaliteta (površina manje od ${zarez(provjera.prag_kontrole, 0)} °C toplija od vazduha).` : "");
  napraviGrafikonViska();
}

// toplotni visak grada po ljetima: temperatura povrsine minus temperatura vazduha istog dana.
// Oduzimanjem vazduha uklanja se uticaj vremena, pa ostaje koliko sam grad dodaje toplote.
function napraviGrafikonViska() {
  const v = provjera.visak_po_godini;
  if (!v || v.length < 2) return;
  document.getElementById("visak-blok").hidden = false;
  new Chart(document.getElementById("graf-visak"), {
    type: "bar",
    data: { labels: v.map(([g, n]) => `${g} (${n})`), datasets: [{ data: v.map((x) => x[2]), backgroundColor: "#ef8a2b", borderRadius: 4 }] },
    options: {
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `grad topliji od vazduha ${zarez(c.raw, 1)} °C (± ${zarez(v[c.dataIndex][3], 1)})` } } },
      scales: { y: { beginAtZero: true, title: { display: true, text: "°C iznad vazduha" } }, x: { grid: { display: false }, ticks: { font: { size: 10 } } } },
    },
  });
  const t = provjera.trend_visak, se = provjera.trend_greska;
  // trend je "jasan" tek kad je nagib bar dva puta veci od svoje standardne greske
  const opis = t === null || se === null || se === undefined ? "" : Math.abs(t) < 2 * se
    ? `Za ${v.length} ljeta nema statistički jasnog trenda (${t > 0 ? "+" : ""}${zarez(t, 2)} ± ${zarez(se, 2)} °C godišnje). Razlike u grafiku „Ljeta kroz godine“ dolaze uglavnom od vremena, a ne od promjena u gradu.`
    : `Trend: ${t > 0 ? "+" : ""}${zarez(t, 2)} ± ${zarez(se, 2)} °C godišnje, tj. grad ${t > 0 ? "dodaje sve više" : "dodaje sve manje"} toplote u odnosu na vazduh.`;
  document.getElementById("visak-tekst").textContent =
    `Koliko je površina grada (izgrađene zone) toplija od vazduha istog dana, prosjek ljetnih snimaka po godini; u zagradi je broj snimaka. ${opis}`;
}

// ---------------------------------------------------------------- sekcije
let aplikacijaSpremna = false;

async function prikaziSekciju() {
  const hash = location.hash.slice(1);
  const sekcija = ["gradjani", "urbanisti"].includes(hash) ? hash : null;
  document.getElementById("pocetna").hidden = sekcija !== null;
  document.getElementById("aplikacija").hidden = sekcija === null;
  document.querySelectorAll(".sekcije a").forEach((a) => {
    const aktivna = a.dataset.sekcija === sekcija;
    a.classList.toggle("aktivno", aktivna);
    if (aktivna) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  if (!sekcija) { stanje.sekcija = null; return; }

  await podaciSpremni;
  stanje.sekcija = sekcija;
  document.getElementById("panel-gradjani").hidden = sekcija !== "gradjani";
  document.getElementById("panel-urbanisti").hidden = sekcija !== "urbanisti";
  if (!aplikacijaSpremna) {
    aplikacijaSpremna = true;
    napraviMapu();
    napraviKontrole();
    ucitajPrognozu(); // ne cekamo - mapa radi i ako API nije dostupan
  }
  if (sekcija === "urbanisti" && !grafUdio) napraviGrafikone();
  document.getElementById("mapa-poruka").hidden = true;
  mapa.closePopup();
  // urbanista uvijek pocinje od pregleda cijelog grada
  if (sekcija === "urbanisti" && stanje.prethodna === "gradjani") pocetniPrikaz();
  stanje.prethodna = sekcija;
  if (!stanje.podlogaRucno) postaviPodlogu(PODRAZUMIJEVANA_PODLOGA[sekcija], false);

  // ruta i biranje tacke pripadaju samo gradjanima
  const gradjani = sekcija === "gradjani";
  slojRute[gradjani ? "addTo" : "remove"](mapa);
  slojScenarija[gradjani ? "remove" : "addTo"](mapa);
  stanje.cekaKlik = null;
  document.getElementById("mapa").classList.toggle("biranje", !gradjani && stanje.podkartica === "scenario");
  mapa.invalidateSize();
  prilagodiGraniceZuma();
  osvjezi();
}

// ---------------------------------------------------------------- osvjezavanje prikaza
function osvjezi() {
  if (!mapa) return;
  osvjeziToplotniSloj();
  osvjeziLegendu();
  if (grafUdio) {
    grafUdio.data.datasets[0].data = udjeli(stanje.datumIndeks);
    grafUdio.update();
    if (grafSerija) grafSerija.update();
  }
  if (stanje.sekcija === "gradjani" && stanje.ruta.od && stanje.ruta.do) izracunajRutu(false);
  if (stanje.sekcija === "urbanisti" && stanje.scenario) izracunajScenario();
  osvjeziUrbanistickeAnalize();
  mapa.closePopup();
}

window.addEventListener("hashchange", () => prikaziSekciju().catch(prikaziGresku));
prikaziSekciju().catch(prikaziGresku);

function prikaziGresku(e) {
  document.getElementById("pocetna").hidden = false;
  document.querySelector(".pocetna-uvod").textContent =
    "Greška pri učitavanju podataka. Aplikaciju treba otvoriti preko web servera (vidi README). " + e.message;
}
