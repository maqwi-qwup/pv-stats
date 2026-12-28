// Seite 2: Energie als Säulen (Tag / Woche / Monat / Jahr)
'use strict';

const FELDER = RCT.ENERGIE_FELDER;
const ANSICHTEN = ['tag', 'woche', 'monat', 'jahr'];

const el = (id) => document.getElementById(id);
let ansicht = ANSICHTEN.includes(RCT.param('ansicht')) ? RCT.param('ansicht') : 'monat';
let datum = RCT.parse(RCT.param('datum')) || RCT.gestern();
let bereich = { min: null, max: null };
let kategorien = [];
let anfrage = 0;
let chart;

// Zeitraum (von/bis) der aktuellen Auswahl, gleiche Logik wie in api/energie.php
function zeitraum(d = datum, a = ansicht) {
  if (a === 'tag') return [d, d];
  if (a === 'woche') {
    const von = RCT.plusTage(d, -((d.getDay() + 6) % 7));
    return [von, RCT.plusTage(von, 6)];
  }
  if (a === 'monat') {
    return [new Date(d.getFullYear(), d.getMonth(), 1, 12), new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)];
  }
  return [new Date(d.getFullYear(), 0, 1, 12), new Date(d.getFullYear(), 11, 31, 12)];
}

function verschieben(d, n) {
  if (ansicht === 'tag') return RCT.plusTage(d, n);
  if (ansicht === 'woche') return RCT.plusTage(d, 7 * n);
  if (ansicht === 'monat') return RCT.plusMonate(d, n);
  return RCT.plusJahre(d, n);
}

function titel() {
  const [von, bis] = zeitraum();
  if (ansicht === 'tag') return RCT.fDatumLang.format(datum);
  if (ansicht === 'woche') {
    const f = (x) => `${String(x.getDate()).padStart(2, '0')}.${String(x.getMonth() + 1).padStart(2, '0')}.`;
    return `KW ${RCT.kw(von)} · ${f(von)} – ${f(bis)}${bis.getFullYear()}`;
  }
  if (ansicht === 'monat') return RCT.fMonatJahr.format(datum);
  return String(datum.getFullYear());
}

// Beschriftung der x-Achse je Ansicht
function beschriftung(k) {
  if (ansicht === 'jahr') return RCT.fMonatKurz.format(new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, 1));
  const d = RCT.parse(k);
  if (ansicht === 'monat') return String(d.getDate());
  if (ansicht === 'tag') return RCT.fDatumVoll.format(d);
  return RCT.fDatumKurz.format(d);
}
function tooltipTitel(k) {
  if (ansicht === 'jahr') return RCT.fMonatJahr.format(new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, 1));
  return RCT.fDatumVoll.format(RCT.parse(k));
}

function chartAnlegen() {
  RCT.chartGrundeinstellungen();
  const aus = RCT.ausgeblendetLaden('energie');

  chart = new Chart(el('chart'), {
    type: 'bar',
    data: {
      labels: [],
      datasets: FELDER.map((f) => ({
        rctKey: f.key,
        label: f.label,
        data: [],
        backgroundColor: f.farbe,
        borderRadius: 2,
        categoryPercentage: 0.8,
        barPercentage: 0.9,
        hidden: aus ? aus.has(f.key) : !!f.aus,
      })),
    },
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
        const k = kategorien[elemente[0].index];
        if (ansicht === 'jahr') {
          ansicht = 'monat';
          datum = RCT.parse(`${k}-01`);
          laden();
        } else {
          location.href = `tag.html?datum=${k}`;
        }
      },
      plugins: {
        legend: {
          onClick(e, item, legend) {
            Chart.defaults.plugins.legend.onClick.call(this, e, item, legend);
            nachUmschalten();
          },
        },
        tooltip: {
          callbacks: {
            title: (items) => (items.length ? tooltipTitel(kategorien[items[0].dataIndex]) : ''),
            label: (ctx) => ` ${ctx.dataset.label}: ${RCT.zahl(ctx.parsed.y)} kWh`,
            footer: () => (ansicht === 'jahr' ? 'Klick: Monat öffnen' : 'Klick: Tagesverlauf öffnen'),
          },
        },
      },
    },
  });
}

function nachUmschalten() {
  RCT.ausgeblendetSpeichern('energie', chart);
  document.querySelectorAll('#kennzahlen .kachel').forEach((k, i) => {
    k.classList.toggle('aus', !chart.isDatasetVisible(i));
  });
}

function kachelnZeigen(summen) {
  el('kennzahlen').innerHTML = FELDER.map((f, i) => `
    <div class="kachel" role="button" tabindex="0" data-index="${i}" style="--farbe:${f.farbe};cursor:pointer"
         title="Ein- oder ausblenden">
      <div class="name">${f.label}${ansicht === 'tag' ? '' : ' (Summe)'}</div>
      <div class="wert">${RCT.zahl(summen ? summen[f.key] : null)}<span class="einheit">kWh</span></div>
    </div>`).join('');
  nachUmschalten();
}

el('kennzahlen').addEventListener('click', (e) => {
  const k = e.target.closest('.kachel');
  if (!k) return;
  const i = +k.dataset.index;
  chart.setDatasetVisibility(i, !chart.isDatasetVisible(i));
  chart.update();
  nachUmschalten();
});
el('kennzahlen').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.target.click(); }
});

function navigationAktualisieren() {
  const d = RCT.iso(datum);
  const [von, bis] = zeitraum();
  el('datum').value = d;
  el('datum').min = bereich.min || '';
  el('datum').max = bereich.max || RCT.iso(RCT.gestern());
  el('zurueck').disabled = !!bereich.min && RCT.iso(von) <= bereich.min;
  el('vor').disabled = !!bereich.max && RCT.iso(bis) >= bereich.max;
  el('titel').textContent = titel();
  document.querySelectorAll('#ansichten button').forEach((b) => {
    b.classList.toggle('aktiv', b.dataset.ansicht === ansicht);
  });
  RCT.navDatum(d);
  RCT.setzeParams({ ansicht, datum: d });
}

async function laden() {
  const nr = ++anfrage;
  navigationAktualisieren();
  try {
    const daten = await RCT.json(`api/energie.php?ansicht=${ansicht}&datum=${RCT.iso(datum)}`);
    if (nr !== anfrage) return;
    bereich = { min: daten.min_datum, max: daten.max_datum };
    navigationAktualisieren();

    kategorien = daten.kategorien;
    chart.data.labels = kategorien.map(beschriftung);
    chart.data.datasets.forEach((ds) => { ds.data = daten.werte[ds.rctKey]; });
    chart.update();
    kachelnZeigen(daten.tage_mit_daten ? daten.summen : null);

    if (!daten.tage_mit_daten) {
      RCT.meldung(bereich.max
        ? `Für diesen Zeitraum sind keine Energiewerte gespeichert. Daten vorhanden vom ${bereich.min} bis ${bereich.max}.`
        : 'Die Tabelle energie_tag enthält noch keine Daten.');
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
laden();
