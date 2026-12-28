<?php
// Tageswerte eines Feldes aus `energie_tag`, aufgeteilt nach Jahren.
// Aufruf: api/verlauf.php?feld=generation&monat=11   (monat=0: ganzes Jahr)
//
// Antwort: jahre = { "2025": { "11-01": 12.3, "11-02": 9.8, ... }, ... }

require __DIR__ . '/../inc/db.php';

$felder = [
    'generation', 'ac_production', 'consumption', 'self_consumption',
    'external_energy', 'grid_provided', 'grid_consumed',
];

$feld = isset($_GET['feld']) ? (string)$_GET['feld'] : 'generation';
if (!in_array($feld, $felder, true)) {
    fehler(400, "Unbekanntes Feld '$feld'");
}
$monat = isset($_GET['monat']) ? (int)$_GET['monat'] : 0;
if ($monat < 0 || $monat > 12) {
    fehler(400, "Ungültiger Monat '$monat'");
}

// Wenige tausend Zeilen: alles holen und in PHP filtern
$st = db()->query("SELECT datum, $feld AS wert FROM energie_tag ORDER BY datum");
$mm = sprintf('%02d', $monat);
$jahre = [];
foreach ($st as $r) {
    $datum = (string)$r['datum'];
    if ($monat && substr($datum, 5, 2) !== $mm) {
        continue;
    }
    $jahre[substr($datum, 0, 4)][substr($datum, 5, 5)] = zahl($r['wert']);
}

[$min, $max] = datenbereich('energie_tag');

json_antwort([
    'feld'      => $feld,
    'monat'     => $monat,
    'jahre'     => (object)$jahre,
    'min_datum' => $min,
    'max_datum' => $max,
]);
