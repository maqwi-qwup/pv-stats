<?php
// Tagessummen aus `energie_tag`, je nach Ansicht zusammengefasst.
// Aufruf: api/energie.php?ansicht=tag|woche|monat|jahr&datum=2026-10-25
//
//   tag   : der gewählte Tag (eine Säulengruppe)
//   woche : Montag bis Sonntag der Woche (ISO), je Tag eine Gruppe
//   monat : alle Tage des Monats
//   jahr  : je Monat die Summe

require __DIR__ . '/../inc/db.php';

$felder = [
    'generation', 'ac_production', 'consumption', 'self_consumption',
    'external_energy', 'grid_provided', 'grid_consumed',
];

$ansicht = isset($_GET['ansicht']) ? (string)$_GET['ansicht'] : 'monat';
$d = datum_param();

switch ($ansicht) {
    case 'tag':
        $von = $d;
        $bis = $d;
        break;
    case 'woche':
        $von = $d->modify('-' . ((int)$d->format('N') - 1) . ' days');
        $bis = $von->modify('+6 days');
        break;
    case 'monat':
        $von = $d->modify('first day of this month');
        $bis = $d->modify('last day of this month');
        break;
    case 'jahr':
        $von = $d->setDate((int)$d->format('Y'), 1, 1);
        $bis = $d->setDate((int)$d->format('Y'), 12, 31);
        break;
    default:
        fehler(400, "Unbekannte Ansicht '$ansicht'");
}

$st = db()->prepare(
    'SELECT datum, ' . implode(', ', $felder) .
    ' FROM energie_tag WHERE datum BETWEEN ? AND ? ORDER BY datum'
);
$st->execute([$von->format('Y-m-d'), $bis->format('Y-m-d')]);

// Kategorien (x-Achse) vollständig anlegen, auch ohne Daten,
// damit z. B. ein Monat immer alle Tage zeigt.
$kategorien = [];
if ($ansicht === 'jahr') {
    for ($m = 1; $m <= 12; $m++) {
        $kategorien[] = sprintf('%s-%02d', $von->format('Y'), $m);
    }
} else {
    for ($t = $von; $t <= $bis; $t = $t->modify('+1 day')) {
        $kategorien[] = $t->format('Y-m-d');
    }
}
$index  = array_flip($kategorien);
$werte  = array_fill_keys($felder, array_fill(0, count($kategorien), null));
$summen = array_fill_keys($felder, null);
$tage   = 0;

foreach ($st as $r) {
    $tage++;
    $k = (string)$r['datum'];
    if ($ansicht === 'jahr') {
        $k = substr($k, 0, 7);
    }
    $i = $index[$k];
    foreach ($felder as $f) {
        if ($r[$f] === null) {
            continue;
        }
        $v = (float)$r[$f];
        $werte[$f][$i] = ($werte[$f][$i] ?? 0) + $v;
        $summen[$f]    = ($summen[$f] ?? 0) + $v;
    }
}

[$min, $max] = datenbereich('energie_tag');

json_antwort([
    'ansicht'    => $ansicht,
    'von'        => $von->format('Y-m-d'),
    'bis'        => $bis->format('Y-m-d'),
    'kategorien' => $kategorien,
    'werte'      => $werte,
    'summen'     => $summen,
    'tage_mit_daten' => $tage,
    'min_datum'  => $min,
    'max_datum'  => $max,
]);
