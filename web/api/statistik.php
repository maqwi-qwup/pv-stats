<?php
// Berechnet die Statistiken aus inc/statistiken.php je Jahr und gesamt.
// Aufruf: api/statistik.php?monat=0   (0 = alle Monate, 1–12 = nur dieser Monat)
//
// Ergebnis je Jahr bzw. gesamt, abhängig von der Art:
//   zaehlen      { tage, treffer }
//   quote        { tage, wert (%) }
//   durchschnitt { tage, wert }
//   rekord       { tage, wert, datum }
//   serie        { tage, laenge, von, bis }

require __DIR__ . '/../inc/db.php';

$statistiken = require __DIR__ . '/../inc/statistiken.php';

$monat = isset($_GET['monat']) ? (int)$_GET['monat'] : 0;
if ($monat < 0 || $monat > 12) {
    fehler(400, "Ungültiger Monat '$monat'");
}

// SUBSTR auf DATE liefert 'JJJJ-MM-TT'
$filter = $monat ? 'WHERE SUBSTR(e.datum, 6, 2) = ?' : '';
$params = $monat ? [sprintf('%02d', $monat)] : [];

function abfrage($sql, $params, $id)
{
    try {
        $st = db()->prepare($sql);
        $st->execute($params);
        return $st->fetchAll();
    } catch (PDOException $e) {
        error_log("rct-web Statistik $id: " . $e->getMessage());
        fehler(500, "Statistik '$id' ist fehlerhaft definiert (Details im Apache-Fehlerlog)");
    }
}

// Längste Folge direkt aufeinanderfolgender Tage mit ok = 1.
// Bei gleicher Länge gewinnt die jüngere Serie.
function laengste_serie(array $zeilen)
{
    $best = ['laenge' => 0, 'von' => null, 'bis' => null];
    $laenge = 0;
    $von = null;
    $vorher = null;
    foreach ($zeilen as $z) {
        $d = (string)$z['datum'];
        if ((int)$z['ok'] === 1) {
            $anschluss = $vorher !== null && $laenge > 0
                && date('Y-m-d', strtotime("$vorher +1 day")) === $d;
            if (!$anschluss) {
                $laenge = 0;
                $von = $d;
            }
            $laenge++;
            if ($laenge >= $best['laenge']) {
                $best = ['laenge' => $laenge, 'von' => $von, 'bis' => $d];
            }
        } else {
            $laenge = 0;
        }
        $vorher = $d;
    }
    return $best;
}

function nach_jahr(array $zeilen)
{
    $j = [];
    foreach ($zeilen as $z) {
        $j[substr((string)$z['datum'], 0, 4)][] = $z;
    }
    return $j;
}

$ergebnis = [];
$alleJahre = [];

foreach ($statistiken as $s) {
    $id = $s['id'];
    $art = $s['art'] ?? 'zaehlen';
    $jahre = [];
    $gesamt = null;

    switch ($art) {
        case 'zaehlen':
            if (($s['quelle'] ?? 'energie') === 'messwerte') {
                $sql = "SELECT SUBSTR(datum, 1, 4) AS jahr, COUNT(*) AS tage,
                               SUM(CASE WHEN {$s['bedingung']} THEN 1 ELSE 0 END) AS treffer
                          FROM (SELECT e.datum, {$s['tageswert']} AS wert
                                  FROM messwerte e $filter
                                 GROUP BY e.datum
                                HAVING COUNT(DISTINCT TIMESTAMPDIFF(MINUTE, '2000-01-01', e.ts_utc) DIV 5) >= 276) t
                         GROUP BY SUBSTR(datum, 1, 4)";
            } else {
                // Bedingung erst je Zeile auswerten, dann gruppieren: so dürfen
                // Bedingungen auch Unterabfragen enthalten (z. B. Dunkelflaute).
                $sql = "SELECT jahr, COUNT(*) AS tage, SUM(ok) AS treffer
                          FROM (SELECT SUBSTR(e.datum, 1, 4) AS jahr,
                                       CASE WHEN {$s['bedingung']} THEN 1 ELSE 0 END AS ok
                                  FROM energie_tag e $filter) t
                         GROUP BY jahr";
            }
            $gesamt = ['tage' => 0, 'treffer' => 0];
            foreach (abfrage($sql, $params, $id) as $r) {
                $jahre[(string)$r['jahr']] = ['tage' => (int)$r['tage'], 'treffer' => (int)$r['treffer']];
                $gesamt['tage'] += (int)$r['tage'];
                $gesamt['treffer'] += (int)$r['treffer'];
            }
            break;

        case 'quote':
        case 'durchschnitt':
            $a = $art === 'quote' ? $s['zaehler'] : $s['ausdruck'];
            $b = $art === 'quote' ? $s['nenner'] : '1';
            $sql = "SELECT jahr, COUNT(*) AS tage, SUM(a) AS sa, SUM(b) AS sb
                      FROM (SELECT SUBSTR(e.datum, 1, 4) AS jahr, ($a) AS a, ($b) AS b
                              FROM energie_tag e $filter) t
                     WHERE a IS NOT NULL AND b IS NOT NULL
                     GROUP BY jahr";
            $faktor = $art === 'quote' ? 100 : 1;
            $sa = 0.0;
            $sb = 0.0;
            $tage = 0;
            foreach (abfrage($sql, $params, $id) as $r) {
                $jahre[(string)$r['jahr']] = [
                    'tage' => (int)$r['tage'],
                    'wert' => (float)$r['sb'] > 0 ? $faktor * (float)$r['sa'] / (float)$r['sb'] : null,
                ];
                $sa += (float)$r['sa'];
                $sb += (float)$r['sb'];
                $tage += (int)$r['tage'];
            }
            $gesamt = ['tage' => $tage, 'wert' => $sb > 0 ? $faktor * $sa / $sb : null];
            break;

        case 'rekord':
            $zeilen = abfrage(
                "SELECT e.datum, ({$s['ausdruck']}) AS wert FROM energie_tag e $filter ORDER BY e.datum",
                $params, $id
            );
            $max = ($s['richtung'] ?? 'max') !== 'min';
            $rekord = function (array $z) use ($max) {
                $best = ['tage' => 0, 'wert' => null, 'datum' => null];
                foreach ($z as $r) {
                    if ($r['wert'] === null) {
                        continue;
                    }
                    $best['tage']++;
                    $v = (float)$r['wert'];
                    if ($best['wert'] === null || ($max ? $v > $best['wert'] : $v < $best['wert'])) {
                        $best['wert'] = $v;
                        $best['datum'] = (string)$r['datum'];
                    }
                }
                return $best;
            };
            foreach (nach_jahr($zeilen) as $j => $z) {
                $jahre[(string)$j] = $rekord($z);
            }
            $gesamt = $rekord($zeilen);
            break;

        case 'serie':
            $zeilen = abfrage(
                "SELECT e.datum, CASE WHEN {$s['bedingung']} THEN 1 ELSE 0 END AS ok
                   FROM energie_tag e $filter ORDER BY e.datum",
                $params, $id
            );
            foreach (nach_jahr($zeilen) as $j => $z) {
                $jahre[(string)$j] = ['tage' => count($z)] + laengste_serie($z);
            }
            $gesamt = ['tage' => count($zeilen)] + laengste_serie($zeilen);
            break;

        default:
            fehler(500, "Statistik '$id': unbekannte Art '$art'");
    }

    foreach (array_keys($jahre) as $j) {
        $alleJahre[$j] = true;
    }

    $ergebnis[] = [
        'id'           => $id,
        'gruppe'       => $s['gruppe'] ?? '',
        'art'          => $art,
        'titel'        => $s['titel'],
        'beschreibung' => $s['beschreibung'] ?? '',
        'einheit'      => $s['einheit'] ?? '',
        'jahre'        => (object)$jahre,
        'gesamt'       => $gesamt,
    ];
}

$jahre = array_map('strval', array_keys($alleJahre));
sort($jahre);

json_antwort([
    'monat'       => $monat,
    'jahre'       => $jahre,
    'statistiken' => $ergebnis,
]);
