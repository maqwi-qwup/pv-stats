<?php
// Gemeinsame Hilfsfunktionen für die JSON-Schnittstellen.
// Läuft ab PHP 7.4.

// Einstellungen aus inc/config.php
function config()
{
    static $c = null;
    if ($c === null) {
        $datei = __DIR__ . '/config.php';
        if (!is_file($datei)) {
            fehler(500, 'inc/config.php fehlt (Vorlage: inc/config.example.php)');
        }
        $c = require $datei;
    }
    return $c;
}

function db()
{
    static $pdo = null;
    if ($pdo !== null) {
        return $pdo;
    }
    $c = config();

    $dsn = $c['dsn'] ?? sprintf(
        'mysql:unix_socket=%s;dbname=%s;charset=utf8mb4',
        $c['socket'] ?? '/run/mysqld/mysqld.sock',
        $c['dbname'] ?? 'pvstats'
    );

    try {
        $pdo = new PDO($dsn, $c['user'] ?? null, $c['pass'] ?? null, [
            PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
    } catch (PDOException $e) {
        error_log('pv-stats DB: ' . $e->getMessage());
        fehler(500, 'Keine Verbindung zur Datenbank (Details im Apache-Fehlerlog)');
    }
    return $pdo;
}

function json_antwort(array $daten)
{
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($daten, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION);
    exit;
}

function fehler($code, $meldung)
{
    http_response_code($code);
    json_antwort(['fehler' => $meldung]);
}

// Liest ?datum=JJJJ-MM-TT und prüft es streng.
function datum_param($name = 'datum')
{
    $s = isset($_GET[$name]) ? (string)$_GET[$name] : '';
    $d = DateTimeImmutable::createFromFormat('!Y-m-d', $s);
    if (!$d || $d->format('Y-m-d') !== $s) {
        fehler(400, "Ungültiges Datum '$s' (erwartet JJJJ-MM-TT)");
    }
    return $d;
}

// DECIMAL kommt als String aus der DB; für JSON in Zahl umwandeln.
function zahl($wert)
{
    return $wert === null ? null : (float)$wert;
}

// Erster und letzter Tag mit Daten in einer Tabelle.
function datenbereich($tabelle)
{
    $r = db()->query("SELECT MIN(datum) AS min_datum, MAX(datum) AS max_datum FROM $tabelle")->fetch();
    return [$r['min_datum'], $r['max_datum']];
}
