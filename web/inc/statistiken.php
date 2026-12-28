<?php
// Definition der Statistiken für die Seite "Statistik".
// Neue Statistik: einen Eintrag ergänzen. Die Reihenfolge hier ist die
// Reihenfolge auf der Seite; "gruppe" ergibt die Zwischenüberschriften.
//
// Spalten in energie_tag (kWh pro Tag), Tabellenkürzel e:
//   generation, ac_production, consumption, self_consumption,
//   external_energy, grid_provided, grid_consumed
//
// Arten ("art"):
//
//   zaehlen      Anzahl Tage, die "bedingung" erfüllen.
//                quelle 'energie'  : bedingung = SQL über die Spalten oben.
//                quelle 'messwerte': "tageswert" fasst die Messwerte eines
//                                    Tages zusammen (z. B. MIN(state_of_charge)),
//                                    "bedingung" prüft ihn als `wert`. Nur
//                                    vollständige Tage (>= 276 belegte
//                                    5-Minuten-Intervalle).
//   quote        SUM(zaehler) / SUM(nenner) in %, über alle Tage des Zeitraums.
//   durchschnitt Mittelwert von "ausdruck" pro Tag, mit "einheit".
//   rekord       Größter ("richtung" => 'max') oder kleinster ('min') Tageswert
//                von "ausdruck", mit Datum.
//   serie        Längste Folge aufeinanderfolgender Tage, die "bedingung" erfüllen.
//
// Die Arten quote, durchschnitt, rekord und serie nutzen energie_tag.

return [
    // ---- Anzahl Tage ---------------------------------------------------
    [
        'id'           => 'netzbezug_unter_1',
        'gruppe'       => 'Anzahl Tage',
        'art'          => 'zaehlen',
        'quelle'       => 'energie',
        'titel'        => 'Tage mit Netzbezug unter 1 kWh',
        'beschreibung' => 'Netzbezug < 1 kWh',
        'bedingung'    => 'grid_consumed < 1',
    ],
    [
        'id'           => 'einspeisung_ueber_1',
        'gruppe'       => 'Anzahl Tage',
        'art'          => 'zaehlen',
        'quelle'       => 'energie',
        'titel'        => 'Tage mit Netzeinspeisung über 1 kWh',
        'beschreibung' => 'Einspeisung > 1 kWh',
        'bedingung'    => 'grid_provided > 1',
    ],
    [
        'id'           => 'verbrauch_ueber_erzeugung',
        'gruppe'       => 'Anzahl Tage',
        'art'          => 'zaehlen',
        'quelle'       => 'energie',
        'titel'        => 'Tage mit Verbrauch größer als Erzeugung',
        'beschreibung' => 'Verbrauch > PV-Erzeugung',
        'bedingung'    => 'consumption > generation',
    ],
    [
        'id'           => 'dunkelflaute',
        'gruppe'       => 'Anzahl Tage',
        'art'          => 'zaehlen',
        'quelle'       => 'energie',
        'titel'        => 'Dunkelflaute-Tage',
        'beschreibung' => 'PV-Erzeugung unter 10 % des Tagesdurchschnitts im selben Monat',
        'bedingung'    => 'e.generation < 0.1 * (SELECT AVG(m.generation) FROM energie_tag m
                                                   WHERE SUBSTR(m.datum, 1, 7) = SUBSTR(e.datum, 1, 7))',
    ],
    [
        'id'           => 'soc_nie_unter_10',
        'gruppe'       => 'Anzahl Tage',
        'art'          => 'zaehlen',
        'quelle'       => 'messwerte',
        'titel'        => 'Tage, an denen der Batteriestand nicht unter 10 % fällt',
        'beschreibung' => 'Kleinster Batteriestand des Tages ≥ 10 % (nur vollständige Tage)',
        'tageswert'    => 'MIN(state_of_charge)',
        'bedingung'    => 'wert >= 10',
    ],

    // ---- Quoten und Durchschnitte -------------------------------------
    [
        'id'           => 'autarkie',
        'gruppe'       => 'Quoten und Durchschnitte',
        'art'          => 'quote',
        'titel'        => 'Autarkiegrad',
        'beschreibung' => 'Anteil des Verbrauchs, der nicht aus dem Netz kommt: (Verbrauch − Netzbezug) / Verbrauch',
        'zaehler'      => 'consumption - grid_consumed',
        'nenner'       => 'consumption',
    ],
    [
        'id'           => 'eigenverbrauchsquote',
        'gruppe'       => 'Quoten und Durchschnitte',
        'art'          => 'quote',
        'titel'        => 'Eigenverbrauchsquote',
        'beschreibung' => 'Anteil der Erzeugung, der nicht eingespeist wird: (PV-Erzeugung − Einspeisung) / PV-Erzeugung',
        'zaehler'      => 'generation - grid_provided',
        'nenner'       => 'generation',
    ],
    [
        'id'           => 'erzeugung_pro_tag',
        'gruppe'       => 'Quoten und Durchschnitte',
        'art'          => 'durchschnitt',
        'titel'        => 'Durchschnittliche PV-Erzeugung pro Tag',
        'beschreibung' => 'Mittelwert über alle Tage mit Daten; mit Monatsfilter je Monat',
        'ausdruck'     => 'generation',
        'einheit'      => 'kWh/Tag',
    ],

    // ---- Rekorde -------------------------------------------------------
    [
        'id'           => 'rekord_erzeugung',
        'gruppe'       => 'Rekorde',
        'art'          => 'rekord',
        'titel'        => 'Höchste PV-Erzeugung an einem Tag',
        'beschreibung' => 'Klick auf das Datum öffnet den Tagesverlauf',
        'ausdruck'     => 'generation',
        'richtung'     => 'max',
        'einheit'      => 'kWh',
    ],
    [
        'id'           => 'rekord_verbrauch',
        'gruppe'       => 'Rekorde',
        'art'          => 'rekord',
        'titel'        => 'Höchster Verbrauch an einem Tag',
        'beschreibung' => '',
        'ausdruck'     => 'consumption',
        'richtung'     => 'max',
        'einheit'      => 'kWh',
    ],
    [
        'id'           => 'rekord_netzbezug',
        'gruppe'       => 'Rekorde',
        'art'          => 'rekord',
        'titel'        => 'Höchster Netzbezug an einem Tag',
        'beschreibung' => '',
        'ausdruck'     => 'grid_consumed',
        'richtung'     => 'max',
        'einheit'      => 'kWh',
    ],

    // ---- Serien --------------------------------------------------------
    [
        'id'           => 'serie_netzbezug_unter_1',
        'gruppe'       => 'Serien',
        'art'          => 'serie',
        'titel'        => 'Längste Serie mit Netzbezug unter 1 kWh',
        'beschreibung' => 'Aufeinanderfolgende Tage; je Jahr nur innerhalb des Jahres gezählt',
        'bedingung'    => 'grid_consumed < 1',
    ],
];
