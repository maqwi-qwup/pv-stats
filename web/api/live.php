<?php
// Live-Werte direkt vom RCT-Wechselrichter (RCT-Protokoll über TCP, Port 8899).
// Aufruf: api/live.php   ->  JSON mit Leistungen in W, Batteriestand in %, Tageswerte in kWh
//
// - Mehrere Browser teilen sich eine Abfrage: Das Ergebnis wird CACHE_SEK Sekunden
//   zwischengespeichert, damit der Wechselrichter nicht mehrfach gleichzeitig gefragt wird.
// - Ist der Wechselrichter nicht erreichbar, kommt die letzte Zeile aus `messwerte`
//   (quelle = "datenbank", mit Stand).
// Einstellungen: inc/config.php  (rct_host, optional rct_port)

declare(strict_types=1);
require __DIR__ . '/../inc/db.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

const CACHE_SEK = 4;

// Objekt-IDs (wie sammler/rct_lesen.py)
const RCT_WERTE = [
    'pv_a'              => 0xB5317B78, // dc_conv.dc_conv_struct[0].p_dc   W
    'pv_b'              => 0xAA9AA253, // dc_conv.dc_conv_struct[1].p_dc   W
    'ac'                => 0xDB2D69AE, // g_sync.p_ac_sum_lp               W
    'haus'              => 0x1AC87AA0, // g_sync.p_ac_load_sum_lp          W
    'netz'              => 0x91617C58, // g_sync.p_ac_grid_sum_lp          W (+ Bezug, - Einspeisung)
    'batterie'          => 0x400F015B, // g_sync.p_acc_lp                  W
    'soc'               => 0x959930BF, // battery.soc                      0..1
    'heute_pv_a'        => 0x2AE703F2, // energy.e_dc_day[0]               Wh
    'heute_pv_b'        => 0xFBF3CE97, // energy.e_dc_day[1]               Wh
    'heute_haus'        => 0x2F3C1D7D, // energy.e_load_day                Wh
    'heute_einspeisung' => 0x3C87C4F5, // energy.e_grid_feed_day           Wh
    'heute_bezug'       => 0x867DEF7D, // energy.e_grid_load_day           Wh
];

// ---------------------------------------------------------------- Protokoll

function rct_crc16(string $d): int
{
    if (strlen($d) & 1) {
        $d .= "\0";
    }
    $crc = 0xFFFF;
    $n = strlen($d);
    for ($i = 0; $i < $n; $i++) {
        $crc ^= ord($d[$i]) << 8;
        for ($k = 0; $k < 8; $k++) {
            $crc = ($crc & 0x8000) ? (($crc << 1) ^ 0x1021) : ($crc << 1);
            $crc &= 0xFFFF;
        }
    }
    return $crc;
}

function rct_anfrage(int $oid): string
{
    $body = pack('CCN', 0x01, 4, $oid);       // READ, Länge 4, Objekt-ID
    $body .= pack('n', rct_crc16($body));
    $out = '+';
    $n = strlen($body);
    for ($i = 0; $i < $n; $i++) {
        if ($body[$i] === '+' || $body[$i] === '-') {
            $out .= '-';                       // Escape
        }
        $out .= $body[$i];
    }
    return $out;
}

final class RctParser
{
    private string $buf = '';
    private bool $aktiv = false;
    private bool $esc = false;

    /** @return array<int, array{0:int,1:string}> fertige Frames [oid, payload] */
    public function futter(string $daten): array
    {
        $frames = [];
        $n = strlen($daten);
        for ($i = 0; $i < $n; $i++) {
            $c = $daten[$i];
            if (!$this->aktiv) {
                if ($c === '+') {
                    $this->aktiv = true;
                    $this->esc = false;
                    $this->buf = '';
                }
                continue;
            }
            if ($this->esc) {
                $this->buf .= $c;
                $this->esc = false;
            } elseif ($c === '-') {
                $this->esc = true;
                continue;
            } elseif ($c === '+') {
                $this->buf = '';
                continue;
            } else {
                $this->buf .= $c;
            }
            $f = $this->fertig();
            if ($f !== null) {
                $frames[] = $f;
            }
        }
        return $frames;
    }

    private function fertig(): ?array
    {
        $b = $this->buf;
        $l = strlen($b);
        if ($l < 2) {
            return null;
        }
        $cmd = ord($b[0]);
        if ($cmd === 0x06) {                   // LONG_RESPONSE: 2 Byte Länge
            if ($l < 3) {
                return null;
            }
            $len = unpack('n', substr($b, 1, 2))[1];
            $kopf = 3;
        } else {
            $len = ord($b[1]);
            $kopf = 2;
        }
        $gesamt = $kopf + $len + 2;
        if ($l < $gesamt) {
            return null;
        }
        $this->aktiv = false;
        $r = substr($b, 0, $gesamt);
        if (rct_crc16(substr($r, 0, -2)) !== unpack('n', substr($r, -2))[1]) {
            return null;                       // Prüfsumme falsch
        }
        if (($cmd !== 0x05 && $cmd !== 0x06) || $len < 4) {
            return null;
        }
        $oid = unpack('N', substr($r, $kopf, 4))[1];
        return [$oid, substr($r, $kopf + 4, $len - 4)];
    }
}

/** Liest die Float-Werte; fehlende Antworten fehlen im Ergebnis. */
function rct_lesen(string $host, int $port, array $oids, float $frist = 4.0): array
{
    $fp = @stream_socket_client("tcp://$host:$port", $errno, $errstr, 2.0);
    if (!$fp) {
        // Adresse nur ins Apache-Log, nicht in die Antwort an den Browser
        error_log("pv-stats live: keine Verbindung zu $host:$port ($errstr)");
        throw new RuntimeException('keine Verbindung zum Wechselrichter');
    }
    stream_set_blocking($fp, false);
    $nachOid = array_flip($oids);
    $parser = new RctParser();
    $werte = [];
    $ende = microtime(true) + $frist;
    try {
        foreach ($oids as $name => $oid) {
            fwrite($fp, rct_anfrage($oid));
            $bis = min($ende, microtime(true) + 1.5);
            while (!array_key_exists($name, $werte) && ($rest = $bis - microtime(true)) > 0) {
                $r = [$fp];
                $w = $e = null;
                if (@stream_select($r, $w, $e, (int)$rest, (int)(fmod($rest, 1.0) * 1e6)) < 1) {
                    break;
                }
                $d = fread($fp, 4096);
                if ($d === false || $d === '') {
                    if (feof($fp)) {
                        break 2;
                    }
                    continue;
                }
                foreach ($parser->futter($d) as [$o, $payload]) {
                    if (isset($nachOid[$o]) && strlen($payload) === 4) {
                        $werte[$nachOid[$o]] = unpack('G', $payload)[1]; // Float big-endian
                    }
                }
            }
            if (microtime(true) >= $ende) {
                break;
            }
        }
    } finally {
        fclose($fp);
    }
    return $werte;
}

// ---------------------------------------------------------------- Aufbereitung

function runde(?float $v, int $stellen = 0): ?float
{
    return $v === null ? null : round($v, $stellen);
}

function aus_wechselrichter(array $w): array
{
    $g = fn(string $k): ?float => isset($w[$k]) ? (float)$w[$k] : null;
    $kwh = fn(?float $wh): ?float => $wh === null ? null : round(abs($wh) / 1000, 2);
    $pvA = $g('pv_a');
    $pvB = $g('pv_b');
    $hA = $g('heute_pv_a');
    $hB = $g('heute_pv_b');
    return [
        'pv_a'     => runde($pvA),
        'pv_b'     => runde($pvB),
        'pv'       => ($pvA === null && $pvB === null) ? null : round(($pvA ?? 0) + ($pvB ?? 0)),
        'ac'       => runde($g('ac')),
        'haus'     => runde($g('haus')),
        'netz'     => runde($g('netz')),
        'batterie' => runde($g('batterie')),
        'soc'      => $g('soc') === null ? null : round($g('soc') * 100, 1),
        'heute'    => [
            'pv'          => ($hA === null && $hB === null) ? null : $kwh(($hA ?? 0) + ($hB ?? 0)),
            'haus'        => $kwh($g('heute_haus')),
            'einspeisung' => $kwh($g('heute_einspeisung')),
            'bezug'       => $kwh($g('heute_bezug')),
        ],
    ];
}

function aus_datenbank(): ?array
{
    $z = db()->query(
        'SELECT ts_utc, power_total, power_solar_a, power_solar_b, ac_power_total, consumption,
                grid_power, battery_power, state_of_charge
           FROM messwerte ORDER BY ts_utc DESC LIMIT 1'
    )->fetch(PDO::FETCH_ASSOC);
    if (!$z) {
        return null;
    }
    $w = fn($kw) => $kw === null ? null : round((float)$kw * 1000);
    return [
        'pv_a'     => $w($z['power_solar_a']),
        'pv_b'     => $w($z['power_solar_b']),
        'pv'       => $w($z['power_total']),
        'ac'       => $w($z['ac_power_total']),
        'haus'     => $w($z['consumption']),
        'netz'     => $w($z['grid_power']),
        'batterie' => $w($z['battery_power']),
        'soc'      => $z['state_of_charge'] === null ? null : round((float)$z['state_of_charge'], 1),
        'heute'    => null,
        'stand'    => gmdate('Y-m-d\TH:i:s\Z', strtotime($z['ts_utc'] . ' UTC')),
    ];
}

// ---------------------------------------------------------------- Ablauf

$cfg = config();
if (empty($cfg['rct_host'])) {
    fehler(500, 'rct_host fehlt in inc/config.php');
}

// Zwischenspeicher: eine Abfrage für alle Browser
$cache = sys_get_temp_dir() . '/rct_live_cache.json';
$sperre = fopen($cache . '.lock', 'c');
if ($sperre) {
    flock($sperre, LOCK_EX);
}
clearstatcache(true, $cache);
if (is_file($cache) && time() - filemtime($cache) < CACHE_SEK) {
    $inhalt = file_get_contents($cache);
    if ($inhalt !== false) {
        echo $inhalt;
        exit;
    }
}

$fehler = null;
try {
    $roh = rct_lesen((string)$cfg['rct_host'], (int)($cfg['rct_port'] ?? 8899), RCT_WERTE);
    if (!$roh) {
        throw new RuntimeException('keine Antwort vom Wechselrichter');
    }
    $daten = aus_wechselrichter($roh) + ['quelle' => 'wechselrichter', 'stand' => gmdate('Y-m-d\TH:i:s\Z')];
} catch (Throwable $e) {
    $fehler = $e->getMessage();
    try {
        $daten = aus_datenbank();
    } catch (Throwable $e2) {
        $daten = null;
    }
    if ($daten === null) {
        fehler(503, $fehler);
    }
    $daten += ['quelle' => 'datenbank', 'hinweis' => $fehler];
}

$json = json_encode($daten, JSON_UNESCAPED_UNICODE);
if ($fehler === null) {
    @file_put_contents($cache, $json, LOCK_EX);
}
echo $json;
