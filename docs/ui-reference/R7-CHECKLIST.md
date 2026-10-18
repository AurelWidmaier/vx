# R7 – Anti-„KI-Look“-Checkliste

Stand 2026-10-18. Die ursprüngliche Liste („Auftrag, Abschnitt 8“) liegt nicht im Repository; diese Fassung
fasst die üblichen Kennzeichen zusammen und bewertet den aktuellen Code (Styles `src/app/theme.css`,
`src/ui/ui.css`, Texte `src/app/locales`). Ziel: jede Frage „nein“.

| # | Kennzeichen eines „KI-Looks“ | Befund | Antwort |
|---|---|---|---|
| 1 | Verläufe als Dekoration | Nur das Startseiten-Banner (wie Vorlage 174646) und ein sehr schwacher Schimmer oben auf der Startseite; im Editor keine | nein |
| 2 | Glow, weiche Schatten, Neon-Ränder | Ebenen trennen sich über Flächenfarbe und 1-px-Linien; einziger Schatten ist ein 1-px-Rand bei Pop-ups | nein |
| 3 | Glas-/Blur-Effekte | keine (`backdrop-filter` kommt nicht vor) | nein |
| 4 | Mehr als ein Akzent oder Akzent auf großen Flächen | Ein Blau, nur an Zuständen (aktiver Reiter, Auswahl, Fokus, Schalter, Primärknopf, Ablegen, Abspielzeit). R7 entfernt: Akzent an Hinweis-Schildern der Medienkacheln, an der Überschrift „Wiederherstellen“ und am Hover der Projektkacheln | nein |
| 5 | Übergroße Radien, alles als Pille | Radien 2–8 px aus Tokens; Pillen nur bei Chips und Schaltern | nein |
| 6 | Emoji oder Zier-Icons | keine Emoji in Texten; Icons nur mit Funktion | nein |
| 7 | Großbuchstaben-Labels, Sperrschrift | nur die Wortmarke „VX“ und die winzige App-Zeile im Toast | nein |
| 8 | Zentrierte Hero-Texte, Marketing-Floskeln | Texte sagen, was passiert („Arbeitskopie wird erstellt …“); einziges zentriertes Element ist der Banner-Knopf | nein |
| 9 | Platzhalter (Lorem, Fake-Daten), tote Knöpfe ohne Erklärung | Noch nicht gebaute Werkzeuge sind deaktiviert und sagen im Tooltip „kommt mit M…“ (Entscheidung R-Plan) | nein |
| 10 | Uneinheitliche Abstände/Größen | Maße aus den Referenzen gemessen (MEASUREMENTS.md, Clip nach timeline-ziel.png), Farben/Abstände nur über Tokens (`check-tokens`) | nein |
| 11 | Zu viele Schriftgrößen/-gewichte | 10/11/12/13 px plus zwei gemessene Ausnahmen (Toast-Titel 15, Banner 22) als Tokens; Gewichte 400/500/600 | nein |
| 12 | Verspielte Animationen (Bounce, lange Fades) | 100–170 ms, `prefers-reduced-motion` schaltet alles ab; einzige Bewegung mit Bedeutung: Clips gleiten 120 ms | nein |
| 13 | Karten in Karten, viele Rahmen | Karten nur auf Panel-Ebene (6-px-Fuge), innen Flächen und Linien | nein |
| 14 | Bunte Icons in Navigation/Werkzeugleisten | Icons einfarbig; Farbe nur für Status (Fehler, Warnung) | nein |
| 15 | Zu wenig Informationsdichte („Luft“) | Dichte wie die Vorlage (Zeilen 32/38 px, Schrift 11 px) | nein |

## Regression (Abnahme R7)

- Tonlinie, Undo/Redo, Tastenkürzel: abgedeckt durch die Vitest-Suiten (`waveform-style`, `history`, `clips`,
  `params`, `toast-store`, `view-store`) und `npm run check`.
- Vorher/Nachher: `ist-gesamt.png` (vorher) gegen einen Vollbild-Screenshot nach R7 (`progress/08-r7-gesamt.png`).
