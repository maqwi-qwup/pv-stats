<?php
// Jahresvergleich aus `energie_tag`: derselbe Tag, dieselbe Kalenderwoche
// oder derselbe Monat in jedem Jahr, für das Daten vorhanden sind.
// Aufruf: api/vergleich.php?ansicht=tag|woche|monat&datum=2026-11-03
//
//   tag   : gleicher Tag und Monat (29.02. nur in Schaltjahren)
//   woche : gleiche ISO-Kalenderwoche (KW 53 nur in Jahren, die eine haben)
//   monat : gleicher Monat

require __DIR__ . '/../inc/db.php';

$felder = [
    'generation', 'ac_production', 'consumption', 'self_consumption',
    'external_energy', 'grid_provided', 'grid_consumed',
];

$ansicht = isset($_GET['ansicht']) ? (string)$_GET['ansicht'] : 'monat';
if (!in_array($ansicht, ['tag', 'woche', 'monat'], true)) {
    fehler(400, "Unbekannte Ansicht '$ansicht'");
}
$d = datum_param();
$monat = (int)$d->format('n');
$tag   = (int)$d->format('j');
$kw    = (int)$d->format('W');

[$min, $max] = datenbereich('energie_tag');
if ($min === null) {
    json_antwort(['ansicht' => $ansicht, 'kw' => $kw, 'jahre' => [], 'min_datum' => null, 'max_datum' => null]);
}

// Zeitraum im Jahr $j, oder null, wenn es ihn dort nicht gibt
function zeitraum_im_jahr($ansicht, $j, $monat, $tag, $kw)
{
    $basis = new DateTimeImmutable('2000-01-01');
    switch ($ansicht) {
        case 'tag':
            if (!checkdate($monat, $tag, $j)) {
                return null;
            }
            $von = $basis->setDate($j, $monat, $tag);
            return [$von, $von];
        case 'woche':
            $von = $basis->setISODate($j, $kw, 1);
            if ((int)$von->format('W') !== $kw) {
                return null; // Jahr ohne KW 53
            }
            return [$von, $von->modify('+6 days')];
        default:
            $von = $basis->setDate($j, $monat, 1);
            return [$von, $von->modify('last day of this month')];
    }
}

$summen = implode(', ', array_map(function ($f) { return "SUM($f) AS $f"; }, $felder));
$st = db()->prepare("SELECT COUNT(*) AS tage, $summen FROM energie_tag WHERE datum BETWEEN ? AND ?");

$jahre = [];
for ($j = (int)substr($min, 0, 4); $j <= (int)substr($max, 0, 4); $j++) {
    $z = zeitraum_im_jahr($ansicht, $j, $monat, $tag, $kw);
    if ($z === null) {
        $jahre[] = ['jahr' => $j, 'von' => null, 'bis' => null, 'tage_soll' => 0, 'tage_ist' => 0, 'werte' => null];
        continue;
    }
    [$von, $bis] = $z;
    $st->execute([$von->format('Y-m-d'), $bis->format('Y-m-d')]);
    $r = $st->fetch();
    $tage = (int)$r['tage'];
    $werte = null;
    if ($tage > 0) {
        $werte = [];
        foreach ($felder as $f) {
            $werte[$f] = zahl($r[$f]);
        }
    }
    $jahre[] = [
        'jahr'      => $j,
        'von'       => $von->format('Y-m-d'),
        'bis'       => $bis->format('Y-m-d'),
        'tage_soll' => (int)$von->diff($bis)->days + 1,
        'tage_ist'  => $tage,
        'werte'     => $werte,
    ];
}

json_antwort([
    'ansicht'   => $ansicht,
    'kw'        => $kw,
    'jahre'     => $jahre,
    'min_datum' => $min,
    'max_datum' => $max,
]);
