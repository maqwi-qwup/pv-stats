#!/usr/bin/env python3
"""
Liest aktuelle Werte direkt von einem RCT-Power-Wechselrichter im Heimnetz.

Braucht nur die Python-Standardbibliothek (kein pip).
Protokoll: RCT "Serial Communication Protocol" über TCP, Port 8899.

Aufruf:
    python3 rct_lesen.py 192.168.x.y            # Werte als Tabelle
    python3 rct_lesen.py 192.168.x.y --json     # Werte als JSON
"""
import argparse
import fcntl
import json
import socket
import struct
import sys
import time

START = 0x2B   # '+'
ESCAPE = 0x2D  # '-'
CMD_READ = 0x01
CMD_RESPONSE = 0x05
CMD_LONG_RESPONSE = 0x06

# Objekt-IDs (aus der rctclient-Registry). Leistungen in W, SOC als 0..1.
WERTE = {
    "power_solar_a":   (0xB5317B78, "PV-Generator A", "W"),
    "power_solar_b":   (0xAA9AA253, "PV-Generator B", "W"),
    "ac_power_total":  (0xDB2D69AE, "AC-Leistung", "W"),
    "consumption":     (0x1AC87AA0, "Hausverbrauch", "W"),
    "grid_power":      (0x91617C58, "Netz", "W"),
    "battery_power":   (0x400F015B, "Batterie", "W"),
    "state_of_charge": (0x959930BF, "Batteriestand (0..1)", ""),
    "external_power":  (0xE96F1844, "Externe Leistung (S0)", "W"),
}


def crc16(data: bytes) -> int:
    """CRC16-CCITT wie im RCT-Protokoll (bei ungerader Länge mit 0 auffüllen)."""
    buf = bytearray(data)
    if len(buf) & 1:
        buf.append(0)
    crc = 0xFFFF
    for b in buf:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else (crc << 1)
            crc &= 0xFFFF
    return crc


def lese_anfrage(oid: int) -> bytes:
    body = struct.pack(">BBI", CMD_READ, 4, oid)
    body += struct.pack(">H", crc16(body))
    out = bytearray([START])
    for b in body:
        if b in (START, ESCAPE):
            out.append(ESCAPE)
        out.append(b)
    return bytes(out)


class Parser:
    """Zerlegt den Bytestrom vom Wechselrichter in Antwort-Frames."""

    def __init__(self):
        self.buf = bytearray()
        self.aktiv = False
        self.esc = False

    def futter(self, daten: bytes):
        """Gibt fertige Frames als (oid, payload) zurück."""
        frames = []
        for b in daten:
            if not self.aktiv:
                if b == START:
                    self.aktiv, self.esc, self.buf = True, False, bytearray()
                continue
            if self.esc:
                self.buf.append(b)
                self.esc = False
            elif b == ESCAPE:
                self.esc = True
                continue
            elif b == START:          # neuer Frame beginnt, alten verwerfen
                self.buf = bytearray()
                continue
            else:
                self.buf.append(b)
            f = self._fertig()
            if f is not None:
                frames.append(f)
        return frames

    def _fertig(self):
        buf = self.buf
        if len(buf) < 2:
            return None
        cmd = buf[0]
        if cmd == CMD_LONG_RESPONSE:
            if len(buf) < 3:
                return None
            laenge, kopf = struct.unpack(">H", buf[1:3])[0], 3
        else:
            laenge, kopf = buf[1], 2
        gesamt = kopf + laenge + 2
        if len(buf) < gesamt:
            return None
        self.aktiv = False
        rahmen = bytes(buf[:gesamt])
        if crc16(rahmen[:-2]) != struct.unpack(">H", rahmen[-2:])[0]:
            return None  # Prüfsumme falsch, verwerfen
        if cmd not in (CMD_RESPONSE, CMD_LONG_RESPONSE) or laenge < 4:
            return None
        oid = struct.unpack(">I", rahmen[kopf:kopf + 4])[0]
        return oid, rahmen[kopf + 4:-2]


def lese_werte(host: str, port: int = 8899, timeout: float = 3.0, werte: dict = None) -> dict:
    """Liest die Werte aus `werte` (Standard: WERTE). Fehlende Antwort = None."""
    ergebnis = {}
    with socket.create_connection((host, port), timeout=timeout) as sock:
        parser = Parser()
        for name, (oid, _, _) in (werte or WERTE).items():
            sock.sendall(lese_anfrage(oid))
            ende = time.monotonic() + timeout
            wert = None
            while wert is None and time.monotonic() < ende:
                sock.settimeout(max(0.1, ende - time.monotonic()))
                try:
                    daten = sock.recv(1024)
                except socket.timeout:
                    break
                if not daten:
                    raise ConnectionError("Verbindung vom Wechselrichter getrennt")
                for f_oid, payload in parser.futter(daten):
                    if f_oid == oid and len(payload) == 4:
                        wert = struct.unpack(">f", payload)[0]
            ergebnis[name] = wert
    return ergebnis


def main():
    ap = argparse.ArgumentParser(description="Werte vom RCT-Wechselrichter lesen")
    ap.add_argument("host", help="IP-Adresse oder Name des Wechselrichters")
    ap.add_argument("--port", type=int, default=8899)
    ap.add_argument("--json", action="store_true", help="Ausgabe als JSON")
    args = ap.parse_args()

    try:
        werte = lese_werte(args.host, args.port)
    except OSError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)

    if args.json:
        print(json.dumps(werte, indent=2))
        return
    for name, (_, text, einheit) in WERTE.items():
        w = werte.get(name)
        s = "keine Antwort" if w is None else f"{w:10.1f} {einheit}"
        if name == "state_of_charge" and w is not None:
            s = f"{w * 100:10.1f} %"
        print(f"{text:22} {s}")


# --- Zeitreihen aus dem Logger des Wechselrichters ---------------------------

CMD_WRITE = 0x02


def schreib_anfrage(oid: int, payload: bytes) -> bytes:
    body = struct.pack(">BBI", CMD_WRITE, 4 + len(payload), oid) + payload
    body += struct.pack(">H", crc16(body))
    out = bytearray([START])
    for b in body:
        if b in (START, ESCAPE):
            out.append(ESCAPE)
        out.append(b)
    return bytes(out)


def _frage(sock, parser, oid, ts, timeout):
    """Eine Anfrage; gibt die passende Antwort (Payload) oder None zurück."""
    sock.sendall(schreib_anfrage(oid, struct.pack(">i", ts)))
    ende = time.monotonic() + timeout
    while time.monotonic() < ende:
        sock.settimeout(max(0.1, ende - time.monotonic()))
        try:
            daten = sock.recv(4096)
        except socket.timeout:
            return None
        if not daten:
            raise ConnectionError("Verbindung vom Wechselrichter getrennt")
        for f_oid, payload in parser.futter(daten):
            # nur die Antwort auf genau diese Anfrage (Zeitstempel-Echo)
            if (f_oid == oid and len(payload) >= 4 and len(payload) % 8 == 4
                    and struct.unpack(">I", payload[:4])[0] == ts & 0xFFFFFFFF):
                return payload
    return None


# Wie weit zurück nach einer leeren Antwort noch nachgefragt wird (Sekunden)
SPRUENGE = (3600, 6 * 3600, 86400, 3 * 86400, 7 * 86400)


def lese_zeitreihe_mit_grund(sock, parser, oid, bis_ts, ab_ts, timeout=5.0,
                             max_anfragen=500, versuche=3, info=None):
    """Liest Logger-Einträge {unix_ts: wert} rückwärts ab `bis_ts` bis `ab_ts`.

    Anfrage: Unix-Zeitstempel als INT32 an die Objekt-ID schreiben; die Antwort
    wiederholt diesen Zeitstempel und enthält danach Paare (UINT32 Zeitstempel,
    FLOAT Wert) von Einträgen vor diesem Zeitpunkt.

    Eine leere Antwort heißt nicht sicher "Speicher zu Ende": Es wird mehrmals
    neu gefragt und dann weiter zurück (SPRUENGE). Erst wenn auch das nichts
    liefert, gilt der Speicher als zu Ende.

    Gibt (eintraege, grund) zurück; grund: "zeitraum" (ab_ts erreicht),
    "speicherende", "keine_antwort" oder "anfragelimit". In `info` (dict)
    werden leere Antworten und übersprungene Lücken gezählt.
    """
    if info is None:
        info = {}
    info.setdefault("leer", 0)
    info.setdefault("luecken", 0)
    eintraege = {}
    ts = int(bis_ts)
    anfragen = 0
    while anfragen < max_anfragen:
        neu, antwort = {}, None
        for versuch in range(versuche):
            anfragen += 1
            antwort = _frage(sock, parser, oid, ts, timeout)
            if antwort is None:
                continue
            neu = {}
            for i in range(4, len(antwort), 8):
                t, w = struct.unpack(">If", antwort[i:i + 8])
                if t not in eintraege and t < ts:
                    neu[t] = w
            if neu:
                break
            info["leer"] += 1
            time.sleep(0.3 * (versuch + 1))
        if antwort is None and not neu:
            return _ab(eintraege, ab_ts), "keine_antwort"
        if not neu:
            # weiter zurück nachfragen
            for sprung in SPRUENGE:
                probe = max(ts - sprung, ab_ts + 1)
                if probe >= ts:
                    break
                anfragen += 1
                antwort = _frage(sock, parser, oid, probe, timeout)
                if antwort and len(antwort) > 4:
                    neu = {}
                    for i in range(4, len(antwort), 8):
                        t, w = struct.unpack(">If", antwort[i:i + 8])
                        if t not in eintraege and t < probe:
                            neu[t] = w
                    if neu:
                        info["luecken"] += 1
                        # Bereich zwischen probe und ts erneut von oben lesen
                        break
                if probe == ab_ts + 1:
                    break
            if not neu:
                return _ab(eintraege, ab_ts), "speicherende"
            # Lücke: von probe + Sprung-Ende her weiterlesen; zusätzlich
            # den übersprungenen Bereich nachholen
            eintraege.update(neu)
            zwischen = _lese_bereich(sock, parser, oid, ts, probe, timeout, versuche, eintraege)
            eintraege.update(zwischen)
            ts = min(neu)
            if ts <= ab_ts:
                return _ab(eintraege, ab_ts), "zeitraum"
            continue
        eintraege.update(neu)
        aeltester = min(neu)
        if aeltester <= ab_ts:
            return _ab(eintraege, ab_ts), "zeitraum"
        ts = aeltester
    return _ab(eintraege, ab_ts), "anfragelimit"


def _lese_bereich(sock, parser, oid, oben, unten, timeout, versuche, bekannt):
    """Versucht den Bereich (unten, oben) nach einer Lücke stundenweise zu füllen."""
    gefunden = {}
    t = oben
    while t > unten:
        for _ in range(versuche):
            antwort = _frage(sock, parser, oid, t, timeout)
            if antwort and len(antwort) > 4:
                for i in range(4, len(antwort), 8):
                    e, w = struct.unpack(">If", antwort[i:i + 8])
                    if unten <= e < t and e not in bekannt:
                        gefunden[e] = w
                break
        t -= 3600
    return gefunden


def _ab(eintraege, ab_ts):
    return {t: w for t, w in eintraege.items() if t >= ab_ts}


def lese_zeitreihe(sock, parser, oid, bis_ts, ab_ts, timeout=5.0, max_anfragen=500):
    """Wie lese_zeitreihe_mit_grund, gibt nur die Einträge zurück."""
    return lese_zeitreihe_mit_grund(sock, parser, oid, bis_ts, ab_ts, timeout, max_anfragen)[0]


SAMMLER_SPERRE = "/tmp/rct_sammler.lock"


class SammlerPause:
    """Hält die Lock-Datei des Sammlers, damit er (cron mit flock -n) solange
    aussetzt und den Wechselrichter nicht gleichzeitig anspricht."""

    def __init__(self, pfad=SAMMLER_SPERRE, warten=90):
        self.pfad, self.warten, self.f = pfad, warten, None

    def __enter__(self):
        self.f = open(self.pfad, "a")
        ende = time.monotonic() + self.warten
        while True:
            try:
                fcntl.flock(self.f, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return self
            except BlockingIOError:
                if time.monotonic() > ende:
                    self.f.close()
                    raise RuntimeError(f"{self.pfad} ist belegt (läuft der Sammler fest?)")
                time.sleep(1)

    def __exit__(self, *exc):
        fcntl.flock(self.f, fcntl.LOCK_UN)
        self.f.close()


if __name__ == "__main__":
    main()
