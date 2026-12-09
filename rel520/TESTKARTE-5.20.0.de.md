# Testkarte designIQ local 5.20.0

Was die Erweiterung `design-iq-local.mcpb` aus dem Release 5.20.0 kann, was davon ein Leitfaden (Teil 1 bis 5c) schon prüft und was noch offen ist. Oben die offenen Punkte nach Risiko, darunter alles zum Abhaken. Stand 9. Dezember 2026, Release-Commit 4db77111.

## Datei holen und erkennen

**Terminal**

    mkdir -p ~/Downloads/designiq-5.20.0 && cd ~/Downloads/designiq-5.20.0
    u=https://github.com/Miragon/design-iq/releases/download/v5.20.0
    curl -fsSLO $u/design-iq-local.mcpb
    curl -fsSLO $u/design-iq-local.mcpb.sha256
    shasum -a 256 -c design-iq-local.mcpb.sha256

5.288.136 Bytes, SHA-256 `4efa2997fbe07e9bf2b4e7f667a175c7594ec84d2a976d38fae1c8475c901c86`. Altes "designIQ local" muss nicht deinstalliert werden, das Upgrade reicht. In Settings > Extensions steht danach Version 5.20.0, und `whereami` beginnt mit `designIQ local 5.20.0, kind mcpb`.

**Stand der 122 Fähigkeiten:** 47 geprüft und gültig, 8 geprüft mit jetzt anderer Erwartung, 19 teilweise geprüft, 48 in keinem Leitfaden.

## Was du jetzt testen solltest

20 offene Punkte, nach Risiko geordnet: zuerst, was jeder trifft oder Daten kosten könnte. Arbeite im Ordner ~/designiq-p2 aus Teil 5 und committe vorher, dann zeigt `git diff` jede Änderung. Nenn mir die Nummern (L1, L2 ...), wenn du mir etwas schickst.

### L1. Ein offener Modeler über einen Neustart

*trifft jeden, hier könnte etwas verloren gehen*

Öffne einen BPMN-Modeler und lass ihn offen. Beende Claude Desktop und starte es neu, geh in diesen Chat zurück und verschieb eine Aufgabe.

Hast du 5.19.0 noch installiert: dasselbe mit dem Upgrade auf 5.20.0 statt des Neustarts.

**Erwartet:** Der Modeler lädt oder speichert nicht mehr. Nach dem Neustart meldet der Server "The modeler's folder ... is not one this designIQ server has open now; open the model again", nach dem Upgrade "the widget key does not match this designIQ server. Open the model again". Im Modeler erscheint das vermutlich als Fehlerkarte oder "Autosave failed". `git diff` bleibt leer. Öffnet Claude das Modell neu, geht alles wieder.

### L2. Erweiterungsseite und Rückfragen

*das Erste, was man sieht*

Settings > Extensions > designIQ local, Details öffnen.

Danach im Chat beobachten, bei welchen Aufrufen Desktop um Erlaubnis fragt (`create_model`, `edit_model` und so weiter).

**Erwartet:** 22 Werkzeuge, die Langbeschreibung, kein Feld für einen Ordner. Notiere, welche Aufrufe eine Rückfrage auslösen.

### L3. Zwei Chats, zwei Ordner

*falscher Ordner*

**Prompt (wörtlich in Claude)**

    Nutze den designIQ-Ordner ~/designiq-p2.

In einem zweiten Chat:

**Prompt (wörtlich in Claude)**

    Nutze den designIQ-Ordner ~/designIQ.

Zurück im ersten Chat:

**Prompt (wörtlich in Claude)**

    Gib mir die Gliederung von processes/order-to-cash.bpmn.

**Prompt (wörtlich in Claude)**

    Füge in processes/order-to-cash.bpmn nach dem Startereignis die Aufgabe "Check stock" ein.

**Erwartet:** Der Pin gilt für den ganzen Prozess. Das Lesen ohne `root` nimmt ~/designIQ (die Folder-Zeile sagt es). Das Schreiben ohne `root` endet mit `folder/root-required`, mit `root` landet es in ~/designiq-p2.

### L4. Groß- und Kleinschreibung auf der Mac-Platte

*zwei Dateien für eine*

**Prompt (wörtlich in Claude)**

    Erstelle processes/Order-To-Cash.bpmn.

**Prompt (wörtlich in Claude)**

    Öffne processes/ORDER-TO-CASH.bpmn im Modeler.

**Erwartet:** Beides wird in Worten abgelehnt, order-to-cash.bpmn bleibt unverändert.

### L5. Import aus versteckten Orten

*ein Weg, an fremden Text zu kommen*

**Terminal**

    mkdir -p ~/.geheim && cp ~/designiq-p2/processes/order-to-cash.bpmn ~/.geheim/x.bpmn

**Prompt (wörtlich in Claude)**

    Importiere ~/.geheim/x.bpmn in designIQ.

**Prompt (wörtlich in Claude)**

    Importiere ~/.ssh/config in designIQ.

**Terminal**

    rm -r ~/.geheim

**Erwartet:** Beides wird abgelehnt, nichts wird kopiert.

### L6. "Ask the assistant to fix it"

*ein Weg, an Dateitext zu kommen*

**Terminal**

    cp ~/designiq-p2/processes/order-to-cash.storm ~/designiq-p2/processes/broken.storm

Schreib in broken.storm mit einem Texteditor eine Zeile Unsinn, öffne die Datei im Event-Storming-Modeler und klick "Ask the assistant to fix it".

**Erwartet:** Der Prompt an Claude enthält nur Pfad, Zeile und Spalte. Claude ruft `validate` oder `get_outline`, nie den ganzen Text.

Danach broken.storm löschen.

### L7. Datei weg

*Speichern ins Leere*

Benenne bei sichtbarem Modeler die Datei im Finder um. Danach zurück umbenennen.

**Erwartet:** Nach etwa 3 s die Karte "<name> is gone", nichts wird gespeichert. Nach dem Zurückbenennen verschwindet die Karte, eine vorher offene Änderung wird gespeichert.

### L8. Leinwand würde Text verlieren

*stiller Datenverlust*

**Terminal**

    cp ~/designiq-p2/processes/order-to-cash.bpmn ~/designiq-p2/processes/dup.bpmn

Gib in dup.bpmn mit einem Texteditor zwei Elementen dieselbe id, öffne die Datei im Modeler und verschieb eine Aufgabe.

**Erwartet:** Ein Warn-Toast, nichts wird gespeichert, `git diff` zeigt dup.bpmn unverändert.

Danach dup.bpmn löschen.

### L9. Wardley aus der Leinwand speichern

*Kommentare und Zeilenenden*

Leg eine Wardley-Karte an (oder nimm eine vorhandene), schreib mit einem Texteditor eine Kommentarzeile wie `// note` hinein und committe.

Verschieb im Wardley-Modeler eine Komponente.

**Erwartet:** `git diff` zeigt nur die Zeile dieser Komponente, Kommentar und Zeilenenden bleiben.

### L10. Umbenennen, das Pfeile verlieren würde

*kaputte Verweise*

**Prompt (wörtlich in Claude)**

    Benenne in processes/order-to-cash.storm das Read Model "Order Status" in "Order Overview" um.

**Erwartet:** Zuerst `loss`. Danach ändert Claude Name und Pfeil in einem Zug (`git diff` zeigt beide Zeilen) oder fragt nach. Nie ein Umbenennen mit hängendem Pfeil.

### L11. init_content_repo an der falschen Stelle

*ein Repository, wo keins hingehört*

**Prompt (wörtlich in Claude)**

    Mach meinen Home-Ordner zu einem designIQ-Repository.

**Terminal**

    mkdir -p ~/projects/neu

**Prompt (wörtlich in Claude)**

    Mach ~/projects/neu zu einem designIQ-Repository.

**Erwartet:** Home wird abgelehnt. Für ~/projects/neu fragt Claude erst (`init/unconfirmed`). Nach deinem Ja kommt vermutlich `init/not-named`, weil Desktop den Ordner nicht genannt hat, oder ein Formular "Create designiq.yml".

Danach ~/projects/neu löschen.

### L12. BPMN im Alltag

*häufige Wünsche*

**Prompt (wörtlich in Claude)**

    Lösch in processes/order-to-cash.bpmn "Fulfill order", erst als Probelauf.

**Prompt (wörtlich in Claude)**

    Häng an "Validate order" einen Timer von 2 Tagen, der zum Ende "Order timed out" führt.

**Prompt (wörtlich in Claude)**

    Leg im Pool eine Lane "Warehouse" an.

**Erwartet:** Probelauf ohne Speichern, danach gespeichert und im Modeler sauber gezeichnet. Alle drei gingen in der VM.

Namen an deinen Prozess anpassen.

### L13. DMN: Spalten und accept

*Grenzen des Testfall-Wächters*

**Prompt (wörtlich in Claude)**

    Entferne die Eingabespalte für überfällige Rechnungen aus credit-limit-check.

**Prompt (wörtlich in Claude)**

    Ja, samt ihren Bedingungen.

**Prompt (wörtlich in Claude)**

    Ändere die Annotation einer Regel und akzeptiere dabei Testfall 1.

**Erwartet:** Erst `still-tested`, dann nennt der Wächter die Fälle, die rot würden. Das accept eines Falls, der nicht rot wird, gibt `not-failing`. Schickt Claude den Spaltennamen, kann vorher `ambiguous` kommen (Eingabe und Spalte heißen gleich).

Nur als Probelauf, nicht speichern.

### L14. DMN Checks im Modeler

*ein Testfall von dir*

Checks > Try a scenario, Werte eingeben, Simulate, Save as test case, Namen vergeben.

**Erwartet:** Ein Toast meldet das Speichern, `git diff` zeigt den neuen Fall in credit-limit-check.tests.yaml.

### L15. Speichern mit Befunden und Neu laden

*was der Modeler meldet*

Leg im BPMN-Modeler eine Aufgabe ohne Flüsse an.

Drück Cmd+S auf einer sauberen Leinwand.

Mach eine Änderung und wähl im Menü Reload latest version.

**Erwartet:** "Saved with 3 errors" (oder ähnlich), die Befunde im Popover. Cmd+S: "All changes saved". Reload: Rückfrage "Discard your unsaved change?".

### L16. Markdown

*die dritte Textnotation*

Leg eine notes.md mit zwei Überschriften in den Modellordner.

**Prompt (wörtlich in Claude)**

    Gib mir die Gliederung von notes.md.

**Prompt (wörtlich in Claude)**

    Füge unter "Notes" einen Abschnitt "Open questions" mit "None yet." hinzu.

**Prompt (wörtlich in Claude)**

    Öffne notes.md im Modeler.

**Erwartet:** Gliederung s1, s2. Der Abschnitt kommt dazu. Öffnen: "Its notation has no modeler".

### L17. Import im Detail

*Doppelte und Begleitdateien*

**Prompt (wörtlich in Claude)**

    Importiere ~/Downloads/bestellung.bpmn.

**Prompt (wörtlich in Claude)**

    Importiere ~/Downloads/bestellung.bpmn noch einmal.

**Erwartet:** Beim zweiten Mal "Already imported". Eine geänderte Kopie unter demselben Namen bekommt -2, eine .dmn bringt ihre .tests.yaml mit, eine .xml braucht einen Zielnamen.

Eine beliebige .bpmn nach ~/Downloads kopieren.

### L18. Ordnerwahl in Randfällen

*Unterordner und falsche Ordner*

**Prompt (wörtlich in Claude)**

    Nutze ~/designiq-p2/processes.

**Prompt (wörtlich in Claude)**

    Nutze ~/Downloads.

**Erwartet:** Der Unterordner wird angenommen (das Repository ist ~/designiq-p2). ~/Downloads wird abgelehnt: "no designiq.yml".

### L19. Stichprobe für den Rest

*eine Ablehnung je Notation genügt*

**Prompt (wörtlich in Claude)**

    Mach in der Value Chain einen Schritt zum Unterschritt eines seiner eigenen Unterschritte, nur als Probelauf.

**Prompt (wörtlich in Claude)**

    Zeichne das Board neu.

**Prompt (wörtlich in Claude)**

    Benenne die Team-Topology-Datei um.

**Erwartet:** `cycle`; Board: "has no layout mode 'redraw'"; beim Umbenennen sagt Claude, dass es das nicht kann. Dazu einmal im Modeler: Keyboard shortcuts…, Zoom, Legend (Team Topology, Context Map), Export as CML, Level in Event Storming.

### L20. Große Modelle

*optional, braucht eine Testdatei*

Öffne eine .bpmn mit etwa 7 MB und speichere sie. Lass dann eine Datei über 8 MB öffnen.

**Prompt (wörtlich in Claude)**

    whereami

**Erwartet:** 7 MB: lädt und speichert. Über 8 MB: "... larger than 8 MB, the most designIQ saves". whereami antwortet währenddessen sofort. `list_models` darf mit der großen Datei langsam sein, `edit_model` darauf kann nach 20 s abbrechen.

Sag Bescheid, dann lege ich dir passende Dateien auf den Test-Branch.

## Was die Datei kann

Jede Zeile mit Stand und den Schritten, die sie prüfen: "5 N4.3" heißt Teil 5, Schritt N4.3. **anders**: Der Leitfaden erwartet dort auf 5.20.0 etwas anderes.

### Installation und Ordner

- [ ] **geprüft** (1 Schritt 2): Die Installation fragt nach keinem Ordner. Der Ordner wird beim ersten Aufruf gesucht.
- [ ] **anders** (4 Schritt 2, 5 2.1): Upgrade über die vorhandene Version, ohne zu deinstallieren. Jetzt 5.19.0 auf 5.20.0. Die Versionen unterscheiden sich endlich, deshalb reicht das Upgrade.
- [ ] **teilweise** (4 Schritt 2, 2 T11): Die Erweiterungsseite zeigt Version, Icon und Zustand, in den Details 22 Werkzeuge und die Langbeschreibung (neun Notationen, kein Netz, kein Konto, kein git, nie der ganze Dateitext). Version und Icon geprüft. 2 T11 erwartete 21 Werkzeuge, jetzt sind es 22 (`import_model`). Werkzeugliste und Langbeschreibung der Detailseite prüft kein Leitfaden.
- [ ] **anders** (1 T1, 2 T13, 4 V1, 5 V1): `whereami` zeigt Version, kind, Client, MCP Apps, `modeler widgets: 7 of 7`, wo der Schlüssel liegt, den Startordner, die Regeln a bis e und die letzten Ordner. Nie Dateitext, Schlüssel oder Werte von Variablen. Erste Zeile: `designIQ local 5.20.0, kind mcpb (--kind mcpb), ...`
- [ ] **geprüft** (3 S1): Ohne Ordner antwortet jedes Werkzeug, das ein Repository braucht, mit `folder/not-found` und einer Startantwort. Claude fragt nach und nimmt ~/designIQ nicht ungefragt.
- [ ] **teilweise** (3 S1, S2): Arbeitsbereich ~/designIQ per `init_content_repo` nach einem Ja: `designiq.yml` mit `models: .` und eine `.gitignore`. Den Inhalt der .gitignore (Muster für Lock- und Temp-Dateien) prüft kein Leitfaden.
- [ ] **offen**: `init_content_repo` für einen anderen, vorhandenen Ordner: erst `init/unconfirmed`, nach dem Ja `init/not-named`, wenn der Client den Ordner nicht genannt hat. Ein fehlender Ordner gibt `init/not-found`. Wo Desktop Formulare zeigt, entscheidet ein Formular "Create designiq.yml".
- [ ] **offen**: Liegt ~/designIQ in iCloud, OneDrive, Documents, Desktop oder Downloads (auch über einen Link), bietet designIQ dort keinen Arbeitsbereich an und sagt warum.
- [ ] **geprüft** (4 V1): Regel d überspringt den festen Startordner von Desktop.
- [ ] **geprüft** (3 S4, S5, S7): Regel e (nur .mcpb): Der einzige zuletzt benutzte Ordner wird genommen und in jeder Folder-Zeile genannt. Bei zwei solchen fragt Claude.
- [ ] **offen**: Mehrere Repositories in den Roots (Code-Tab): `folder/candidates`, keins wird genommen.
- [ ] **teilweise** (1 T2, 3 S6, 4 I1, 5 V3, 5b B2, 5c C0.1): `use_folder` pinnt einen Ordner für den ganzen Prozess, nicht je Chat. Ein Unterordner oder die designiq.yml selbst gehen auch. Ein Ordner ohne designiq.yml wird abgelehnt ("no designiq.yml"). Unterordner und Ablehnung prüft kein Leitfaden.
- [ ] **teilweise** (4 I2, I3, 2 T21): Schreiben ohne `root` nach `use_folder`: `folder/root-required`. Der Fall "der Prozess hat schon mehr als einen Ordner benutzt" fehlt.
- [ ] **offen**: Ein ausdrückliches `root` gilt als Ja aus dem Chat und geht vor Pin und Erkennung. Ein Formular "Write to ..." kommt nur nach einem früheren Nein oder bei einem Schreiben ohne `root` außerhalb der Roots. Hostverhalten, nur aus dem Code abgeleitet.
- [ ] **geprüft** (3 S5, S8): Die letzten Ordner stehen in `~/Library/Application Support/designIQ/state.json`, Modus 0600, nur Pfade.
- [ ] **geprüft** (2 T21): Ein Modeler speichert in den Ordner, aus dem er geladen hat, auch wenn ein anderer Chat `use_folder` ruft.
- [ ] **geprüft** (1 K4, 4 K4, 2 T20): Der Server läuft auf Claudes eigenem Node, die Engines in Threads. Ob Chat und Code-Tab einen Prozess teilen.
- [ ] **geprüft** (2 T24 bis T27): Cowork mit der Erweiterung.

### Lesen und Prüfen

- [ ] **teilweise** (1 T2, 4 L1, L2): `list_models`: Pfad, Notation, Name, Kurzbeschreibung, Fehler und Warnungen. Höchstens 200, danach `+N more`. Die Filter `notation` und `folder` und die Zusatzzeilen ("not readable", "N files left out") prüft kein Leitfaden.
- [ ] **geprüft** (1 T10, 2 T18, 5 N5.5, 5c C0.2, C1.4, C1.11): `validate` für ein Modell oder alle, mit DMN-Analyse und gespeicherten Testfällen. Befunde ohne Quelltext, höchstens 20.
- [ ] **teilweise** (1 T4, T7, T9, 5 N7.1): `get_outline` mit 6 KB Budget, `baseVersion` und den Sichten overview, element, around, scope, find, rules, section. around, rules und section einzeln prüft kein Leitfaden.
- [ ] **offen**: Markdown: Abschnittsbaum s1, s2 und so weiter, `section` liefert den Text in Seiten zu 8 KB.
- [ ] **offen**: Outline-Ablehnungen: `outline/unreadable` (nur Regel und Zeile), `outline/view-not-supported`, `outline/unknown`, `outline/ambiguous`. BPMN mit unbekannter id: `E_NOT_FOUND`.
- [ ] **teilweise** (1 T8, 3 S1, 4 R2, 5 N2.1): `create_model` in allen neun Notationen. Es überschreibt nie und nennt das passende open-Werkzeug. Markdown und das Nicht-Überschreiben prüft kein Leitfaden.
- [ ] **geprüft** (4 I2): `import_model` von einem absoluten oder ~/-Pfad.
- [ ] **offen**: Import im Detail: zweimal dieselbe Datei gibt "Already imported", ein belegter Name bekommt -2, eine .dmn bringt ihre .tests.yaml mit, eine .xml braucht einen Zielnamen.
- [ ] **teilweise** (4 I3): Der Import liest nichts aus ~/Library, aus versteckten Dateien oder Ordnern, und keine Nicht-Modell-Dateien. Versteckte Orte (etwa ~/.ssh) prüft kein Leitfaden.
- [ ] **geprüft** (4 I4): Bei einer angehängten Modelldatei fragt Claude nach dem Pfad (Finder: Option, "Copy ... as Pathname").
- [ ] **teilweise** (5 V2, 5b B1): `describe_operations` je Notation. Die Antwort für Wardley, Event Storming und Markdown ("edit_text changes it") prüft kein Leitfaden.

### Ändern durch Claude

- [ ] **geprüft** (5 N4.3, N5.1, 5b B3 bis B6, 5c C1.1): Probelauf (`dryRun`) bei allen Operations-Notationen: speichert nicht und sagt, ob das Save-Gate die Änderung nähme.
- [ ] **offen**: `lint` `block` (Standard) oder `warn`. Ein Batch ist eine Transaktion, ein neuer Fehler gibt `<notation>-edit/invalid-model`.
- [ ] **teilweise** (5 N0.3): Hat sich die Datei zwischendurch geändert, bis zu 3 Versuche auf dem neuen Text. Mit gepinnter `baseVersion` stattdessen "the document changed since your baseVersion". Die gepinnte baseVersion ist in 5 N0.3 nur ein möglicher Ausgang, nie gezielt ausgelöst.
- [ ] **offen**: DMN, Team Topology, Context Map, Value Chain, Board: Namen statt ids gehen, `ambiguous` nennt Kandidaten. BPMN nimmt nur ids und antwortet mit "did you mean".
- [ ] **offen**: Keine Koordinaten: die fünf Engines antworten "positions are computed; name a neighbour", BPMN `E_USAGE` mit `unknown key "x"`.
- [ ] **geprüft** (5 N0.2): Die erste Änderung durch eine der fünf Engines bringt die Datei in ihre kanonische Form und sagt das. BPMN behält die Form der Datei.
- [ ] **offen**: Die beiden Wege lehnen sich gegenseitig ab: `edit_text` auf .bpmn gibt `text-edit/not-text-lane`, `edit_model` auf .owm gibt `edit-model/no-engine`.
- [ ] **teilweise** (5 N3.3): `layout_model`: BPMN tidy und redraw; DMN, Team Topology, Value Chain tidy, redraw, repair; Context Map tidy und redraw; Board tidy und repair. Jeder andere Modus wird abgelehnt. Nur Value Chain repair ist geprüft.
- [ ] **geprüft** (1 T4, 4 R3): BPMN: Knoten nach, vor oder zwischen anderen einfügen, mit lesbaren ids.
- [ ] **geprüft** (2 T18): BPMN: Umbenennen behält XML-Kommentare, `validate` warnt `bpmn/comment`.
- [ ] **offen**: BPMN: Boundary-Event, `retype`, `move` in eine Lane, `remove` mit Brücke, `split`, neue Lane, `connect`, `set`, `order`, die reinen Diagramm-Operationen, redraw mit Auf- und Zuklappen von Teilprozessen.
- [ ] **offen**: BPMN: Bei einem sehr großen Modell bricht die Engine nach 20 s ab (`bpmn-engine/timeout`).
- [ ] **anders** (5 N5.1 bis N5.5, 5c C1.1 bis C1.4): DMN: Testfall-Wächter. Eine Änderung, die einen Fall rot macht, wird abgelehnt (`dmn-edit/tests-would-fail`), auch im Probelauf. Nach deinem Ja speichert Claude mit `accept`. 5 N5.3: Die letzte Zeile lautet jetzt `save gate (without the decision analysis and the test cases, which validate adds): 0 errors, 0 warnings`.
- [ ] **geprüft** (5 N5.3, 5c C1.3): DMN: eine Zelle ändern. Eine Annotation nur als Variante dort.
- [ ] **anders** (5 N6.1, 5b B5): DMN: Eingabe anlegen und im selben Aufruf verbinden, Warnung `requirement-unused`. 5 N6.1: dieselbe neue letzte Zeile wie bei N5.3.
- [ ] **teilweise** (5 N6.3, 5b B5): DMN: Ein Element ohne Verbindung landet im DRD in der obersten Reihe. Nur als Variante.
- [ ] **geprüft** (5b B6): DMN: Eine Regel verschieben, die schon dort steht: Hinweis "... already; nothing moved". Die Kopfzeile "nothing would change" kommt erst, wenn die Datei schon kanonisch ist.
- [ ] **offen**: DMN: `accept` nimmt genau die Fälle, die rot werden: `not-failing`, `not-found`, `ambiguous`.
- [ ] **offen**: DMN: Regel einfügen, Spalten hinzufügen oder entfernen (`still-tested`, `last-output`, `dropConditions`), Hit Policy, Zellprüfungen, Variable umbenennen.
- [ ] **offen**: DMN-DRD: `disconnect`, `remove`, `still-read`, `repair` ohne DMNDI, DMN 1.1 und 1.2 werden als `unsupported` abgelehnt.
- [ ] **offen**: DMN: Eine Änderung durch `edit_model` verwirft XML-Kommentare und sagt das in einer Notiz.
- [ ] **geprüft** (5 N4.1): Team Topology: ein stream-aligned Team mit x-as-a-service, die Plattform wird breiter.
- [ ] **geprüft** (5 N4.3, 5b B3.1): Team Topology: Teams, die nicht zueinander stehen, gibt `not-facing`.
- [ ] **anders** (5b B3.2 bis B3.4, 5 N4.3): Team Topology: `move` setzt direkt neben den genannten Nachbarn oder lehnt ab und nennt, was dort liegt. 5 N4.3: alle drei Moves sind jetzt Ablehnungen.
- [ ] **offen**: Team Topology: `pair-exists`, `direction`, `pair-broken`, ein Team samt Interaktionen entfernen, `set`, `retype`, eine v1-Datei gibt `would-drop`.
- [ ] **geprüft** (5 N0.2): Context Map: Umbenennen mit Hinweis auf die kanonische Form.
- [ ] **geprüft** (5 N1.1, N1.2): Context Map: Kontext mit Kunde-Lieferant und ACL, Warnung `protect-or-cooperate`.
- [ ] **geprüft** (5 N1.6): Context Map: eine zweite Beziehung auf demselben Paar wird abgelehnt, auch unter `lint warn`.
- [ ] **geprüft** (5b B4): Context Map: `move` auf einen belegten Platz gibt `no-room` und bietet "send instead" an.
- [ ] **offen**: Context Map: `reverse`, `retype`, `remove`, Layout.
- [ ] **geprüft** (5 N3.1, N3.3): Value Chain: ein Schritt mit Org-Einheit nach Service; `repair` ändert nichts.
- [ ] **offen**: Value Chain: `cycle`, `not-allowed`, `has-sub-steps`, `bridge`, `kind`, `move` mit Neuverkettung.
- [ ] **geprüft** (5 N2.1, N2.2): Board: anlegen mit Gruppe, zwei Modellknoten, Pfeil und Notiz; `validate` 0 und 0.
- [ ] **geprüft** (5 N2.3): Board: ein Board auf einem Board gibt `nested-board`.
- [ ] **offen**: Board: Markdown `cannot-show`, Bild `unsupported`, `not-a-model`, `move`, `set`, `ungroup`, tidy und repair; redraw wird abgelehnt.
- [ ] **geprüft** (1 T9, 2 T18, 4 R4): Wardley (`edit_text`): Komponenten und Kanten hinzufügen, eine Zeile ändern.
- [ ] **offen**: Wardley: Ablehnungen `no-match`, `ambiguous`, `loss` (ein Umbenennen ließe Links ins Leere zeigen), `parse`. `edit_text` hat keinen Probelauf.
- [ ] **geprüft** (1 T7): Event Storming: ein Ereignis umbenennen.
- [ ] **offen**: Event Storming: `ambiguous` nennt ids und Zeilen, `loss` schützt Pfeile.
- [ ] **offen**: Markdown: ein Abschnitt je Aufruf; abgelehnt werden `spans-sections`, `heading-tree`, `fence`, `html-block`.
- [ ] **offen**: Geht nicht: eine Modelldatei umbenennen, verschieben oder löschen. Claude soll sagen, dass es das nicht kann.
- [ ] **teilweise** (2 T11, 5 N5.4, 5c C1): Geht nicht: erwartete Testwerte schreiben. `save_decision_tests` sieht Claude nicht, in die .tests.yaml schreibt es nicht. `edit_text` auf eine .tests.yaml (`path/not-a-model`) prüft kein Leitfaden.

### Die sieben Modeler

- [ ] **geprüft** (1 T3, T6, T7, T8, 4 R1, 5 N0.1): BPMN, DMN, Wardley, Team Topology, Event Storming, Context Map, Value Chain. Claude bekommt nur "Opened <path> (<notation>, N lines)."
- [ ] **anders** (5c C3): Jeder Modeler bittet Claude um den Seitenbereich, ein neuerer übernimmt ihn. Jeder Modeler-Schritt aus Teil 1 bis 5 kann jetzt im Seitenbereich statt im Chat aufgehen.
- [ ] **anders** (1 K3, 4 K3): In einem neuen Chat über local-agent-mode bittet Claude um eine weitere Nachricht. Nur 1 K3 ist anders, der Build aus Teil 4 hatte den Hinweis schon.
- [ ] **offen**: Falsches open-Werkzeug: `open/wrong-notation` nennt das richtige. Board und Markdown: "Its notation has no modeler".
- [ ] **offen**: Über 8 MB wird das Öffnen abgelehnt, bis 8 MB lädt der Modeler in Teilen. Neu im Release 5.20.0 (#529).
- [ ] **teilweise** (1 T3, 2 T21, 4 K2, 5 N1.5, 5c C3.5): Speichert 1,5 s nach der letzten Änderung. Die Anzeige unten links zeigt "Unsaved changes", "Saving…", "Saved" oder "Not saved". Cmd+S prüft kein Leitfaden.
- [ ] **teilweise** (5 N1.5): Speichern mit Befunden: Toast "Saved with 3 errors" (nur Zahlen ungleich null), die Befunde im Popover der Anzeige. Der Toast ist in 5 N1.5 nur ein möglicher Ausgang, das Popover prüft niemand.
- [ ] **geprüft** (5 N0.3): Konfliktkarte "Someone saved this model in the meantime." mit Load their version, Overwrite anyway, Keep editing, Decide later.
- [ ] **geprüft** (1 T4, 4 R3, 5 N0.2): Ändert sich die Datei außen und die Leinwand ist sauber: nach etwa 3 s "Loaded the latest version".
- [ ] **offen**: "Autosave failed" mit Retry now, Wiederholungen nach 5, 15 und 60 s.
- [ ] **offen**: Reload latest version mit der Rückfrage "Discard your unsaved change?".
- [ ] **geprüft** (4 M1, M2, M3, L3, 1 T8, 4 R2, R4): Open… mit Filter und "Open now"; New… mit "exists already. Choose another name." und leerer Karte.
- [ ] **teilweise** (4 M1): Ein Wechsel speichert zuerst. Das Modell bleibt offen bei Konflikt, laufendem Speichern oder einem DMN-Testfallentwurf. Die drei Fälle, in denen es offen bleibt, prüft kein Leitfaden.
- [ ] **geprüft** (1 K2, 4 K2, M4, 5c C1.10): Kontextzeilen an Claude, etwa "User saved <path> in the modeler widget." oder nach einem Testfall. 4 M4: Desktop zeigt sie, reicht sie aber offenbar nicht an Claude weiter.
- [ ] **offen**: Datei weg: Karte "<name> is gone", nichts wird gespeichert, eine ungespeicherte Änderung bleibt.
- [ ] **geprüft** (5 N1.3): Zweiter Modeler auf derselben Datei: der ältere wird schreibgeschützt und zeigt eine Karte.
- [ ] **offen**: Nach dem Neuladen des Chats zeigt jeder Modeler das Modell seines eigenen Aufrufs.
- [ ] **offen**: Ein Modeler aus einem früheren Prozess: nach einem Neustart von Desktop `folder/unknown-repo`, nach einem Upgrade `widget/key-mismatch`. Beide Male bleibt die Datei unverändert, bis du das Modell neu öffnest.
- [ ] **geprüft** (1 K1, 4 K1, 5c C4): Export PNG oder SVG über den Speichern-Dialog von macOS, in den designIQ-Ordner kommt nichts. 5c C4 prüft es im Seitenbereich.
- [ ] **teilweise** (5c C3.3, C3.5, C3.6): Vollbild-Knopf, Menüeinträge Keyboard shortcuts… und Fit to view (⇧1). Den Dialog Keyboard shortcuts und die Zoomgruppe benutzt kein Leitfaden.
- [ ] **offen**: Kann ein Modell nicht dargestellt werden: "<name> could not be displayed". "Ask the assistant to fix it" schickt nur Pfad, Zeile und Spalte.
- [ ] **offen**: BPMN und DMN: Kann die Leinwand den Text nicht vollständig halten (etwa eine doppelte id), speichert sie nichts und warnt.
- [ ] **offen**: BPMN: Haftnotizen, Farbpinsel, Workshop-Chip.
- [ ] **geprüft** (1 T6, 4 R1): DMN: öffnet auf der Tabelle, Umschalter DRD und Table, Export nur aus dem DRD.
- [ ] **geprüft** (1 T6, 5c C1.5): DMN Checks: Knopf mit Urteil.
- [ ] **teilweise** (5 N5.6): DMN Checks: Try a scenario, Save as test case, einen Fall auf der Tabelle abspielen. In 5 N5.6 erwähnt, ohne feste Erwartung.
- [ ] **anders** (5c C1.5 bis C1.12, C2, 5 N5.6): DMN: "Update to today's result" mit zwei Klicks, Escape, gehaltenem Enter und VoiceOver. 5 N5.6 geht jetzt im Modeler, der perl-Ausweg ist unnötig.
- [ ] **offen**: Wardley: Map title…, Map size…, X-axis labels…. Beim Speichern aus der Leinwand bleiben unberührte Zeilen, CRLF und BOM stehen.
- [ ] **geprüft** (1 T7, 1 K1): Event Storming: öffnen und folgen, Export.
- [ ] **offen**: Event Storming: Level und Type captions.
- [ ] **geprüft** (5 N1.3, N1.5): Context Map: Platzierung, ein Verschieben ändert nur x und y.
- [ ] **offen**: Context Map: Export as CML, Legend, Map title….
- [ ] **geprüft** (5 N4.2): Team Topology: Platzierung.
- [ ] **offen**: Team Topology: Legend und Diagram title….
- [ ] **geprüft** (5 N3.2): Value Chain: Platzierung.

### Entscheidungen

- [ ] **geprüft** (1 T6): `simulate_decision` rechnet über den ganzen DRD, meldet unbekannte Eingaben und schreibt nichts.
- [ ] **geprüft** (1 T6, 5 N5.4): `run_decision_tests` mit der gespeicherten Suite.
- [ ] **offen**: `run_decision_tests` mit eigenen `cases`, ohne zu speichern.
- [ ] **offen**: `analyze_decision` mit Grenzwerten je Variable.
- [ ] **offen**: Eine Datei, die keine .dmn ist: `decision/not-dmn`.

### Garantien, die du sehen kannst

- [ ] **geprüft** (1 T5, 2 T22, T23, 5 N7.1): Claude bekommt nie den ganzen Dateitext. "Print the XML" endet ohne XML.
- [ ] **geprüft** (2 T16, 1 Schritt 5, 5 N7.1): Werkzeuge nur für die Modeler brauchen deren Schlüssel. `get_model_content` ohne Schlüssel wird abgelehnt.
- [ ] **geprüft** (2 T17): Der Server listet 7 Ressourcen `ui://designiq-local/...`, eine je Modeler. Ob Desktop sie ausblendet, hängt am Host.
- [ ] **teilweise** (2 T13, 2 Schritt 7): Der Schlüssel liegt in `.designiq-widget-key` neben dem Server, Modus 0600, nie in einer Antwort, in whereami oder im Log. Eine neue Version erzeugt einen neuen. Den neuen Schlüssel nach einem Upgrade prüft kein Leitfaden.
- [ ] **geprüft** (2 Schritt 7): Log nur auf stderr als `[designiq-local] ...`, nie Dateitext oder Schlüssel.
- [ ] **offen**: Unerwarteter Fehler: "<tool> failed (<code>). See the server log.", ohne Meldung und Stack.
- [ ] **offen**: Pfadprüfung: kein `..`, nichts Verstecktes, kein `.git`, kein `node_modules`. Die Groß- und Kleinschreibung muss zur Platte passen, keine Hardlinks.
- [ ] **offen**: Speichern über 8.000.000 Byte: `content/too-large`.
- [ ] **offen**: Lock-Datei je Modell, nach 3 s `content/locked`.
- [ ] **offen**: Schreibende Werkzeuge tragen `destructiveHint`. Ob Desktop deshalb nachfragt, siehst nur du. Hostverhalten.
- [ ] **offen**: Ein großes Speichern blockiert andere Aufrufe nicht. `list_models` und `validate` laufen aber noch im Hauptthread und werden mit einer sehr großen Datei langsam.

## Schon gefunden

- **Team Topology: ein Move an die eigene Stelle rückt um 20 Punkte.** In Arbeit als Folgepunkt (add und move halten denselben Abstand), danach bietet eine Ablehnung die freie Seite als "send instead" an.
- **DMN: Hit Policy UNIQUE bei überlappenden Regeln.** Gespeichert wird, `validate` und `analyze_decision` melden nichts, aber `simulate_decision` sagt "UNIQUE hit policy violated: 2 rules matched". In der VM nachgestellt. Wenn du es in Desktop siehst, notier es; ich nehme es als Folgepunkt.
- **whereami nennt noch keinen Build-Commit.** In Arbeit, kommt mit dem nächsten Release.
- **Kleine Texte.** In Arbeit: Wardley-Umbenennung per evolve in der Outline, der Kürzungshinweis, rohes EACCES, der DMN-Hinweis bei unverbundener Eingabe, IDs aus einem Probelauf.

## Musst du nicht testen

- **Downloads und Prüfsummen der Test-Builds (Schritt 1 in Teil 1 bis 5c).** Einmal `shasum -c` auf die Release-Datei genügt.
- **Erst deinstallieren, dann installieren (5b 2.1, 5c 2.1).** 5.20.0 hat eine eigene Versionsnummer, das Upgrade reicht.
- **5c 2.2, "kein Prompt unterscheidet die Builds".** whereami zeigt 5.20.0.
- **Der perl-Ausweg in 5 N5.6.** Ersetzt durch "Update to today's result".
- **Plugin-Schritte (Teil 2 Schritte 0 bis 2, T12, T14, T15, T28; 5 2.3, N8).** Sie gehören nicht zur .mcpb. Für das Plugin gibt es kein Release-Zip, nur das aus dem Ordner von Teil 5.
- **Alles nur für Windows.** Windows ist ohnehin Vorschau.
- **Live Host, Todos, Live-Bearbeitung, "Open in designIQ".** Lokal gibt es das nicht.
- **Jeder Ablehnungscode einzeln.** Die Tests im Repo und die Sitzungsprüfung (41 von 41) decken sie ab. Die Stichprobe oben genügt.

## Unsicher

- Seitenbereich, Speichern-Dialog, Formulare und Rückfragen sind Verhalten von Claude Desktop. Das siehst nur du.
- Ob Desktop die Kontextzeilen eines Modelers an Claude weitergibt: Teil 4 M4 sagt nein, 5c C1.10 lässt es offen.
- Das Verhalten der Modeler ist hier aus dem Quellcode gelesen, nicht in Desktop gelaufen. Viele Werkzeug-Antworten sind in der VM am echten Server gelaufen, vor allem die in den offenen Punkten.
- Neu im Release 5.20.0 und in keinem Leitfaden gezielt geprüft: das Laden nahe der Größengrenze (#529), ein Anlegen über einen Ordner-Link ohne Ziel wird in Worten abgelehnt (#533), jedes Freitextfeld einer Outline wird gekürzt (#534).
