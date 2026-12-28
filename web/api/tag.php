<?php
// Werte eines Tages aus `messwerte`.
// Aufruf: api/tag.php?datum=2026-10-25            (5-Minuten-Raster, Standard)
//         api/tag.php?datum=2026-10-25&raster=1   (alle Zeilen, in der Regel Minutenwerte)
//
// `messwerte` enthält Minutenwerte vom Sammler, dazwischen 5-Minuten-Zeilen aus
// dem Speicher des Wechselrichters (wo der Sammler fehlte). Im 5-Minuten-Raster
// wird je Intervall gemittelt; so hat jeder Tag ein gleichmäßiges Raster
// (288 Punkte, an Umstellungstagen 276 oder 300).

require __DIR__ . '/../inc/db.php';

$tag    = datum_param()->format('Y-m-d');
$raster = (($_GET['raster'] ?? '5') === '1') ? 1 : 5;

$spalten = [
    'power_total', 'ac_power_total', 'power_solar_a', 'power_solar_b',
    'consumption', 'battery_power', 'grid_power', 'external_power',
    'state_of_charge',
];

// Sortierung nach ts_utc, damit die doppelte Stunde bei der
// Zeitumstellung in der richtigen Reihenfolge kommt.
if ($raster === 1) {
    $sql = 'SELECT uhrzeit, ' . implode(', ', $spalten) .
           ' FROM messwerte WHERE datum = ? ORDER BY ts_utc';
} else {
    // Gruppierung über ts_utc (reine Rechnung auf DATETIME, unabhängig von
    // der Zeitzone der DB-Verbindung); Beschriftung = Intervallbeginn in Ortszeit.
    $mittel = array_map(fn($s) => "AVG($s) AS $s", $spalten);
    $sql = 'SELECT SEC_TO_TIME(TIME_TO_SEC(MIN(uhrzeit)) DIV 300 * 300) AS uhrzeit, ' .
           implode(', ', $mittel) .
           ' FROM messwerte WHERE datum = ?' .
           ' GROUP BY TIMESTAMPDIFF(MINUTE, \'2000-01-01\', ts_utc) DIV 5' .
           ' ORDER BY MIN(ts_utc)';
}
$st = db()->prepare($sql);
$st->execute([$tag]);

$zeit   = [];
$reihen = array_fill_keys($spalten, []);
foreach ($st as $r) {
    $zeit[] = substr((string)$r['uhrzeit'], 0, 5);
    foreach ($spalten as $s) {
        $reihen[$s][] = zahl($r[$s]);
    }
}

// Tagessummen aus `energie_tag` für die Kennzahlen über dem Diagramm
$st = db()->prepare(
    'SELECT generation, consumption, self_consumption, grid_provided, grid_consumed
       FROM energie_tag WHERE datum = ?'
);
$st->execute([$tag]);
$summen = $st->fetch();
if ($summen) {
    $summen = array_map('zahl', $summen);
}

[$min, $max] = datenbereich('messwerte');

json_antwort([
    'datum'     => $tag,
    'raster'    => $raster,
    'zeit'      => $zeit,
    'reihen'    => $reihen,
    'summen'    => $summen ?: null,
    'min_datum' => $min,
    'max_datum' => $max,
]);
