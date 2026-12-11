// UrbanCool Podgorica - sloj naziva kao na Google mapama: ulice (linije i nazivi), vazni objekti i parkovi.
// Podaci: podaci/nazivi.json (iz OpenStreetMap-a, pravi ga obrada/nazivi.py).
// Crta se na dva platna: linije ulica ispod rute, nazivi iznad svega osim oznaka naselja.
// Nazivi se ne preklapaju: svaki zauzima pravougaonik, a sljedeci koji bi ga dodirnuo se preskace.

const BOJE_KATEGORIJA = {
  zdravlje: "#d93025", obrazovanje: "#7b5ea7", uprava: "#5f6368", vjera: "#80746a", kultura: "#12857a",
  kupovina: "#1a73e8", hotel: "#c2185b", hrana: "#e8710a", prevoz: "#1a73e8", ostalo: "#70757a", park: "#188038",
};

// klasa puta: 0 bulevar/magistrala, 1 glavna, 2 sabirna, 3 stambena, 4 pjesacka, 5 servisna
const ULICE_STIL = {
  sirina: [6, 5, 4, 2.8, 1.4, 1.6],    // pri zumu 16, u pikselima
  odZuma: [12, 12.5, 13, 14, 15, 15],  // od kog zuma se klasa crta
  nazivOdZuma: [14, 14.5, 14.5, 15, 15.5, 15.5],
  svijetla: { ispuna: ["#fde8a6", "#ffffff", "#ffffff", "#ffffff", "#ffffff", "#ffffff"], ivica: ["#e6b84f", "#cfc8bb", "#cfc8bb", "#d6d0c5", null, "#d6d0c5"], pjesacka: "#ffffff" },
  tamna: { ispuna: ["#6b5d3a", "#4a5562", "#4a5562", "#3d4650", "#56606b", "#3d4650"], ivica: ["#2a2417", "#1b2128", "#1b2128", "#1b2128", null, "#1b2128"], pjesacka: "#6b7580" },
};

const SlojNaziva = L.Layer.extend({
  initialize(podaci) {
    this.mjesta = (podaci.mjesta || []).map(([naziv, lat, lng, kat, vaznost]) => ({ naziv, lat, lng, kat, vaznost }))
      .sort((a, b) => a.vaznost - b.vaznost || (a.kat === "park") - (b.kat === "park"));
    const imena = podaci.imena_ulica || [];
    this.ulice = (podaci.ulice || []).map(([klasa, ni, d]) => {
      const tacke = [];
      let lat = 0, lng = 0, s = 90, j = -90, z = 180, i = -180;
      for (let k = 0; k < d.length; k += 2) {
        lat += d[k]; lng += d[k + 1];
        const t = [lat / 1e5, lng / 1e5];
        tacke.push(t);
        s = Math.min(s, t[0]); j = Math.max(j, t[0]); z = Math.min(z, t[1]); i = Math.max(i, t[1]);
      }
      return { klasa, naziv: ni >= 0 ? imena[ni] : null, tacke, granice: [s, z, j, i] };
    }).sort((a, b) => b.klasa - a.klasa); // sporedne prve, glavne preko njih
  },

  imaUlice() { return this.ulice.length > 0; },

  onAdd(mapa) {
    this._mapa = mapa;
    if (!mapa.getPane("ulice")) mapa.createPane("ulice").style.zIndex = 360;
    if (!mapa.getPane("nazivi")) mapa.createPane("nazivi").style.zIndex = 450;
    this._platnoUlica = L.DomUtil.create("canvas", "platno-naziva", mapa.getPane("ulice"));
    this._platnoNaziva = L.DomUtil.create("canvas", "platno-naziva", mapa.getPane("nazivi"));
    this._zakazi = () => { if (!this._okvir) this._okvir = requestAnimationFrame(() => { this._okvir = null; this._crtaj(); }); };
    this._sakrij = () => { this._platnoUlica.style.visibility = this._platnoNaziva.style.visibility = "hidden"; };
    mapa.on("moveend zoomend resize viewreset", this._zakazi, this);
    mapa.on("zoomstart", this._sakrij, this);
    this._crtaj();
  },

  onRemove(mapa) {
    mapa.off("moveend zoomend resize viewreset", this._zakazi, this);
    mapa.off("zoomstart", this._sakrij, this);
    this._platnoUlica.remove();
    this._platnoNaziva.remove();
  },

  osvjezi() { if (this._mapa) this._crtaj(); },

  // platno je za pola ekrana vece na svaku stranu: pri povlacenju mape se pomjera zajedno sa njom,
  // a ponovo se crta tek kad se povlacenje zavrsi (tako mapa ne koci)
  _pripremi(platno) {
    const m = this._mapa, v = m.getSize(), r = window.devicePixelRatio > 1 ? 1.5 : 1;
    const px = Math.round(v.x * 0.5), py = Math.round(v.y * 0.5), w = v.x + 2 * px, h = v.y + 2 * py;
    this._pomak = [px, py];
    platno.width = w * r; platno.height = h * r;
    platno.style.width = w + "px"; platno.style.height = h + "px";
    L.DomUtil.setPosition(platno, m.containerPointToLayerPoint([-px, -py]));
    platno.style.visibility = "visible";
    const c = platno.getContext("2d");
    c.setTransform(r, 0, 0, r, px * r, py * r);   // crta se u koordinatama ekrana mape
    c.clearRect(-px, -py, w, h);
    return c;
  },

  _crtaj() {
    const m = this._mapa;
    if (!m) return;
    const z = m.getZoom(), tamna = m.getContainer().classList.contains("tamna-podloga");
    const cu = this._pripremi(this._platnoUlica), cn = this._pripremi(this._platnoNaziva);
    const b = m.getBounds().pad(0.55), S = b.getSouth(), J = b.getNorth(), Z = b.getWest(), I = b.getEast();
    const vidljive = this.ulice.filter((u) => z >= ULICE_STIL.odZuma[u.klasa] && u.granice[0] < J && u.granice[2] > S && u.granice[1] < I && u.granice[3] > Z);
    const tacke = new Map(vidljive.map((u) => [u, u.tacke.map((t) => m.latLngToContainerPoint(t))]));

    this._crtajUlice(cu, vidljive, tacke, z, tamna);

    const zauzeto = this._zauzetaPodrucja();
    this._naziviUlica(cn, vidljive, tacke, z, tamna, zauzeto);
    this._naziviMjesta(cn, z, tamna, zauzeto);
  },

  _crtajUlice(c, ulice, tacke, z, tamna) {
    const stil = tamna ? ULICE_STIL.tamna : ULICE_STIL.svijetla, skala = Math.pow(2, z - 16);
    const sirina = (k) => Math.max(k >= 4 ? 0.8 : 1.1, ULICE_STIL.sirina[k] * skala * (k <= 1 ? 1.2 : 1));
    const putanja = (u) => {
      c.beginPath();
      tacke.get(u).forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    };
    c.lineCap = "round"; c.lineJoin = "round";
    // prvo ivice svih ulica, pa ispune - tako se raskrsnice lijepo spajaju
    for (const u of ulice) {
      const ivica = stil.ivica[u.klasa];
      if (!ivica) continue;
      putanja(u); c.strokeStyle = ivica; c.lineWidth = sirina(u.klasa) + 1.6; c.stroke();
    }
    for (const u of ulice) {
      putanja(u);
      c.lineWidth = sirina(u.klasa);
      if (u.klasa === 4) { c.setLineDash([3, 3]); c.strokeStyle = stil.pjesacka; c.stroke(); c.setLineDash([]); }
      else { c.strokeStyle = stil.ispuna[u.klasa]; c.stroke(); }
    }
  },

  // oznake naselja, kontrole i legenda mape su vec na ekranu - nazivi ih ne smiju prekrivati
  _zauzetaPodrucja() {
    const okvir = this._mapa.getContainer().getBoundingClientRect(), zauzeto = [];
    this._mapa.getContainer().querySelectorAll(".naselje span, .leaflet-control, .leaflet-tooltip, .mapa-poruka").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width && r.height && getComputedStyle(el).visibility !== "hidden")
        zauzeto.push([r.left - okvir.left - 4, r.top - okvir.top - 4, r.right - okvir.left + 4, r.bottom - okvir.top + 4]);
    });
    return zauzeto;
  },

  _slobodno(zauzeto, k) {
    const v = this._mapa.getSize(), [px, py] = this._pomak;
    if (k[0] < 2 - px || k[1] < 2 - py || k[2] > v.x + px - 2 || k[3] > v.y + py - 2) return false;
    return !zauzeto.some((o) => k[0] < o[2] && k[2] > o[0] && k[1] < o[3] && k[3] > o[1]);
  },

  _naziviUlica(c, ulice, tacke, z, tamna, zauzeto) {
    const kandidati = [];
    for (const u of ulice) {
      if (!u.naziv || z < ULICE_STIL.nazivOdZuma[u.klasa]) continue;
      // dijelovi ulice koji su skoro pravi (skretanje manje od 20 stepeni) - na njih staje tekst
      const p = tacke.get(u);
      let pocetak = 0, smjer = null;
      for (let i = 1; i <= p.length; i++) {
        const novi = i < p.length ? Math.atan2(p[i].y - p[i - 1].y, p[i].x - p[i - 1].x) : null;
        let razlika = novi === null || smjer === null ? 0 : Math.abs(novi - smjer);
        if (razlika > Math.PI) razlika = 2 * Math.PI - razlika;
        if (i === p.length || (smjer !== null && razlika > 0.35)) {
          const a = p[pocetak], e = p[i - 1], d = Math.hypot(e.x - a.x, e.y - a.y);
          if (d > 30) kandidati.push({ u, a, e, d });
          pocetak = i - 1;
        }
        if (novi !== null) smjer = novi;
      }
    }
    kandidati.sort((x, y) => x.u.klasa - y.u.klasa || y.d - x.d);

    const postavljeni = new Map();
    for (const { u, a, e, d } of kandidati) {
      const velicina = u.klasa <= 1 ? 12 : 11;
      c.font = `${u.klasa <= 1 ? 700 : 600} ${velicina}px Overpass, system-ui, sans-serif`;
      const sirina = c.measureText(u.naziv).width;
      if (sirina + 12 > d) continue;
      const sx = (a.x + e.x) / 2, sy = (a.y + e.y) / 2;
      const ranije = postavljeni.get(u.naziv) || [];
      if (ranije.some(([x, y]) => Math.hypot(x - sx, y - sy) < 260)) continue;
      let ugao = Math.atan2(e.y - a.y, e.x - a.x);
      if (ugao > Math.PI / 2) ugao -= Math.PI;
      if (ugao < -Math.PI / 2) ugao += Math.PI;
      const cos = Math.abs(Math.cos(ugao)), sin = Math.abs(Math.sin(ugao));
      const pw = (sirina * cos + velicina * sin) / 2 + 2, ph = (sirina * sin + velicina * cos) / 2 + 2;
      const kutija = [sx - pw, sy - ph, sx + pw, sy + ph];
      if (!this._slobodno(zauzeto, kutija)) continue;
      zauzeto.push(kutija);
      ranije.push([sx, sy]);
      postavljeni.set(u.naziv, ranije);
      c.save();
      c.translate(sx, sy); c.rotate(ugao);
      c.textAlign = "center"; c.textBaseline = "middle";
      c.lineWidth = 3.5; c.lineJoin = "round";
      c.strokeStyle = tamna ? "rgba(20,24,29,.92)" : "rgba(255,255,255,.95)";
      c.fillStyle = tamna ? "#e3e6ea" : "#3c4043";
      c.strokeText(u.naziv, 0, 1); c.fillText(u.naziv, 0, 1);
      c.restore();
    }
  },

  _naziviMjesta(c, z, tamna, zauzeto) {
    const m = this._mapa, v = m.getSize(), vec = new Map(); // isti naziv (npr. park iz vise dijelova) samo jednom u blizini
    for (const p of this.mjesta) {
      const park = p.kat === "park";
      const odZuma = park ? 14 : p.vaznost === 1 ? 14.5 : 15.5;
      if (z < odZuma) continue;
      const t = m.latLngToContainerPoint([p.lat, p.lng]);
      if (t.x < -v.x / 2 || t.y < -v.y / 2 || t.x > v.x * 1.5 || t.y > v.y * 1.5) continue;
      if ((vec.get(p.naziv) || []).some((q) => Math.hypot(q.x - t.x, q.y - t.y) < 300)) continue;
      const boja = BOJE_KATEGORIJA[p.kat] || BOJE_KATEGORIJA.ostalo;
      const velicina = park ? 12 : p.vaznost === 1 ? 12 : 11;
      c.font = `${park ? "italic 700" : 600} ${velicina}px Overpass, system-ui, sans-serif`;
      const tekst = p.naziv.length > 34 ? p.naziv.slice(0, 32) + "…" : p.naziv;
      const sirina = c.measureText(tekst).width;

      let kutija, tx, poravnanje;
      if (park) {
        kutija = [t.x - sirina / 2 - 2, t.y - velicina / 2 - 2, t.x + sirina / 2 + 2, t.y + velicina / 2 + 2];
        tx = t.x; poravnanje = "center";
        if (!this._slobodno(zauzeto, kutija)) continue;
      } else {
        // tekst desno od tacke, a ako tamo nema mjesta - lijevo
        const desno = [t.x - 7, t.y - 8, t.x + 10 + sirina, t.y + 8];
        const lijevo = [t.x - 10 - sirina, t.y - 8, t.x + 7, t.y + 8];
        if (this._slobodno(zauzeto, desno)) { kutija = desno; tx = t.x + 9; poravnanje = "left"; }
        else if (this._slobodno(zauzeto, lijevo)) { kutija = lijevo; tx = t.x - 9; poravnanje = "right"; }
        else continue;
      }
      zauzeto.push(kutija);
      vec.set(p.naziv, [...(vec.get(p.naziv) || []), t]);

      if (!park) {
        c.beginPath(); c.arc(t.x, t.y, 5, 0, 2 * Math.PI);
        c.fillStyle = boja; c.fill();
        c.lineWidth = 1.5; c.strokeStyle = tamna ? "#14181d" : "#ffffff"; c.stroke();
      }
      c.textAlign = poravnanje; c.textBaseline = "middle";
      c.lineWidth = 3.5; c.lineJoin = "round";
      c.strokeStyle = tamna ? "rgba(20,24,29,.92)" : "rgba(255,255,255,.95)";
      c.fillStyle = tamna ? (park ? "#7fd39b" : "#e3e6ea") : (park ? "#137333" : boja === BOJE_KATEGORIJA.ostalo ? "#3c4043" : boja);
      c.strokeText(tekst, tx, t.y + 1); c.fillText(tekst, tx, t.y + 1);
    }
  },
});
