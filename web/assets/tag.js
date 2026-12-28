// Seite 1: Tagesverlauf mit 5-Minuten-Werten
'use strict';

// Flächen in kW. "ebene": höhere Zahl liegt weiter hinten.
// "aus": beim ersten Aufruf ausgeblendet.
const FLAECHEN = [
  { key: 'consumption',    label: 'Verbrauch',   farbe: '#8a8f96', ebene: 5 },
  { key: 'power_total',    label: 'PV Gesamt',   farbe: '#e53935', ebene: 4 },
  { key: 'battery_power',  label: 'Batterie',    farbe: '#43a047', ebene: 3 },
  { key: 'grid_power',     label: 'Netz',        farbe: '#1cb5b5', ebene: 2 },
  { key: 'ac_power_total', label: 'AC Gesamt',   farbe: '#fb8c00', ebene: 6, aus: true },
  { key: 'power_solar_a',  label: 'PV String A', farbe: '#f06292', ebene: 7, aus: true },
  { key: 'power_solar_b',  label: 'PV String B', farbe: '#ad1457', ebene: 7, aus: true },
  { key: 'external_power', label: 'Extern',      farbe: '#8e24aa', ebene: 7, aus: true },
];
const SOC = { key: 'state_of_charge', label: 'Batteriestand', farbe: '#3f51b5' };

// Kennzahlen aus energie_tag (kWh)
const KACHELN = [
  { key: 'generation',       label: 'PV-Erzeugung',   farbe: '#e53935' },
  { key: 'consumption',      label: 'Verbrauch',      farbe: '#8a8f96' },
  { key: 'self_consumption', label: 'Eigenverbrauch', farbe: '#fb8c00' },
  { key: 'grid_provided',    label: 'Einspeisung',    farbe: '#1cb5b5' },
  { key: 'grid_consumed',    label: 'Netzbezug',      farbe: '#00796b' },
];

const el = (id) => document.getElementById(id);
let datum = RCT.parse(RCT.param('datum')) || RCT.gestern();
let bereich = { min: null, max: null };
let anfrage = 0;
let chart;

function chartAnlegen() {
  RCT.chartGrundeinstellungen();
  const aus = RCT.ausgeblendetLaden('tag');

  const datasets = FLAECHEN.map((r) => ({
    rctKey: r.key,
    label: r.label,
    data: [],
    yAxisID: 'y',
    borderColor: r.farbe,
    backgroundColor: RCT.transparent(r.farbe, 0.28),
    borderWidth: 1.5,
    fill: 'origin',
    pointRadius: 0,
    pointHoverRadius: 3,
    tension: 0.15,
    order: r.ebene,
    hidden: aus ? aus.has(r.key) : !!r.aus,
  }));
  datasets.push({
    rctKey: SOC.key,
    label: SOC.label + ' (%)',
    data: [],
    yAxisID: 'ySoc',
    borderColor: SOC.farbe,
    backgroundColor: SOC.farbe,
    borderWidth: 2,
    fill: false,
    pointRadius: 0,
    pointHoverRadius: 3,
    tension: 0.15,
    order: 0, // ganz vorne
    hidden: aus ? aus.has(SOC.key) : false,
  });

  chart = new Chart(el('chart'), {
    type: 'line',
    data: { labels: [], datasets },
    options: {
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            autoSkip: false,
            maxRotation: 0,
            // nur volle, gerade Stunden beschriften
            callback(wert) {
              const l = this.getLabelForValue(wert);
              return /^\d\d:00$/.test(l) && +l.slice(0, 2) % 2 === 0 ? l : null;
            },
          },
        },
        y: {
          title: { display: true, text: 'Leistung (kW)' },
        },
        ySoc: {
          position: 'right',
          min: 0,
          max: 100,
          title: { display: true, text: 'Batteriestand (%)' },
          grid: { drawOnChartArea: false },
          ticks: { stepSize: 20 },
        },
      },
      plugins: {
        legend: {
          onClick(e, item, legend) {
            Chart.defaults.plugins.legend.onClick.call(this, e, item, legend);
            RCT.ausgeblendetSpeichern('tag', legend.chart);
          },
        },
        tooltip: {
          callbacks: {
            label(ctx) {
              const einheit = ctx.dataset.yAxisID === 'ySoc' ? '%' : 'kW';
              const name = ctx.dataset.yAxisID === 'ySoc' ? SOC.label : ctx.dataset.label;
              return ` ${name}: ${RCT.zahl(ctx.parsed.y, einheit === '%' ? 0 : 2)} ${einheit}`;
            },
          },
        },
      },
    },
  });
}

function kachelnZeigen(summen) {
  el('kennzahlen').innerHTML = KACHELN.map((k) => `
    <div class="kachel" style="--farbe:${k.farbe}">
      <div class="name">${k.label}</div>
      <div class="wert">${RCT.zahl(summen ? summen[k.key] : null)}<span class="einheit">kWh</span></div>
    </div>`).join('');
}

function navigationAktualisieren() {
  const d = RCT.iso(datum);
  el('datum').value = d;
  el('datum').min = bereich.min || '';
  el('datum').max = bereich.max || RCT.iso(RCT.gestern());
  el('zurueck').disabled = !!bereich.min && d <= bereich.min;
  el('vor').disabled = !!bereich.max && d >= bereich.max;
  el('titel').textContent = RCT.fDatumLang.format(datum);
  RCT.navDatum(d);
  RCT.setzeParams({ datum: d });
}

async function laden(ersterAufruf = false) {
  const nr = ++anfrage;
  navigationAktualisieren();
  try {
    const daten = await RCT.json(`api/tag.php?datum=${RCT.iso(datum)}`);
    if (nr !== anfrage) return; // inzwischen weitergeblättert
    bereich = { min: daten.min_datum, max: daten.max_datum };

    // Ohne Datum in der URL und ohne Daten für gestern: neuesten Tag zeigen
    if (ersterAufruf && !daten.zeit.length && bereich.max && bereich.max !== daten.datum) {
      datum = RCT.parse(bereich.max);
      return laden();
    }

    navigationAktualisieren();
    chart.data.labels = daten.zeit;
    chart.data.datasets.forEach((ds) => { ds.data = daten.reihen[ds.rctKey] || []; });
    chart.update();
    kachelnZeigen(daten.summen);

    if (!daten.zeit.length) {
      RCT.meldung(bereich.max
        ? `Für diesen Tag sind keine Messwerte gespeichert. Daten vorhanden vom ${bereich.min} bis ${bereich.max}.`
        : 'Die Tabelle messwerte enthält noch keine Daten.');
    } else if (daten.zeit.length < 276) {
      RCT.meldung(`Dieser Tag ist unvollständig (${daten.zeit.length} von 288 Werten).`);
    } else {
      RCT.meldung('');
    }
  } catch (e) {
    if (nr !== anfrage) return;
    RCT.meldung(`Fehler beim Laden: ${e.message}`);
  }
}

function blaettern(n) {
  datum = RCT.plusTage(datum, n);
  laden();
}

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
RCT.pfeiltasten(() => !el('zurueck').disabled && blaettern(-1), () => !el('vor').disabled && blaettern(1));

chartAnlegen();
kachelnZeigen(null);
laden(!RCT.param('datum'));
