// Seite 4: Jahreskurven – ein Wert, eine Kurve je Jahr, für einen Monat oder das ganze Jahr
'use strict';

const el = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const MODI = ['tag', 'kumuliert', 'monat'];
const MODUS_TEXT = { tag: 'Tageswerte', kumuliert: 'kumuliert', monat: 'Monatssummen' };

let feld = RCT.ENERGIE_FELDER.some((f) => f.key === RCT.param('feld')) ? RCT.param('feld') : 'generation';
let zeitraum = Math.min(12, Math.max(0, parseInt(RCT.param('zeitraum'), 10) || 0)); // 0 = ganzes Jahr
let modus = MODI.includes(RCT.param('modus')) ? RCT.param('modus') : 'tag';
const MITTEL = [0, 3, 7, 14, 28];
let mittel = MITTEL.includes(+RCT.param('mittel')) ? +RCT.param('mittel') : 0; // gleitender Durchschnitt in Tagen
const navDatum = RCT.param('datum') || RCT.iso(RCT.gestern());
const aus = RCT.ausgeblendetLaden('verlauf') || new Set();
let daten = null;
let anfrage = 0;
let chart = null;

const tageImMonat = (jahr, monat) => new Date(jahr, monat, 0).getDate();
const schaltjahr = (j) => tageImMonat(j, 2) === 29;
const feldInfo = () => RCT.ENERGIE_FELDER.find((f) => f.key === feld);

// Auswahllisten füllen
el('feld').innerHTML = RCT.ENERGIE_FELDER.map((f) => `<option value="${f.key}">${f.label}</option>`).join('');
el('zeitraum').innerHTML = '<option value="0">Ganzes Jahr</option>' +
  RCT.MONATE.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');

// Schlüssel "MM-TT" der x-Achse (Schaltjahr als Raster, damit der 29.02. Platz hat)
function schluessel() {
  if (zeitraum) {
    return Array.from({ length: tageImMonat(2024, zeitraum) }, (_, i) => `${pad(zeitraum)}-${pad(i + 1)}`);
  }
  const k = [];
  for (let m = 1; m <= 12; m++) for (let t = 1; t <= tageImMonat(2024, m); t++) k.push(`${pad(m)}-${pad(t)}`);
  return k;
}

// Gleitender Durchschnitt: Tag selbst und die n−1 Tage davor (auch aus dem
// Vormonat bzw. Vorjahr). Tage ohne Daten zählen nicht mit.
function gleitend(jahr, key, n) {
  if ((daten.jahre[jahr] || {})[key] == null) return null;
  const ende = new Date(+jahr, +key.slice(0, 2) - 1, +key.slice(3), 12);
  let summe = 0;
  let anzahl = 0;
  for (let i = 0; i < n; i++) {
    const d = RCT.plusTage(ende, -i);
    const v = (daten.jahre[String(d.getFullYear())] || {})[`${pad(d.getMonth() + 1)}-${pad(d.getDate())}`];
    if (v != null) { summe += v; anzahl++; }
  }
  return anzahl ? summe / anzahl : null;
}

// Werte eines Jahres passend zur Darstellung
function reihe(jahr, keys) {
  const werte = daten.jahre[jahr];
  if (modus === 'monat') {
    return RCT.MONATE.map((_, i) => {
      const mm = pad(i + 1);
      const v = Object.entries(werte).filter(([k, x]) => k.startsWith(mm) && x !== null).map(([, x]) => x);
      return v.length ? v.reduce((a, b) => a + b, 0) : null;
    });
  }
  if (modus === 'tag' && mittel) return keys.map((k) => gleitend(jahr, k, mittel));
  const roh = keys.map((k) => (k in werte ? werte[k] : null));
  if (modus === 'tag') return roh;
  let summe = 0;
  return roh.map((v) => { if (v === null) return null; summe += v; return summe; });
}

// Kennzahl je Jahr: Summe des Zeitraums und Vollständigkeit
function summeJahr(jahr, werte) {
  const mm = pad(zeitraum);
  const v = Object.entries(werte)
    .filter(([k, x]) => x !== null && (!zeitraum || k.startsWith(mm)))
    .map(([, x]) => x);
  const soll = zeitraum ? tageImMonat(jahr, zeitraum) : (schaltjahr(jahr) ? 366 : 365);
  return { summe: v.length ? v.reduce((a, b) => a + b, 0) : null, ist: v.length, soll };
}

function zeichnen() {
  if (chart) chart.destroy();
  chart = null;
  // Farbe nach Position unter allen Jahren, damit ein Jahr immer gleich aussieht
  const alle = Object.keys(daten.jahre).sort();
  const farbe = (j) => RCT.jahrFarbe(alle.indexOf(j), alle.length);
  // nur Jahre mit Daten im gewählten Zeitraum
  const jahre = Object.keys(daten.jahre).sort().filter((j) => summeJahr(+j, daten.jahre[j]).ist > 0);
  RCT.meldung(jahre.length ? '' : 'Für diese Auswahl sind keine Energiewerte gespeichert.');
  if (!jahre.length) { el('kennzahlen').innerHTML = ''; return; }

  const keys = schluessel();
  const labels = modus === 'monat' ? RCT.MONATE.map((m) => m.slice(0, 3)) : keys;
  const tagesansicht = modus !== 'monat';

  chart = new Chart(el('chart'), {
    type: 'line',
    data: {
      labels,
      datasets: jahre.map((j, i) => ({
        rctKey: j,
        label: j,
        data: reihe(j, keys),
        borderColor: farbe(j),
        backgroundColor: farbe(j),
        borderWidth: i === jahre.length - 1 ? 2.5 : 1.75,
        pointRadius: modus === 'monat' ? 3 : (zeitraum ? 2 : 0),
        pointHoverRadius: 4,
        tension: 0.2,
        spanGaps: true,
        fill: false,
        hidden: aus.has(j),
      })),
    },
    options: {
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          grid: { display: !zeitraum && tagesansicht },
          ticks: {
            autoSkip: zeitraum !== 0 || !tagesansicht,
            maxRotation: 0,
            callback(wert) {
              const l = this.getLabelForValue(wert);
              if (!tagesansicht) return l;
              if (zeitraum) return String(+l.slice(3));
              // ganzes Jahr: nur Monatsanfänge beschriften
              return l.endsWith('-01') ? RCT.MONATE[+l.slice(0, 2) - 1].slice(0, 3) : null;
            },
          },
        },
        y: {
          beginAtZero: true,
          title: { display: true, text: `${feldInfo().label} (kWh${modus === 'kumuliert' ? ', aufsummiert' : ''}${modus === 'tag' && mittel ? `, Ø ${mittel} Tage` : ''})` },
        },
      },
      plugins: {
        legend: {
          onClick(e, item, legend) {
            Chart.defaults.plugins.legend.onClick.call(this, e, item, legend);
            nachUmschalten();
          },
        },
        tooltip: {
          itemSort: (a, b) => b.datasetIndex - a.datasetIndex, // neuestes Jahr oben
          callbacks: {
            title(items) {
              if (!items.length) return '';
              const l = keys[items[0].dataIndex];
              return tagesansicht ? `${l.slice(3)}.${l.slice(0, 2)}.` : RCT.MONATE[items[0].dataIndex];
            },
            label: (ctx) => ` ${ctx.dataset.label}: ${RCT.zahl(ctx.parsed.y)} kWh${modus === 'tag' && mittel ? ` (Ø ${mittel} Tage)` : ''}`,
          },
        },
      },
    },
  });

  // Kacheln: Summe je Jahr, Klick blendet das Jahr ein/aus
  el('kennzahlen').innerHTML = jahre.map((j, i) => {
    const s = summeJahr(+j, daten.jahre[j]);
    const teilweise = s.ist < s.soll;
    return `
      <div class="kachel" role="button" tabindex="0" data-index="${i}" style="--farbe:${farbe(j)};cursor:pointer"
           title="${s.ist} von ${s.soll} Tagen mit Daten – Klick blendet ein/aus">
        <div class="name">${j}${teilweise ? ' *' : ''} · ${s.ist}/${s.soll} Tage</div>
        <div class="wert">${RCT.zahl(s.summe, 0)}<span class="einheit">kWh</span></div>
      </div>`;
  }).join('');
  nachUmschalten();
}

function nachUmschalten() {
  if (!chart) return;
  // nur die gezeigten Jahre aktualisieren, andere ausgeblendete bleiben gemerkt
  chart.data.datasets.forEach((ds, i) => {
    if (chart.isDatasetVisible(i)) aus.delete(ds.rctKey); else aus.add(ds.rctKey);
  });
  try { localStorage.setItem('rct-aus-verlauf', JSON.stringify([...aus])); } catch (e) { /* ohne Speicher */ }
  document.querySelectorAll('#kennzahlen .kachel').forEach((k, i) => k.classList.toggle('aus', !chart.isDatasetVisible(i)));
}

el('kennzahlen').addEventListener('click', (e) => {
  const k = e.target.closest('.kachel');
  if (!k || !chart) return;
  const i = +k.dataset.index;
  chart.setDatasetVisibility(i, !chart.isDatasetVisible(i));
  chart.update();
  nachUmschalten();
});
el('kennzahlen').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.target.click(); }
});

function steuerungAktualisieren() {
  if (zeitraum && modus === 'monat') modus = 'tag';
  el('feld').value = feld;
  el('zeitraum').value = String(zeitraum);
  el('zurueck').disabled = !zeitraum;
  el('vor').disabled = !zeitraum;
  document.querySelectorAll('#modi button').forEach((b) => {
    b.classList.toggle('aktiv', b.dataset.modus === modus);
    b.disabled = b.dataset.modus === 'monat' && zeitraum !== 0;
  });
  el('mittel').value = String(mittel);
  el('mittel').disabled = modus !== 'tag';
  const glaettung = modus === 'tag' && mittel ? `, Ø ${mittel} Tage` : '';
  el('titel').textContent = `${feldInfo().label} · ${zeitraum ? RCT.MONATE[zeitraum - 1] : 'Ganzes Jahr'} · ${MODUS_TEXT[modus]}${glaettung}`;
  RCT.navDatum(navDatum);
  RCT.setzeParams({ feld, zeitraum, modus, mittel });
}

async function laden() {
  const nr = ++anfrage;
  steuerungAktualisieren();
  try {
    // Immer alle Monate laden: der gleitende Durchschnitt braucht auch die
    // Tage vor dem Zeitraum. Zeitraum und Darstellung wechseln ohne neue Abfrage.
    const antwort = await RCT.json(`api/verlauf.php?feld=${feld}&monat=0`);
    if (nr !== anfrage) return;
    daten = antwort;
    zeichnen();
  } catch (e) {
    if (nr !== anfrage) return;
    RCT.meldung(`Fehler beim Laden: ${e.message}`);
  }
}

// Nur Darstellung geändert: ohne neue Abfrage neu zeichnen
function neuZeichnen() {
  steuerungAktualisieren();
  if (daten) zeichnen();
}

function monatBlaettern(n) {
  if (!zeitraum) return;
  zeitraum = ((zeitraum - 1 + n + 12) % 12) + 1;
  neuZeichnen();
}

el('feld').addEventListener('change', (e) => { feld = e.target.value; laden(); });
el('zeitraum').addEventListener('change', (e) => { zeitraum = +e.target.value; neuZeichnen(); });
el('mittel').addEventListener('change', (e) => { mittel = +e.target.value; neuZeichnen(); });
el('zurueck').addEventListener('click', () => monatBlaettern(-1));
el('vor').addEventListener('click', () => monatBlaettern(1));
document.querySelectorAll('#modi button').forEach((b) => {
  b.addEventListener('click', () => { modus = b.dataset.modus; neuZeichnen(); });
});
RCT.pfeiltasten(() => monatBlaettern(-1), () => monatBlaettern(1));

RCT.chartGrundeinstellungen();
laden();
