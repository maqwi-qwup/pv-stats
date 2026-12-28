// Seite 3: Jahresvergleich (gleicher Tag / gleiche KW / gleicher Monat in jedem Jahr)
'use strict';

const FELDER = RCT.ENERGIE_FELDER;
const ANSICHTEN = ['tag', 'woche', 'monat'];

const el = (id) => document.getElementById(id);

// Kleine Merkhilfe im Browser (fällt still weg, wenn kein Speicher da ist)
const speicher = {
  laden(k, standard) {
    try { const s = localStorage.getItem(`rct-vergleich-${k}`); return s ? JSON.parse(s) : standard; } catch (e) { return standard; }
  },
  sichern(k, v) {
    try { localStorage.setItem(`rct-vergleich-${k}`, JSON.stringify(v)); } catch (e) { /* egal */ }
  },
};

let ansicht = ANSICHTEN.includes(RCT.param('ansicht')) ? RCT.param('ansicht') : 'monat';
let datum = RCT.parse(RCT.param('datum')) || RCT.gestern();
let gruppe = speicher.laden('gruppe', 'jahr');
const ausFelder = new Set(speicher.laden('felder', FELDER.filter((f) => f.aus).map((f) => f.key)));
const ausJahre = new Set(speicher.laden('jahre', []));
let bereich = { min: null, max: null };
let daten = null;
let anfrage = 0;
let chart = null;

const kurz = (s) => { const d = RCT.parse(s); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`; };
const unvollstaendig = (j) => j.werte && j.tage_ist < j.tage_soll;
const jahrText = (j) => `${j.jahr}${unvollstaendig(j) ? ' *' : ''}`;

function zeitraumText(j) {
  if (!j.von) return 'nicht vorhanden';
  if (ansicht === 'tag') return RCT.fDatumVoll.format(RCT.parse(j.von));
  return `${kurz(j.von)}–${kurz(j.bis)}${j.bis.slice(0, 4)}`;
}

function titel() {
  if (ansicht === 'tag') return `${datum.getDate()}. ${RCT.fMonatJahr.format(datum).split(' ')[0]} im Jahresvergleich`;
  if (ansicht === 'woche') return `KW ${RCT.kw(datum)} im Jahresvergleich`;
  return `${RCT.fMonatJahr.format(datum).split(' ')[0]} im Jahresvergleich`;
}

function verschieben(d, n) {
  if (ansicht === 'tag') return RCT.plusTage(d, n);
  if (ansicht === 'woche') return RCT.plusTage(d, 7 * n);
  return RCT.plusMonate(d, n);
}

// Klick auf eine Säule: Zeitraum dieses Jahres auf der passenden Seite öffnen
function oeffnen(j) {
  if (!j || !j.von) return;
  location.href = ansicht === 'tag'
    ? `tag.html?datum=${j.von}`
    : `energie.html?ansicht=${ansicht}&datum=${j.von}`;
}

function chartZeichnen() {
  if (chart) chart.destroy();
  if (!daten || !daten.jahre.length) { chart = null; return; }
  const jahre = daten.jahre;

  let labels;
  let datasets;
  if (gruppe === 'jahr') {
    labels = jahre.map(jahrText);
    datasets = FELDER.map((f) => ({
      rctKey: f.key,
      label: f.label,
      data: jahre.map((j) => (j.werte ? j.werte[f.key] : null)),
      backgroundColor: f.farbe,
      hidden: ausFelder.has(f.key),
    }));
  } else {
    const felder = FELDER.filter((f) => !ausFelder.has(f.key));
    labels = felder.map((f) => f.label);
    datasets = jahre.map((j, i) => ({
      rctKey: j.jahr,
      label: jahrText(j),
      data: felder.map((f) => (j.werte ? j.werte[f.key] : null)),
      backgroundColor: RCT.jahrFarbe(i, jahre.length),
      hidden: ausJahre.has(j.jahr),
    }));
  }
  datasets.forEach((ds) => Object.assign(ds, { borderRadius: 2, categoryPercentage: 0.8, barPercentage: 0.9 }));

  // Jahr zu einem Tooltip-Eintrag bzw. Klick
  const jahrVon = (datasetIndex, index) => jahre[gruppe === 'jahr' ? index : datasetIndex];

  chart = new Chart(el('chart'), {
    type: 'bar',
    data: { labels, datasets },
    options: {
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { grid: { display: false } },
        y: { beginAtZero: true, title: { display: true, text: 'Energie (kWh)' } },
      },
      onHover(e, elemente) {
        e.native.target.style.cursor = elemente.length ? 'pointer' : 'default';
      },
      onClick(e, elemente) {
        if (!elemente.length) return;
        // bei "je Feld" die angeklickte Säule genau treffen
        const treffer = gruppe === 'feld'
          ? chart.getElementsAtEventForMode(e, 'nearest', { intersect: true }, false)[0]
          : elemente[0];
        if (treffer) oeffnen(jahrVon(treffer.datasetIndex, treffer.index));
      },
      plugins: {
        legend: {
          onClick(e, item, legend) {
            Chart.defaults.plugins.legend.onClick.call(this, e, item, legend);
            const ds = legend.chart.data.datasets[item.datasetIndex];
            const menge = gruppe === 'jahr' ? ausFelder : ausJahre;
            if (legend.chart.isDatasetVisible(item.datasetIndex)) menge.delete(ds.rctKey); else menge.add(ds.rctKey);
            speicher.sichern(gruppe === 'jahr' ? 'felder' : 'jahre', [...menge]);
            tabelleZeigen();
          },
        },
        tooltip: {
          callbacks: {
            title(items) {
              if (!items.length) return '';
              if (gruppe === 'feld') return items[0].label;
              const j = jahre[items[0].dataIndex];
              return `${j.jahr} · ${zeitraumText(j)}`;
            },
            label: (ctx) => ` ${ctx.dataset.label}: ${RCT.zahl(ctx.parsed.y)} kWh`,
            footer(items) {
              if (!items.length || gruppe === 'feld') return '';
              const j = jahre[items[0].dataIndex];
              return unvollstaendig(j) ? `Daten für ${j.tage_ist} von ${j.tage_soll} Tagen` : '';
            },
          },
        },
      },
    },
  });
}

function tabelleZeigen() {
  if (!daten || !daten.jahre.length) { el('tabelle').innerHTML = ''; return; }
  const jahre = daten.jahre;
  const kopf = jahre.map((j) => `
      <th class="${gruppe === 'feld' && ausJahre.has(j.jahr) ? 'aus' : ''}">${jahrText(j)}
        ${ansicht !== 'monat' ? `<small>${j.von ? (ansicht === 'tag' ? RCT.fDatumKurz.format(RCT.parse(j.von)).split(',')[0] : `${kurz(j.von)}–${kurz(j.bis)}`) : ''}</small>` : ''}</th>`).join('');

  const zeilen = FELDER.map((f) => `
    <tr class="feld ${ausFelder.has(f.key) ? 'aus' : ''}" data-key="${f.key}" title="Ein- oder ausblenden">
      <th><span class="punkt" style="background:${f.farbe}"></span>${f.label}</th>
      ${jahre.map((j) => `<td class="${unvollstaendig(j) ? 'teilweise' : ''}">${j.werte ? RCT.zahl(j.werte[f.key]) : '–'}</td>`).join('')}
    </tr>`).join('');

  const tage = `
    <tr class="tage"><th>Tage mit Daten</th>
      ${jahre.map((j) => `<td>${j.von ? `${j.tage_ist} / ${j.tage_soll}` : 'gibt es nicht'}</td>`).join('')}
    </tr>`;

  el('tabelle').innerHTML = `
    <table>
      <thead><tr><th>kWh</th>${kopf}</tr></thead>
      <tbody>${zeilen}${tage}</tbody>
    </table>`;
}

el('tabelle').addEventListener('click', (e) => {
  const tr = e.target.closest('tr.feld');
  if (!tr) return;
  const k = tr.dataset.key;
  if (ausFelder.has(k)) ausFelder.delete(k); else ausFelder.add(k);
  speicher.sichern('felder', [...ausFelder]);
  chartZeichnen();
  tabelleZeigen();
});

function navigationAktualisieren() {
  const d = RCT.iso(datum);
  el('datum').value = d;
  el('datum').min = bereich.min || '';
  el('datum').max = bereich.max || RCT.iso(RCT.gestern());
  el('titel').textContent = titel();
  document.querySelectorAll('#ansichten button').forEach((b) => b.classList.toggle('aktiv', b.dataset.ansicht === ansicht));
  document.querySelectorAll('#gruppen button').forEach((b) => b.classList.toggle('aktiv', b.dataset.gruppe === gruppe));
  RCT.navDatum(d);
  RCT.setzeParams({ ansicht, datum: d });
}

async function laden() {
  const nr = ++anfrage;
  navigationAktualisieren();
  try {
    const antwort = await RCT.json(`api/vergleich.php?ansicht=${ansicht}&datum=${RCT.iso(datum)}`);
    if (nr !== anfrage) return;
    daten = antwort;
    bereich = { min: daten.min_datum, max: daten.max_datum };
    navigationAktualisieren();
    chartZeichnen();
    tabelleZeigen();

    if (!daten.jahre.length) {
      RCT.meldung('Die Tabelle energie_tag enthält noch keine Daten.');
    } else if (!daten.jahre.some((j) => j.werte)) {
      RCT.meldung('Für diesen Zeitraum gibt es in keinem Jahr Energiewerte.');
    } else {
      RCT.meldung('');
    }
  } catch (e) {
    if (nr !== anfrage) return;
    RCT.meldung(`Fehler beim Laden: ${e.message}`);
  }
}

function blaettern(n) {
  datum = verschieben(datum, n);
  laden();
}

document.querySelectorAll('#ansichten button').forEach((b) => {
  b.addEventListener('click', () => { ansicht = b.dataset.ansicht; laden(); });
});
document.querySelectorAll('#gruppen button').forEach((b) => {
  b.addEventListener('click', () => {
    gruppe = b.dataset.gruppe;
    speicher.sichern('gruppe', gruppe);
    navigationAktualisieren();
    chartZeichnen();
    tabelleZeigen();
  });
});
el('zurueck').addEventListener('click', () => blaettern(-1));
el('vor').addEventListener('click', () => blaettern(1));
el('letzter').addEventListener('click', () => {
  datum = bereich.max ? RCT.parse(bereich.max) : RCT.gestern();
  laden();
});
el('datum').addEventListener('change', (e) => {
  const d = RCT.parse(e.target.value);
  if (d) { datum = d; laden(); }
});
RCT.pfeiltasten(() => blaettern(-1), () => blaettern(1));

RCT.chartGrundeinstellungen();
laden();
