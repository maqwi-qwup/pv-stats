// Kopfzeile mit dem Wechsel zwischen den Seiten.
//
// Neue Seite ergänzen: hier einen Eintrag anfügen. Die neue Seite selbst
// braucht oben im <body> nur diese beiden Zeilen:
//   <header id="kopf"></header>
//   <script src="assets/navigation.js"></script>
'use strict';

const RCT_SEITEN = [
  { datei: 'live.html',      titel: 'Live' },
  { datei: 'tag.html',       titel: 'Tagesverlauf' },
  { datei: 'energie.html',   titel: 'Energie' },
  { datei: 'vergleich.html', titel: 'Jahresvergleich' },
  { datei: 'verlauf.html',   titel: 'Jahreskurven' },
  { datei: 'statistik.html', titel: 'Statistik' },
];
const RCT_TITEL = 'PV-Auswertung';

(function () {
  const kopf = document.getElementById('kopf');
  if (!kopf) return;
  const aktuell = location.pathname.split('/').pop() || RCT_SEITEN[0].datei;

  const h1 = document.createElement('h1');
  h1.textContent = RCT_TITEL;

  const nav = document.createElement('nav');
  nav.className = 'seiten';
  RCT_SEITEN.forEach((s) => {
    const a = document.createElement('a');
    a.href = s.datei;
    a.textContent = s.titel;
    if (s.datei === aktuell) {
      a.className = 'aktiv';
      a.setAttribute('aria-current', 'page');
      document.title = `PV · ${s.titel}`;
    }
    nav.appendChild(a);
  });

  kopf.replaceChildren(h1, nav);
})();
