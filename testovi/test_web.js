// UrbanCool Podgorica - automatski testovi koda u pretrazivacu (zakljucivanje.js, ruta.js)
// Pokretanje iz foldera projekta:  node testovi/test_web.js
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");

const WEB = path.join(__dirname, "..", "web");
const kontekst = {};
vm.createContext(kontekst);
for (const f of ["zakljucivanje.js", "ruta.js"])
  vm.runInContext(fs.readFileSync(path.join(WEB, f), "utf8"), kontekst); // funkcije postaju globalne u kontekstu
const { zakljuci, dijkstra, napraviMrezuZona, opisRute } = kontekst;
const baza = JSON.parse(fs.readFileSync(path.join(WEB, "podaci", "baza_znanja.json"), "utf8"));

let prosli = 0, pali = 0;
function test(naziv, fn) {
  try { fn(); prosli++; console.log("  ok   " + naziv); }
  catch (e) { pali++; console.log("  PAO  " + naziv + "\n       " + e.message); }
}

console.log("Ekspertni sistem (JavaScript)");
const P = baza.pragovi;
test("vruća izgrađena zona bez zelenila je visoko opterećena", () => {
  const { cinjenice, primijenjena } = zakljuci(baza, "klasifikacija", { temperatura: P.temp_visoka + 2, ndvi: 0.1, zgrade: 40 });
  assert.strictEqual(cinjenice.opterecenje, "visoko");
  assert.strictEqual(primijenjena.map((p) => p.id).join(","), "P1,P4,P7,P10,P17");
});
test("rizik: 38 °C i visoko opterećenje = vrlo visok", () => {
  assert.strictEqual(zakljuci(baza, "dnevni_rizik", { tmax: 38, opterecenje: "visoko" }).cinjenice.rizik, "vrlo visok");
});

console.log("Ista pravila u Pythonu i JavaScriptu");
test("klase iz obrade (Python) = klase koje izvodi pretraživač (JS), najnoviji snimak", () => {
  const serija = JSON.parse(fs.readFileSync(path.join(WEB, "podaci", "serija.json"), "utf8"));
  const zone = JSON.parse(fs.readFileSync(path.join(WEB, "podaci", "zone.geojson"), "utf8")).features;
  const KOD = { nisko: 0, srednje: 1, visoko: 2 }, i = serija.datumi.length - 1;
  let provjereno = 0;
  for (let z = 0; z < zone.length; z++) {
    const t = serija.temp[i][z], v = serija.ndvi[i][z];
    if (t === null || v === null) continue;
    const o = zakljuci(baza, "klasifikacija", { temperatura: t, ndvi: v, zgrade: zone[z].properties.zgrade }).cinjenice.opterecenje;
    assert.strictEqual(KOD[o], serija.klasa[i][z], "zona " + z);
    provjereno++;
  }
  assert.ok(provjereno > 1000);
});

console.log("Pješačka ruta (Dijkstra)");
// mala mreza 3 x 5 zona; srednja kolona reda 1 je vruca
function mreza() {
  const features = [];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 5; k++) {
    const x = 19.25 + k * 0.0026, y = 42.44 - r * 0.0019;
    features.push({ id: features.length, properties: { r, k, zgrade: 5, zelenilo: 0 },
      geometry: { coordinates: [[[x, y], [x + 0.0026, y], [x + 0.0026, y - 0.0019], [x, y - 0.0019], [x, y]]] } });
  }
  return { features };
}
const m = napraviMrezuZona(mreza());
const klase = Array(15).fill(0);
const tezine = baza.ruta.tezine, naziv = ["nisko", "srednje", "visoko"];
test("najkraća ruta ide pravo", () => {
  klase[7] = 2;
  assert.strictEqual(dijkstra(m, 5, 9, klase, () => 1).join(","), "5,6,7,8,9");
});
test("najhladnija ruta zaobilazi vruću zonu", () => {
  const put = dijkstra(m, 5, 9, klase, (id) => tezine[naziv[klase[id]]]);
  assert.ok(!put.includes(7), "ruta prolazi kroz vrelu zonu: " + put);
  assert.strictEqual(put[0], 5); assert.strictEqual(put.at(-1), 9);
});
test("neprohodna zona (bez zgrada i zelenila) se ne koristi", () => {
  const g = mreza(); g.features[1].properties.zgrade = 0; g.features[6].properties.zgrade = 0; g.features[11].properties.zgrade = 0;
  assert.strictEqual(dijkstra(napraviMrezuZona(g), 0, 2, Array(15).fill(0), () => 1), null);
});
test("opis rute: dužina i vrijeme hoda", () => {
  const o = opisRute(m, [5, 6, 7, 8, 9], Array(15).fill(40), Array(15).fill(0));
  assert.ok(o.duzinaKm > 0.8 && o.duzinaKm < 0.9, "dužina " + o.duzinaKm);
  assert.strictEqual(o.minuta, Math.round(o.duzinaKm / 4.5 * 60));
});

console.log("Ruta po ulicama");
const { napraviMrezuUlica, najbliziCvor, dijkstraUlice, opisRuteUlice } = kontekst;
// dvije paralelne ulice izmedju A i B; gornja prolazi kroz vrelu zonu 7, donja (duza) kroz hladne
function ulice() {
  const c = (lat, lng) => [Math.round(lat * 1e5), Math.round(lng * 1e5)];
  const ulica = (tacke) => { const d = []; let pa = 0, pb = 0; for (const [lat, lng] of tacke) { const [a, b] = c(lat, lng); d.push(a - pa, b - pb); pa = a; pb = b; } return [3, -1, d]; };
  const y1 = m.centri[5][0], y2 = m.centri[10][0], x = (k) => m.centri[5 + k][1];
  return { ulice: [
    ulica([0, 1, 2, 3, 4].map((k) => [y1, x(k)])),
    ulica([[y1, x(0)], [y2, x(0)], [y2, x(2)], [y2, x(4)], [y1, x(4)]]),
  ] };
}
const g = napraviMrezuUlica(ulice(), m);
test("mreža ulica: raskrsnice su zajednički čvorovi", () => assert.strictEqual(g.glavni.length, 8));
test("najkraća ulicama ide pravo, najhladnija obilazi vrelu zonu", () => {
  const kl = Array(15).fill(0); kl[7] = 2;
  const a = najbliziCvor(g, m.centri[5]).id, b = najbliziCvor(g, m.centri[9]).id;
  const kratka = dijkstraUlice(g, a, b, () => 1), hladna = dijkstraUlice(g, a, b, (z) => tezine[naziv[kl[z]]]);
  assert.strictEqual(kratka.length, 5);
  const ok = opisRuteUlice(g, kratka, Array(15).fill(40), kl), oh = opisRuteUlice(g, hladna, Array(15).fill(40), kl);
  assert.ok(ok.udioVisoko > 0 && oh.udioVisoko === 0, `kratka ${ok.udioVisoko} %, hladna ${oh.udioVisoko} %`);
  assert.ok(oh.duzinaKm > ok.duzinaKm);
});

test("ruta preko stanice za vodu: stanica na pola puta, ne na početku", () => {
  const { pridruziStanice, rutaPrekoStanice } = kontekst;
  const sredina = m.centri[12], pocetak = m.centri[5];
  const st = pridruziStanice(g, [["Na početku", pocetak[0], pocetak[1], "market"], ["Na sredini", sredina[0], sredina[1], "voda"]]);
  const a = najbliziCvor(g, m.centri[5]).id, b = najbliziCvor(g, m.centri[9]).id;
  const r = rutaPrekoStanice(g, a, b, st, () => 1, 0.3, 0.7);
  assert.ok(r, "nema rute");
  assert.strictEqual(r.stanica.naziv, "Na sredini");
  assert.strictEqual(r.put[0], a); assert.strictEqual(r.put.at(-1), b);
  assert.ok(r.put.includes(r.stanica.cvor));
});

console.log(`\n${prosli} prošlo, ${pali} palo`);
process.exit(pali ? 1 : 0);
