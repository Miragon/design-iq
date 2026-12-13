# designIQ local, Teil 7 (neu): Ein Modeler für alle Notationen

Siebter Test von designIQ local auf deinem Mac, mit dem aktuellen Claude Desktop. Dieser Teil 7 ersetzt den Teil 7 aus dem Ordner p5, den du nicht gemacht hast: Leg ihn beiseite. Er kommt nach Teil 6 und setzt voraus, dass Miragon Design 5.20.0 aus Teil 6 installiert ist. Zuerst machst du mit 5.20.0 noch, was von Teil 6 offen ist und weiter zählt, dann installierst du den neuen Build darüber. Stand: 13. Dezember 2026, Build f6d1a1d: main mit den neun PRs unten. Die Version heißt 5.22.0. Dauer etwa 2 bis 2,5 Stunden, davon etwa 25 Minuten vor dem Update.

Warum neu: In Teil 6 (O4) hat Claude Desktop die Nachricht, mit der ein Modeler ein Modell einer anderen Notation an Claude übergab, weder gesendet noch mit Knöpfen nachgefragt. Desktop schrieb sie in dein Eingabefeld, unter einer roten Warnung "Use caution before running this prompt. Malicious content could trick Claude into attempting harmful actions or sharing your data.", und der Modeler meldete "Asked the assistant to open tea.owm", bevor etwas gesendet war. Desktop entwirft solche Nachrichten also nur. Als Weg von einem Modell zum nächsten taugt das nicht. Darum enthält der Modeler jetzt die Editoren aller sieben Notationen und öffnet jedes Modell an Ort und Stelle, ohne Nachricht.

Neu gegenüber Teil 6 und noch auf keinem echten Mac geprüft. Alle PRs sind Entwürfe und bauen aufeinander auf, der erste auf [#546 feat(local): Open… lists the models of every notation as a folder tree](https://github.com/Miragon/design-iq/pull/546) (Entwurf), den Teil 6 testet:
- **Ein Modeler für alle Notationen** ([#572 feat(local, web): one modeler widget opens a model of any notation in place](https://github.com/Miragon/design-iq/pull/572), Entwurf), das Hauptthema. designIQ local liefert statt sieben Modelern, einem je Notation, einen einzigen mit den Editoren für BPMN, DMN, Wardley Map, Team Topology, Event Storming, Context Map und Value Chain. Open…, Recent, Back, die Ordner im Pfad des Menüs, New… und das Wiederherstellen nach dem Neuladen öffnen ein Modell jeder dieser Notationen im selben Modeler: Der Editor wechselt, Name, Menü und Werkzeuge wechseln mit, und nichts geht ins Gespräch. Der Modeler schreibt nur noch dann ins Gespräch, wenn du auf einem Modell, das er nicht öffnen kann, "Ask the assistant to fix it" wählst (K), und sein Hinweis sagt jetzt, wo die Anfrage steht, nicht, dass sie gesendet ist. Die Datei des Modelers ist mit 3,6 MB (3.582.558 Bytes) größer als jede bisherige (der größte bisher, DMN, hatte 2,1 MB). Ob Desktop sie zeigt und wie schnell, prüfen A1 und I.
- Was die PRs davor bringen und dieser Lauf mitprüft, jetzt über die Grenzen der Notationen hinweg:
  - [#561 feat(web): Open… says beforehand which models open through Claude and which have no modeler yet](https://github.com/Miragon/design-iq/pull/561): Ein Markdown-Dokument und ein Board tragen in Open… "No modeler yet", mit einer Zeile unter dem Baum (A3). Sein Schild "Opens through Claude" ist mit #572 wieder weg, denn nichts geht mehr über Claude.
  - [#562 feat(local): each open names its modeler, and designIQ keeps on disk what that modeler shows](https://github.com/Miragon/design-iq/pull/562): Das Ergebnis eines open_*-Tools endet mit "Modeler id: mdl-…", und designIQ legt unter dieser Kennung in ~/Library/Application Support/designIQ/modelers eine kleine Datei ab, nur Pfade und Zeiten (A1, C3).
  - [#563 feat(web): after a chat reload a modeler shows the model it showed last](https://github.com/Miragon/design-iq/pull/563): Nach dem Neuladen zeigt der Modeler, was er zuletzt zeigte, mit der Zeile "Claude opened … here" (C).
  - [#564 feat(local): modeler_state tells Claude which model each modeler shows](https://github.com/Miragon/design-iq/pull/564): Claude fragt, was ein Modeler zeigt, jetzt mit dessen Notation (B6, C3).
  - [#565 feat(web): Back in the modeler's menu returns to the model it showed before](https://github.com/Miragon/design-iq/pull/565): Back im Menü (D).
  - [#566 feat(local, web): the models shown recently head Open…](https://github.com/Miragon/design-iq/pull/566): Recent oben in Open… (F).
  - [#567 feat(web): the folders of the menu's model path open Open… at that folder](https://github.com/Miragon/design-iq/pull/567): Die Ordner im Pfad des Menüs öffnen Open… an diesem Ordner (E).

Was Claude Desktop dabei tut, kennen wir nur aus Berichten und aus Versuchen ohne deinen Mac. Diese Anleitung prüft es:
- Lädt der Chat neu, gibt Desktop dem Modeler laut Berichten das gespeicherte Ergebnis von open_modeler noch einmal, ohne das Tool erneut aufzurufen, verlässlich aber nur dessen Text. Darum steht die Kennung im Text. Ob das beim Neuladen, beim Wechsel des Chats und nach einem Neustart so ist, prüfen C1 bis C3.
- Desktop startet laut Berichten zwei Server-Prozesse der Erweiterung: Über den einen (er meldet sich als local-agent-mode-…) laufen Claudes Aufrufe, über den anderen (claude-ai) die des Modelers. Was der Modeler zeigt, legt designIQ darum in einer Datei ab, die jeder Prozess jedes Mal frisch liest (B6, C3).
- Notizen, die ein Modeler an Claude schickt, kommen laut einem offenen Fehlerbericht nicht bei Claude an ([claude-ai-mcp#826 ui/update-model-context is accepted but never reaches the model (Claude Desktop 1.26832.0)](https://github.com/anthropics/claude-ai-mcp/issues/826)). Darum fragt Claude modeler_state (B6). O8 prüft den Bericht noch mit 5.20.0.
- Eine Grenze für die Größe eines Modelers nennt Desktop nirgends. Bewährt sind 2,1 MB.

Nicht in diesem Teil: das Plugin und Claude Code, der Live Host, Windows, ChatGPT Desktop (Abschnitt G aus Teil 6 bleibt offen), VoiceOver. Die Übergabe an Claude gibt es nicht mehr: O5 bis O7 aus Teil 6 und der alte Teil 7 entfallen mit ihr.

## So liest du die Schritte

- Ein Block mit der Überschrift **Prompt (wörtlich in Claude)** kommt genau so in das Eingabefeld von Claude.
- Ein Block mit der Überschrift **Terminal** führst du selbst im Programm Terminal aus, nie in Claude. Alle Blöcke gehören in dasselbe Terminal-Fenster.
- Vor ls und cat steht in den Blöcken das Wort command: Es sorgt dafür, dass eigene Abkürzungen (Aliase) deiner Shell die Ausgabe nicht verändern.
- Wo /Users/deinname steht, setz deinen Pfad ein.
- Mach die Schritte in dieser Reihenfolge. Abschnitt 2 kommt in einen eigenen Chat, noch mit 5.20.0. I2 bis L kommen alle in einen neuen Chat mit 5.22.0. C3 beendet Claude Desktop; danach öffnest du genau diesen Chat wieder, über die Liste der Chats links. Starte keinen neuen Chat für den Rest: Nur dieser Chat kennt die Kennung deines Modelers. Abschnitt S steht vor L, damit der Block in L auch S erfasst.
- Jeder Schritt hat eine Kennung (I1, C3 und so weiter). Nenn sie, wenn du mir etwas schickst. Die Schritte in Abschnitt I zählen nach I1 bis I4 weiter, ab I5.
- Fragt Claude, ob es ein Tool benutzen darf: Erlaube nur Tools von "Miragon Design". Lehne alles andere ab und notiere, dass Claude es versucht hat. Nach dem Update fragt Desktop vielleicht wieder.
- Ab Abschnitt 3 schreibt der Modeler nur in K ins Gespräch. Steht ab dort zu irgendeiner anderen Zeit ein Text im Eingabefeld, den du nicht getippt hast (vielleicht unter einer roten Warnung), oder fragt Desktop, ob eine Nachricht des Modelers gesendet werden darf: Schick sie nicht. Mach einen Screenshot, lösch den Text (Cmd+A im Eingabefeld, dann die Löschtaste) oder lehne ab, und notiere den Schritt. Das hält den Merge auf. In Abschnitt 2 läuft noch 5.20.0: Dort schreibt der Modeler ins Gespräch, sobald du ein Modell einer anderen Notation wählst (Teil 6, O4), und kein Schritt verlangt das. Geschieht es doch, mach es genauso, aber es ist ein Befund zu 5.20.0 und hält nichts auf.
- "Erwartet" nennt, was Terminal, Tools oder Modeler zeigen. Antworten der Tools stehen im aufgeklappten Tool-Verlauf. Claudes Antwort im Chat formuliert Claude selbst, sie weicht jedes Mal ab.
- Was unter "Erwartet" eingerückt steht, kam aus einem Lauf genau dieses Builds in der VM: die Terminal-Blöcke dieser Anleitung unter zsh, die beiden Dateien aus Abschnitt 1 aus dem Ordner des Builds, aus dem sie nach p6 kommen, statt von GitHub (die Prüfsumme zeigt, ob deine dieselben sind), die Prompts als die Tool-Aufrufe, die Claude daraus macht, an den Server aus der .mcpb, die Modeler in einem Browser ohne Fenster, 900 Pixel breit und 800 hoch (in S 320 breit). Vorher brachte der Lauf die VM dorthin, wo dein Mac nach Teil 6 steht: die Blöcke aus Abschnitt 1 und 3 von Teil 6 (~/designiq-p3) und Miragon Design 5.20.0, mit dem Abschnitt 2 lief; dann ersetzte er es durch den neuen Build. Die open_*-Tools rief der Lauf ohne root auf, so dass der Ordner aus use_folder galt. Wie Desktop es laut Berichten tut, liefen zwei Server-Prozesse: einer für Claudes Aufrufe (er meldete sich als local-agent-mode-test) und einer für die der Modeler (claude-ai), mit dem Ordner der Modeler-Dateien am selben Ort wie auf dem Mac. Jeder Modeler lief in einem abgeschotteten Rahmen ohne eigenen Speicher und ohne Verbindung zu den anderen Modelern, so wie wir es für Claude annehmen (ungeprüft). Für das Neuladen bekam ein neuer Modeler nur den Text des Ergebnisses von open_modeler, für den Neustart liefen danach zwei neue Server-Prozesse. Wie dein Desktop es tatsächlich macht, prüft Abschnitt C. Der Lauf zählte jede Nachricht, die ein Modeler ins Gespräch stellen wollte: Es war genau eine, in K3. Die beiden anderen Antworten, die Desktop in K3 geben kann, die Fälle der Liste in C1, D5 nach einem neuen Aufruf von open_modeler und K4, wenn Claude kaputt.owm neu schreibt, stellte er mit eigenen Modelern und Server-Prozessen nach, die hier nicht mitzählen. Der Pfad des Testordners ist darin zu /Users/deinname umgeschrieben. Bei dir weichen Datum, Uhrzeit, Zeitangaben wie "just now", Prozessnummern, Version und Protokoll der Verbindung in I2, der Ordner hinter "from" in I2, in den Zeilen von ls -l Besitzer und Gruppe (auf dem Mac meist staff), ein @ hinter den Rechten (so zeigt macOS Zusatzinformationen einer Datei) und die Abstände zwischen den Spalten, die Zeile total von ls -l in K1, die Kennung hinter designiq-p5@ im Kopf des Menüs, die Kennungen der Commits in den Terminal-Blöcken (nicht die Zeile "build: commit" in I2) und die Kennungen der Modeler ab, alles andere sollte genau so dastehen.
- In Abschnitt 2 stammen die eingerückten Ausgaben aus dem Lauf von Teil 6 mit Build 8aa6c5e, dem Build, den du dort installiert hast, im Ordner ~/designiq-p3; nur U2 kam aus einem neuen Lauf desselben Builds.
- Jedes Öffnen bekommt eine neue Kennung, mdl- und zehn Zeichen aus A bis Z und 2 bis 7. Statt der Kennungen aus dem Lauf steht hier mdl-XXXXXXXXXX für den Modeler aus A1, mdl-YYYYYYYYYY für den zweiten Modeler aus J1 und, nur in einem Fall, den C3 nachstellt, mdl-WWWWWWWWWW für einen Modeler, den Desktop beim Neuladen neu öffnen würde. Deine Kennungen sind andere: Notiere die aus A1, sie kommt in B und C wieder.
- Mit "der Modeler" ist in A bis I der aus A1 gemeint, solange nichts anderes dasteht.
- **Entscheidend:** markiert die Stellen, auf die es in diesem Test ankommt. Dort genau hinschauen und notieren. Welche davon einen PR aufhalten, steht am Ende unter "Mergen oder nicht".
- Ein Hinweis des Modelers erscheint unten in der Mitte des Modelers und bleibt knapp 3 Sekunden stehen, eine Warnung oder ein Fehler 5. Zeigst du mit der Maus darauf, bleibt er, bis du wegzeigst. Mach gleich einen Screenshot.
- Zeiten misst du mit einer Stoppuhr (die App Uhr auf dem Mac, Tab Stoppuhr, oder dein Telefon), wie in V1 beschrieben. Genau auf die Zehntelsekunde muss es nicht sein.
- Es gibt keinen Prüfstein. Screenshots kannst du ohne Vorsicht machen und an die VM-Sitzung schicken.

## 1. Dateien holen

Nur die Erweiterung und ihre Prüfsumme, vom Branch spike/local-plugin, Ordner p6: miragon-design.mcpb, 3.475.933 Bytes, SHA-256 0210dd568734d237ad2a6a92f8e38d906f4e533ff0b22a6a6d21bd2ee094e1cb. Sie ist kleiner als die aus Teil 6, weil sie einen Modeler statt sieben enthält. Lade die Datei mit dem Terminal, nicht mit Safari, in einen eigenen Ordner.

**Terminal**

    mkdir -p ~/Downloads/designiq-teil-7-neu && cd ~/Downloads/designiq-teil-7-neu
    u=https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/p6
    curl -fsSL -o miragon-design.mcpb $u/miragon-design.mcpb
    curl -fsSL -o miragon-design.mcpb.sha256 $u/miragon-design.mcpb.sha256
    shasum -a 256 -c miragon-design.mcpb.sha256
    shasum -a 256 miragon-design.mcpb
    command ls -l miragon-design.mcpb

Erwartet:

    miragon-design.mcpb: OK
    0210dd568734d237ad2a6a92f8e38d906f4e533ff0b22a6a6d21bd2ee094e1cb  miragon-design.mcpb
    -rw-r--r-- 1 dev dev 3475933 Dec 13 06:22 miragon-design.mcpb

Die Prüfsumme in der zweiten Zeile muss genau die von oben sein. Steht dort etwas anderes, installiere nichts und sag mir Bescheid.

Installiere die Datei noch nicht: Zuerst kommt Abschnitt 2, mit 5.20.0.

## 2. Noch mit 5.20.0: der Rest von Teil 6 und die Vergleichszeit

Öffne Einstellungen > Erweiterungen (Settings > Extensions) und prüf, dass dort "Miragon Design" mit Version 5.20.0 steht, eingeschaltet. Steht dort etwas anderes, schreib es auf und frag mich, bevor du weitermachst.

Dieser Abschnitt holt aus Teil 6 nach, was noch zählt: O8, O9 und U1 bis U3. Dazu misst er, wie schnell der BPMN-Modeler von 5.20.0 steht (V1 bis V3). Damit vergleichst du in I6 den neuen Modeler, dessen Datei fast dreimal so groß ist. Alles in ~/designiq-p3, dem Ordner aus Teil 6. Der Block zeigt, ob er noch so ist, wie Teil 6 ihn angelegt hat.

**Terminal**

    cd ~/designiq-p3
    git status --short
    git log --oneline | head -1

Erwartet: git status gibt nichts aus, und git log nennt den letzten Commit aus Teil 6, eine Kennung und start (oder O, falls der Block nach O10 dort etwas festhielt). Gibt git status etwas aus, schick mir die Ausgabe und mach trotzdem weiter: Dann zeigen U2 und der Block nach U3 mehr als erwartet.

### 2.1 Der Chat für 5.20.0

Starte einen neuen Chat, ohne Ordner anzuhängen. Die Prompts von V0 bis U3 kommen alle in diesen Chat.

V0. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami von Miragon Design auf und zeig mir die ersten beiden Zeilen der Ausgabe unverändert.

Erwartet:

    Miragon Design 5.20.0, kind mcpb (--kind mcpb), pid 2595644, node v24.23.0, linux x64, started 2026-12-10T14:04:31.691Z
    build: commit 8aa6c5e

Bei dir stehen dort deine Prozessnummer, deine Node-Version, "darwin arm64" (auf einem Intel-Mac "darwin x64") und deine Startzeit. Die Zeile mit "build: commit" muss genau so lauten.

**Prompt (wörtlich in Claude)**

    Nutze mit use_folder von Miragon Design den Ordner ~/designiq-p3.

Erwartet: Das Ergebnis von use_folder lautet

    Using /Users/deinname/designiq-p3 (models folder "processes", 11 models). list_models shows them. This designIQ process may serve other conversations, so pass this folder as `root` with every write.

### 2.2 Die Zeit bis zum BPMN-Modeler (V1 bis V3)

Dreimal öffnet Claude denselben Prozess, jedes Mal in einem neuen Modeler. Du misst jedes Mal die Zeit, und beim ersten Mal den Speicher vorher und nachher.

V1. Zuerst der Speicher. Der Block zählt den Arbeitsspeicher aller Prozesse "Claude Helper (Renderer)" von Claude Desktop zusammen; in ihnen laufen die Modeler.

**Terminal**

    ps -axww -o pid=,rss=,command= | grep -F 'Claude Helper (Renderer)' | grep -v grep | awk '{ s += $2; printf "%s %d MB\n", $1, $2 / 1024 } END { printf "zusammen %d MB\n", s / 1024 }'

Erwartet: eine Zeile je Prozess, Prozessnummer und Megabyte, zuletzt die Summe. Die Zahlen hängen von deinem Mac und deinen offenen Chats ab; es zählt nur der Vergleich mit den späteren Messungen. Notiere die Summe. Steht nur "zusammen 0 MB" da, heißen die Prozesse bei dir anders: Schick mir dann die Ausgabe von `ps -axww -o pid=,rss=,command= | grep -i claude | grep -v grep | cut -c1-160`.

Halte die Stoppuhr bereit. Gemessen wird von dem Moment, in dem der Platz des Modelers im Gespräch oder im Seitenbereich erscheint (leer oder mit "Starting the modeler…"), bis das Diagramm steht. Schick dann den Prompt:

**Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.bpmn im Modeler.

Erwartet: Claude ruft open_modeler auf, der BPMN-Modeler erscheint wie in Teil 6 und zeigt order-to-cash. Notiere die Sekunden, die Uhrzeit (die genauen Zeiten lese ich später aus dem Log der Erweiterung, soweit es sie enthält) und wo der Modeler erschien. Führ danach den Block von oben noch einmal aus und notiere die Summe.

V2. **Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.bpmn noch einmal im Modeler, mit open_modeler.

Erwartet: ein neuer BPMN-Modeler auf order-to-cash. Miss die Zeit wie in V1 und notiere sie. Zeigt der Modeler davor danach einen Hinweis, dass das Modell in einem anderen Modeler offen ist, ist das in Ordnung.

V3. Schick denselben Prompt wie in V2 noch einmal und miss die Zeit genauso.

### 2.3 Dieselbe Notation an Ort und Stelle (O8 aus Teil 6)

O8. Nimm den BPMN-Modeler aus V3. Liegt keiner mehr sichtbar im Gespräch oder im Seitenbereich, schick:

**Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.bpmn im Modeler.

Klick im BPMN-Modeler auf das Menü, dann auf "Open…", öffne subprocesses und klick auf "Invoice Handling". Klick in der Tafel auf nichts anderes als den Ordner und "Invoice Handling" und drück dort nie Enter: 5.20.0 übergäbe ein Modell einer anderen Notation an Claude, wie in Teil 6 (O4).

Erwartet: Der Modeler wechselt an Ort und Stelle zu invoice-handling, ohne Nachricht im Gespräch und ohne Frage. Oben links steht jetzt invoice-handling. Der Modeler meldet Claude den Wechsel nur in einer Notiz, die du nicht siehst:

    The user opened `processes/subprocesses/invoice-handling.bpmn` in the designIQ modeler, in the folder `/Users/deinname/designiq-p3`.

Claude Desktop gibt solche Notizen laut dem Fehlerbericht oben nicht an Claude weiter.

**Prompt (wörtlich in Claude)**

    Welches Modell zeigt der BPMN-Modeler gerade? Antworte ohne Tool, nur aus dem, was du weißt.

Notiere Claudes Antwort wörtlich. Nennt Claude invoice-handling, hat die Notiz Claude erreicht; nennt es order-to-cash oder weiß es nicht, nicht. Beides ist ein Ergebnis.

### 2.4 Schmal und mit Tasten (O9 aus Teil 6)

O9. Liegt ein Modeler im Seitenbereich, zieh den Rand zwischen Gespräch und Seitenbereich vom Gespräch weg, bis der Seitenbereich nicht schmaler wird (laut Claudes Doku etwa 320 Pixel). Liegt er im Gespräch, mach das Fenster von Claude so schmal es geht. Öffne im Modeler Menü > "Open…" und öffne domaenen, strategie und teams, soweit sie zu sind. Klick in der Tafel nur auf Ordner und drück in O9 nie Enter: 5.20.0 übergäbe ein Modell einer anderen Notation an Claude.

Erwartet: Der Baum passt in die Breite, lange Namen enden mit "…", nichts lässt sich seitlich schieben. In der VM bei 320 Pixel: Seite und Inhalt waren je 320 Pixel breit, die Tafel 288 Pixel; mit "…" endeten "Conference event planner — context map" und "Order to cash overview".

Dann die Tasten, in derselben Tafel: Klick in das Feld "Filter by name or path" und drück ↓. Der Rahmen geht in den Baum. ↓ und ↑ wandern durch die Zeilen, → öffnet einen geschlossenen Ordner, ← schließt ihn, ein Buchstabe springt zur nächsten Zeile, die so beginnt, Escape schließt die Tafel. Notiere, was nicht so geht. Screenshot der schmalen Tafel. Zieh den Seitenbereich danach wieder breiter.

### 2.5 Regeln einer UNIQUE-Tabelle, die zusammen greifen (U1 bis U3 aus Teil 6)

credit-limit-check steht auf der Hit Policy FIRST: Die erste Regel, die greift, entscheidet. Unter UNIQUE darf für jede Eingabe nur eine Regel greifen. Bisher speicherte designIQ den Wechsel auf UNIQUE ohne ein Wort, obwohl sich Regeln dieser Tabelle überschneiden.

U1. **Prompt (wörtlich in Claude)**

    Stelle in processes/credit-limit-check.dmn die Hit Policy der Entscheidung auf UNIQUE um.

Erwartet: edit_model mit dem Ergebnis

    Edited processes/credit-limit-check.dmn (DMN): saved, baseVersion rj_u5xmGzqBfGOD_9QvV2JcY7tdRXcKg6tFQedjPLm4.
    changed:
    - decision credit-limit-check: hit policy UNIQUE
    warnings the change added:
    - rule Rule_too_many_overdue of decision credit-limit-check and the earlier Rule_blocked_customer both match one input (Input_segment "blocked", Input_overdue 3), so it breaks UNIQUE (rules-overlap)
    - rule Rule_key_account of decision credit-limit-check and the earlier Rule_too_many_overdue both match one input (Input_segment "key-account", Input_order_value 50000, Input_overdue 3), so it breaks UNIQUE (rules-overlap)
    - rule Rule_small_order of decision credit-limit-check and the earlier Rule_blocked_customer both match one input (Input_segment "blocked", Input_order_value 1000, Input_overdue 0), so it breaks UNIQUE (rules-overlap)
    - rule Rule_manual_review of decision credit-limit-check and the earlier Rule_blocked_customer both match one input (Input_segment "blocked"), so it breaks UNIQUE (rules-overlap)
    notes:
    - the file was not in the DMN format's canonical form; this write normalizes it
    decision tests:
    - 7 stored test cases, run on the decision before and after the change: every verdict stays
    save gate (without the decision analysis and the test cases, which validate adds): 0 errors, 0 warnings
    Folder: /Users/deinname/designiq-p3

**Entscheidend:** Die Antwort nennt Regelpaare, die eine Eingabe gemeinsam treffen, jedes mit einer Beispiel-Eingabe. Die gespeicherten Testfälle bleiben grün: Unter UNIQUE meldet die Entscheidung die erste Regel, die greift, und die Fälle prüfen nur diese. Das ist bekannt und kommt in einem eigenen PR.

U2. **Prompt (wörtlich in Claude)**

    Prüfe den Ordner mit validate.

Erwartet:

    Validated 11 models in /Users/deinname/designiq-p3: 0 errors, 4 warnings; decision tests: 7 run, 0 failed.
    - WARN processes/credit-limit-check.dmn: decision/rules-overlap: two rules match one input together, which the table's hit policy does not allow (credit-limit-check)
    - WARN processes/credit-limit-check.dmn: decision/rules-overlap: two rules match one input together, which the table's hit policy does not allow (credit-limit-check)
    - WARN processes/credit-limit-check.dmn: decision/rules-overlap: two rules match one input together, which the table's hit policy does not allow (credit-limit-check)
    - WARN processes/credit-limit-check.dmn: decision/rules-overlap: two rules match one input together, which the table's hit policy does not allow (credit-limit-check)

In Teil 6 stand hier 12 statt 11, weil O5 dort eine Context Map anlegen sollte; O5 entfällt.

U3. **Prompt (wörtlich in Claude)**

    Stelle die Hit Policy von credit-limit-check wieder auf FIRST.

Erwartet: edit_model mit dem Ergebnis

    Edited processes/credit-limit-check.dmn (DMN): saved, baseVersion mpIng-i7T__YC7JAsCVM0_87Zc1DSQcazvK1LZXkRTE.
    changed:
    - decision credit-limit-check: hit policy FIRST
    decision tests:
    - 7 stored test cases, run on the decision before and after the change: every verdict stays
    save gate (without the decision analysis and the test cases, which validate adds): 0 errors, 0 warnings
    Folder: /Users/deinname/designiq-p3

**Terminal**

    cd ~/designiq-p3
    git status --short
    git add -A && git commit -qm U && git log --oneline | head -1

Erwartet: zuerst ` M processes/credit-limit-check.dmn`, dann eine Zeile mit einer Kennung und U. Die Datei ist geändert, obwohl die Hit Policy wieder FIRST ist: U1 hat sie in die Normalform gebracht (siehe "notes" in U1).

Damit ist 5.20.0 fertig. Diesen Chat brauchst du nicht mehr.

## 3. Installieren

### 3.1 Über Miragon Design 5.20.0

Du öffnest die neue Datei, während Miragon Design 5.20.0 installiert ist. Deinstalliere vorher nichts.

I1. Installieren.
1. Öffne Einstellungen > Erweiterungen (Settings > Extensions) und notiere, was bei "Miragon Design" steht: Version, an oder aus. Filesystem, Desktop Commander und alles andere, was lokale Dateien lesen kann, bleiben aus.
2. Terminal: `open ~/Downloads/designiq-teil-7-neu` öffnet den Ordner im Finder. Doppelklicke dort miragon-design.mcpb.
3. Notiere den Dialog: welcher Name und welche Version dort stehen und was Desktop mit der vorhandenen Erweiterung macht (Update, ersetzen, eine zweite daneben oder "schon installiert"). Listet der Dialog die Tools auf, steht dort jetzt auch modeler_state: 23 Tools statt 22 in Teil 6. Bestätige.
4. Notiere, was danach in der Liste steht.
5. Beende Claude Desktop ganz (Cmd+Q) und starte es neu.

Erwartet: genau ein Eintrag "Miragon Design", eingeschaltet, Version 5.22.0. Desktop hat 5.20.0 auf 5.22.0 aktualisiert.

**Entscheidend:** Stehen danach zwei Einträge "Miragon Design" da, laufen zwei Server derselben Kennung nebeneinander. Mach dann einen Screenshot der Liste, schalte den mit Version 5.20.0 aus und notiere es.

Meldet Desktop "schon installiert" oder steht danach noch 5.20.0 in der Liste: "Miragon Design" deinstallieren, miragon-design.mcpb erneut öffnen, Desktop mit Cmd+Q beenden und neu starten, und notieren, dass das nötig war.

### 3.2 Welcher Build läuft

Starte einen neuen Chat, ohne Ordner anzuhängen. Alle Prompts von I2 bis L gehören in diesen Chat.

I2. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami von Miragon Design auf und zeig mir die ersten drei Zeilen der Ausgabe und die Zeilen, die mit modeler widget und modeler records beginnen, unverändert.

Erwartet:

    Miragon Design 5.22.0, kind mcpb (--kind mcpb), pid 2539969, node v26.14.0, linux x64, started 2026-12-13T06:23:19.628Z
    build: commit f6d1a1d
    client: local-agent-mode-test 1.0.0, protocol 2025-06-18
    modeler widget: mcp-app-local.html (every modeler, 3582558 bytes) from /Users/deinname/Library/Application Support/Claude/Claude Extensions/design-iq-local/server/widgets; widget key kept in a file next to the server
    modeler records: /Users/deinname/Library/Application Support/designIQ/modelers (0)

In der ersten Zeile stehen bei dir deine Prozessnummer, deine Node-Version, "darwin arm64" (auf einem Intel-Mac "darwin x64") und deine Startzeit. Die Zeile mit "build: commit" muss genau so lauten. Die dritte nennt die Verbindung, über die Claudes Aufrufe laufen, mit ihrer Versionsnummer und dem Protokoll: In der VM hieß sie local-agent-mode-test, und Version und Protokoll kamen vom Testprogramm der VM. Bei dir heißt sie vermutlich local-agent-mode- mit etwas dahinter, vielleicht auch claude-ai oder ganz anders, und Version und Protokoll sind die deines Desktop. Notiere die Zeile wörtlich: Vom Namen hängt der Wortlaut in A1 ab.

Neu ist die Zeile "modeler widget": Sie nennt eine einzige Datei, mcp-app-local.html, "every modeler", mit ihrer Größe in Bytes. 5.20.0 nannte an dieser Stelle sieben Modeler ("modeler widgets: 7 of 7"). Hinter "from" steht bei dir der Ordner, in den Desktop die Erweiterung entpackt hat; den Ordner in der VM hat der Lauf selbst gewählt, deiner heißt vielleicht anders. Die letzte Zeile nennt den Ordner, in dem designIQ die Dateien der Modeler ablegt, und in Klammern, wie viele dort liegen.

**Entscheidend:** Die Zeile beginnt mit "modeler widget: mcp-app-local.html (every modeler,". Steht dort "none found", kann kein Modeler erscheinen: Schick mir die fünf Zeilen und hör hier auf.

Beginnt die erste Zeile mit "Miragon Design 5.20.0", läuft noch der Build aus Teil 6: siehe den letzten Absatz von 3.1.

## 4. Vorbereitung

Der erste Block legt den Testordner ~/designiq-p5 an, genau wie Teil 6 seinen Ordner ~/designiq-p3: die Beispielmodelle von main ohne die Skills (.claude), dazu sechs Modelle aus den Testdaten (fünf in den Unterordnern strategie, teams und domaenen, das Board overview.board direkt in processes) und ein kurzes Markdown-Dokument im Unterordner notizen. Dann ein git-Repository mit dem ersten Commit "start". Ein vorhandenes ~/designiq-p5 wird vorher nur umbenannt, nicht gelöscht: in designiq-p5.vor-teil-7- mit Datum und Uhrzeit dahinter.

**Terminal**

    test -e ~/designiq-p5 && mv ~/designiq-p5 ~/designiq-p5.vor-teil-7-$(date +%Y%m%d-%H%M%S)
    mkdir -p ~/designiq-p5 && cd ~/designiq-p5
    v=2bfc3cc12527f35a5047dd129d4652ca82f8061e
    a=~/Downloads/designiq-teil-7-neu/inhalt.tar.gz
    curl -fsSL -o $a https://github.com/Miragon/design-iq/archive/$v.tar.gz
    tar xzf $a --strip-components=2 design-iq-$v/process-documentation
    rm -rf ~/designiq-p5/.claude
    f=design-iq-$v/packages/notations/test/fixtures
    mkdir -p processes/strategie processes/teams processes/domaenen processes/notizen
    tar xzf $a -C processes/strategie --strip-components=5 $f/tea.owm $f/porter.vc.json
    tar xzf $a -C processes/teams --strip-components=5 $f/sample.tt
    tar xzf $a -C processes/domaenen --strip-components=5 $f/conference.cm.json $f/order-checkout.storm
    tar xzf $a -C processes --strip-components=5 $f/overview.board
    printf '# Kickoff\n\nNotizen zum Kickoff.\n' > processes/notizen/kickoff.md
    git init -q
    git config user.name test && git config user.email test@example.invalid && git config commit.gpgsign false
    git add -A && git commit -qm start
    find processes -type f | sort
    pwd

Erwartet:

    processes/credit-limit-check.dmn
    processes/credit-limit-check.tests.yaml
    processes/domaenen/conference.cm.json
    processes/domaenen/order-checkout.storm
    processes/notizen/kickoff.md
    processes/order-to-cash.bpmn
    processes/order-to-cash.storm
    processes/overview.board
    processes/strategie/porter.vc.json
    processes/strategie/tea.owm
    processes/subprocesses/invoice-handling.bpmn
    processes/teams/sample.tt
    /Users/deinname/designiq-p5

Fragt macOS, ob es die Command Line Developer Tools installieren soll: Installiere sie (Apples Paket mit git) und führe den Block danach noch einmal ganz aus.

Der zweite Block sorgt dafür, dass der Test ohne Dateien von Modelern beginnt. Ein vorhandener Ordner modelers in ~/Library/Application Support/designIQ wird nur umbenannt, in modelers.vor-teil-7- mit Datum und Uhrzeit dahinter. Die Datei state.json daneben, die sich die zuletzt benutzten Ordner merkt, bleibt, wie sie ist.

**Terminal**

    d=~/Library/"Application Support"/designIQ
    test -e "$d/modelers" && mv "$d/modelers" "$d/modelers.vor-teil-7-$(date +%Y%m%d-%H%M%S)"
    test -e "$d/modelers" && echo "modelers ist noch da" || echo "kein Ordner modelers"

Erwartet:

    kein Ordner modelers

I3. **Prompt (wörtlich in Claude)**

    Nutze mit use_folder von Miragon Design den Ordner ~/designiq-p5.

Erwartet: Das Ergebnis von use_folder lautet

    Using /Users/deinname/designiq-p5 (models folder "processes", 11 models). list_models shows them. This designIQ process may serve other conversations, so pass this folder as `root` with every write.

I4. **Prompt (wörtlich in Claude)**

    Prüfe den Ordner mit validate.

Erwartet:

    Validated 11 models in /Users/deinname/designiq-p5: 0 errors, 0 warnings; decision tests: 7 run, 0 failed.

## A Open… öffnet jede Notation im selben Modeler

A1. Zuerst der Speicher, mit demselben Block wie in V1. Notiere die Summe.

**Terminal**

    ps -axww -o pid=,rss=,command= | grep -F 'Claude Helper (Renderer)' | grep -v grep | awk '{ s += $2; printf "%s %d MB\n", $1, $2 / 1024 } END { printf "zusammen %d MB\n", s / 1024 }'

Halte die Stoppuhr bereit und miss wie in V1. Dann:

**Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.bpmn im Modeler.

Erwartet: open_modeler mit dem Ergebnis

    Opened processes/order-to-cash.bpmn (BPMN 2.0, 210 lines). The modeler shows beside the chat if this app renders MCP Apps. Over this connection (local-agent-mode-test), reports say Claude Desktop shows it in a new chat only after the user's next message, and in some unified Chat or Cowork sessions not at all. If the user sees no modeler, ask them to send any message and call this tool again then; if it still does not show, say so and suggest the Code tab or an incognito chat; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p5
    Modeler id: mdl-XXXXXXXXXX. The user can open other models in this modeler, so before you work on the model they have open, call modeler_state with this id.

Die erste Zeile hängt vom Namen der Verbindung aus I2 ab. Beginnt er mit local-agent-mode-, steht dein ganzer Name in der Klammer. Heißt die Verbindung anders (etwa claude-ai), fehlt der Satz über diese Verbindung, und die erste Zeile lautet:

    Opened processes/order-to-cash.bpmn (BPMN 2.0, 210 lines). The modeler shows beside the chat if this app renders MCP Apps. If the user sees no modeler, say so; never read or print the file yourself.

Dasselbe gilt für die Ergebnisse in I6 und J1. Die letzte Zeile ist die Kennung dieses Modelers. Deine lautet anders als mdl-XXXXXXXXXX: Notiere sie. Notiere aus dem Tool-Verlauf auch, ob Claude open_modeler neben path einen root mitgab: Davon hängt ab, was der Modeler in C zeigt, falls Desktop ihm beim Neuladen gar kein Ergebnis wiedergibt.

Notiere die Sekunden bis zum Diagramm und wo der Modeler erschien (Seitenbereich oder Gespräch). Führ dann den Block von oben noch einmal aus und notiere die Summe.

**Entscheidend:** Der Modeler erscheint und zeigt das Diagramm von order-to-cash. Seine Datei ist mit 3,6 MB (3.582.558 Bytes) fast dreimal so groß wie die des BPMN-Modelers aus V1 (etwa 1,3 MB). Erscheint kein Modeler, schick "Ich sehe keinen Modeler." Bittet Claude dich, irgendeine Nachricht zu schicken, schick "weiter". Ruft Claude open_modeler daraufhin noch einmal auf, gilt von da an die Kennung aus diesem letzten Ergebnis. Erscheint auch dann keiner, bleibt der Platz leer oder zeigt er einen Fehler: Mach einen Screenshot, notiere, was dort steht, und hör hier auf. Ohne Modeler lässt sich Teil 7 nicht prüfen, und das hält den Merge auf.

A2. Klick oben links im Modeler auf das Menü, den Knopf mit den drei Strichen neben dem Namen order-to-cash, und dort auf "Open…".

Erwartet: die Tafel "Open a model" wie in Teil 6. Hier mit ▸ für einen geschlossenen und ▾ für einen offenen Ordner, der Zahl seiner Modelle in runden Klammern, dem Symbol der Notation als Wort in eckigen Klammern (so nennt es VoiceOver) und dem Schild rechts in der Zeile dahinter:

    ▸ domaenen (2)
    ▸ notizen (1)
    ▸ strategie (2)
    ▸ subprocesses (1)
    ▸ teams (1)
    Credit limit check [decision]
    Acme Commerce [process] Open now
    Order to Cash [Event Storming board]
    Order to cash overview [board] No modeler yet

Klick nacheinander auf notizen, strategie und subprocesses. Sie gehen auf, und der Baum zeigt:

    ▸ domaenen (2)
    ▾ notizen (1)
      Kickoff [document] No modeler yet
    ▾ strategie (2)
      Porter Value Chain [Value Chain]
      Tea Shop [Wardley Map]
    ▾ subprocesses (1)
      Invoice Handling [process]
    ▸ teams (1)
    Credit limit check [decision]
    Acme Commerce [process] Open now
    Order to Cash [Event Storming board]
    Order to cash overview [board] No modeler yet

**Entscheidend:** Nirgends steht "Opens through Claude". Nur "Acme Commerce" trägt ein Schild, "Open now", und "Kickoff" und "Order to cash overview" tragen "No modeler yet". Jedes andere Modell, welcher Notation auch immer, trägt keines: Es öffnet sich in diesem Modeler. Mach einen Screenshot der Tafel.

A3. Klick auf "Kickoff".

Erwartet: Die Zeile wird hervorgehoben, und unter dem Baum steht:

    No designIQ modeler opens it yet. To work on it, ask Claude in the chat.

Sonst geschieht nichts: kein Wechsel, keine Nachricht, kein Text im Eingabefeld, die Tafel bleibt offen. Klick auch auf "Order to cash overview": Unter dem Baum steht derselbe Satz.

A4. Tipp in das Feld "Filter by name or path" das Wort tea.

Erwartet nach einem Augenblick:

    ▾ strategie (1)
      Tea Shop [Wardley Map]
    ▾ teams (1)
      Online shop — team topology [Team Topology]

"Tea Shop" ist hervorgehoben: Es ist der erste Treffer im Baum. Unter dem Baum steht nichts. Das Tippen schickt nichts ins Gespräch, und Desktop fragt nichts.

A5. Drück jetzt Enter (der Cursor steht im Feld).

Erwartet: Die Tafel geht zu, und der Modeler wechselt an Ort und Stelle zu tea: Statt des Prozesses steht die Wardley Map "Tea Shop" da, mit ihrer Werkzeugleiste oben in der Mitte statt links (ist der Modeler schmaler als 600 Pixel, liegt jede Werkzeugleiste hinter einem Knopf neben dem Menüknopf, siehe S1). Oben links steht tea, und unter dem Menüknopf erscheint eine neue Zeile mit einem kleinen Pfeil:

    Claude opened order-to-cash.bpmn here

Zeig mit der Maus darauf: Der Tooltip lautet "Open processes/order-to-cash.bpmn". Klick noch nicht darauf, das kommt in C4. Miss grob, wie lange es von Enter bis zur Karte dauerte ("sofort", "etwa eine halbe Sekunde", oder Sekunden). Öffne dann das Menü. Sein Kopf und seine ersten Einträge:

    tea
    Tea Shop · Wardley Map
    designiq-p5@a1ce0149
    processes/strategie/tea.owm
    Open…
    New Wardley Map…
    Back to order-to-cash

Die zweite Zeile des Kopfs nennt nach dem Punkt die Notation, hier Wardley Map, und der zweite Eintrag heißt "New Wardley Map…" statt "New process…". Schließ das Menü mit Escape. Mach einen Screenshot des Modelers.

**Entscheidend:** Das Wardley-Modell öffnet sich im selben Modeler. Kein Text im Eingabefeld, keine rote Warnung, keine Frage von Desktop, keine Nachricht im Gespräch, kein Hinweis unten im Modeler. Der Kopf des Menüs sagt Wardley Map.

## B Durch die Notationen, und modeler_state

Jeder Schritt öffnet über Menü > "Open…" ein Modell im Modeler, Notation für Notation. Für jeden gilt, was A5 sagt: Die Tafel geht zu, der Editor wechselt an Ort und Stelle, nichts kommt ins Gespräch, kein Hinweis. Schau jedes Mal auf diese Stellen und vergleich mit der Tabelle nach B5:
- oben links der Name;
- die zweite Zeile im Kopf des Menüs, nach dem Punkt die Notation;
- der Eintrag New im Menü;
- die Werkzeugleiste (Palette): beim Prozess links am Rand, bei Wardley Map, Context Map und Value Chain oben in der Mitte (wird es dort zu eng, in einer zweiten Reihe darunter); die Entscheidung zeigt eine Tabelle ohne Werkzeugleiste und neben dem Namen den Umschalter "DRD" und "Table". Ist der Modeler schmaler als 600 Pixel (im Seitenbereich gut möglich), liegt jede Werkzeugleiste hinter einem Knopf neben dem Menüknopf: Dann steht in dieser Spalte für dich "hinter dem Knopf", wie in S1;
- oben rechts die Schalter: "Checks" nur bei der Entscheidung, "Legend" nur bei Context Map und Team Topology;
- die Zeile "Claude opened order-to-cash.bpmn here" unter dem Menüknopf: da, außer beim Prozess order-to-cash selbst.

Notiere jede Abweichung, und grob, wie lange jeder Wechsel dauerte.

B1. Menü > "Open…". strategie ist schon offen, weil tea.owm darin liegt. Klick auf "Porter Value Chain".

B2. Menü > "Open…". Klick auf "Credit limit check" (ganz unten, ohne Ordner). Oben rechts erscheint der Schalter "Checks", mit dem Ergebnis der Testfälle daneben: "7/7".

B3. Menü > "Open…". Klick auf "Acme Commerce". Der Prozess order-to-cash steht wieder da, der Schalter "Checks" ist weg, und die Zeile unter dem Menüknopf auch: Es ist das Modell, das Claude geöffnet hat.

B4. Menü > "Open…". Öffne domaenen und klick auf "Conference event planner — context map". Oben rechts erscheint "Legend".

B5. Menü > "Open…". Öffne strategie, falls es zu ist, und klick auf "Tea Shop". "Legend" ist weg.

| Schritt | oben links | zweite Zeile im Kopf endet auf | Eintrag New | Werkzeugleiste | oben rechts | Zeile "Claude opened …" |
| --- | --- | --- | --- | --- | --- | --- |
| B1 | porter | Value Chain | New Value Chain… | oben in der Mitte | nichts | da |
| B2 | credit-limit-check | DMN | New decision… | keine, links oben "DRD" und "Table" | Checks | da |
| B3 | order-to-cash | BPMN 2.0 | New process… | links am Rand | nichts | weg |
| B4 | conference | Context Map | New Context Map… | oben in der Mitte | Legend | da |
| B5 | tea | Wardley Map | New Wardley Map… | oben in der Mitte | nichts | da |

**Entscheidend:** Jeder der fünf Wechsel kommt an, mit dem Editor seiner Notation. Kommt einer nicht an, steht eine Karte statt des Modells (etwa eine, die mit "could not be displayed" oder "modeler could not start" endet), zeigt der Modeler ein Diagramm der falschen Notation, oder stehen zwei Schalter "Checks" oder zwei "Legend" da: Screenshot und notieren. Das hält den Merge auf.

B6. **Prompt (wörtlich in Claude)**

    Welches Modell zeigt der Modeler gerade?

Erwartet: Claude ruft von selbst modeler_state mit deiner Kennung aus A1 auf (im Tool-Verlauf steht sie unter ids). Der Prompt nennt das Tool absichtlich nicht: Die letzte Zeile des Ergebnisses von open_modeler hält Claude dazu an. Das Ergebnis:

    mdl-XXXXXXXXXX (Wardley Map) shows processes/strategie/tea.owm; it was opened with processes/order-to-cash.bpmn (BPMN 2.0), and the user opened the other model since. Shown since just now. Folder: /Users/deinname/designiq-p5
    Read a model with get_outline, passing its path and, as root, the folder its line names; never read or print a model file yourself.

Statt "just now" steht bei dir vielleicht "1 min ago" oder mehr. Ruft Claude modeler_state ohne Kennung auf, beginnt das Ergebnis mit einer Kopfzeile:

    The designIQ modelers whose model changed most recently on this computer, newest first, from any conversation (ask about this conversation's own by their ids):
    mdl-XXXXXXXXXX (Wardley Map) shows processes/strategie/tea.owm; it was opened with processes/order-to-cash.bpmn (BPMN 2.0), and the user opened the other model since. Shown since just now. Folder: /Users/deinname/designiq-p5

Notiere, ob Claude die Kennung mitgab und was Claude dir antwortet. Antwortet Claude, ohne modeler_state aufzurufen, notiere die Antwort und schick: "Frag modeler_state mit der Kennung aus dem Ergebnis von open_modeler."

**Entscheidend:** modeler_state nennt tea.owm als das Modell, das der Modeler zeigt, mit "(Wardley Map)" hinter der Kennung, und order-to-cash.bpmn mit "(BPMN 2.0)" als das, mit dem er geöffnet wurde. Nur so erfährt Claude davon: Die Notizen des Modelers kommen laut dem Fehlerbericht nicht an. Das Ergebnis stammt aus der Datei, die der Modeler geschrieben hat (laut Berichten über den anderen Server-Prozess). Nennt modeler_state order-to-cash als das, was der Modeler zeigt, hat er seine Wechsel nicht dort abgelegt, wo der Prozess für Claudes Aufrufe liest. Kennt es die Kennung nicht ("is not known on this computer"), führ im Terminal `command ls -la ~/Library/"Application Support"/designIQ/modelers` aus und schick mir die Ausgabe.

## C Nach dem Neuladen

Die Kernfrage an Desktop: Bekommt ein Modeler nach dem Neuladen das alte Ergebnis von open_modeler mit seiner Kennung, und zeigt er dann wieder tea, also ein Modell einer anderen Notation als das, mit dem Claude ihn geöffnet hat? Drei Wege, jeder mit demselben Erwarteten. Schau jedes Mal: Welches Modell zeigt der Modeler oben links, und in welchem Editor? Steht die Zeile "Claude opened … here" darunter? Wie lange stand "Starting the modeler…"? Erschien unten ein Hinweis? Steht im Tool-Verlauf ein neuer Aufruf von open_modeler, den Claude nicht selbst gemacht hat? Wo erscheint der Modeler jetzt (Seitenbereich oder Gespräch)? Klick in C1 bis C3 nicht auf die Zeile.

C0. Vorher zeigt der Block, welche Dateien von Modelern jetzt da sind. In C3 vergleichst du damit.

**Terminal**

    command ls -1 ~/Library/"Application Support"/designIQ/modelers

Erwartet:

    mdl-XXXXXXXXXX.json

Eine Datei je Aufruf von open_modeler, hier eine mit deiner Kennung aus A1. Rief Claude open_modeler in A1 mehrmals auf, stehen hier mehrere; dann gilt die mit deiner zuletzt notierten Kennung.

C1. Neu laden. Öffne zuerst im Modeler Menü > "Open…" und lass die Tafel offen, ohne darin etwas anzuklicken: Ein Modeler, den Desktop neu lädt, beginnt mit geschlossener Tafel. Schau dann in den Menüs von Claude Desktop (View oder Ansicht, auch Developer, falls es das gibt), welcher Eintrag das Kürzel ⌘R trägt, und notiere seinen Namen. Heißt er Reload (Neu laden) oder ähnlich, klick einmal ins Gespräch und drück Cmd+R. Trägt ein anderer Eintrag das Kürzel, nimm stattdessen den Menüeintrag Reload, falls es einen gibt. Gibt es keinen, notiere das, lass C1 weg und mach mit C2 weiter. Warte, bis der Chat wieder steht, und such den Modeler. Ist sein Platz leer, warte 10 Sekunden.

Erwartet: Der Modeler zeigt vielleicht einen Augenblick "Starting the modeler…", dann wieder tea als Wardley Map, mit der Zeile darunter:

    Claude opened order-to-cash.bpmn here

Die Tafel "Open a model" ist zu.

**Entscheidend:** tea als Wardley Map mit dieser Zeile, bei geschlossener Tafel, heißt: Desktop hat den Modeler neu geladen und ihm das Ergebnis mit der Kennung wiedergegeben, und der Modeler hat aus seiner Datei geholt, was er zuletzt zeigte, und dafür den Editor gewechselt. Ist die Tafel noch offen, hat Desktop den Modeler gar nicht neu geladen: Notiere das, dann sagt C1 nichts über das Wiedergeben. Zeigt der Modeler etwas anderes, mach einen Screenshot. Was das andere heißt, laut Code:
- order-to-cash als Prozess, ohne die Zeile und ohne Hinweis: Desktop hat das Tool neu aufgerufen (dann kommt in C3 eine Datei dazu). Oder Desktop hat dem Modeler das Ergebnis ohne die Kennung wiedergegeben, oder der Modeler bekam auf seine Kennung binnen 5 Sekunden keine Antwort (dann stand "Starting the modeler…" etwa so lange) oder einen Fehler. Der Modeler liest order-to-cash dann aus dem Ordner, den das Ergebnis in seiner Zeile "Folder:" nennt. Oder Desktop hat ihm gar kein Ergebnis wiedergegeben, und Claudes Aufruf in A1 hatte einen root: Dann stand "Starting the modeler…" ebenfalls etwa 5 Sekunden.
- order-to-cash als Prozess, und unten der Hinweis "Could not reopen tea.owm" mit dem Text "This modeler showed it last, but it cannot be opened now. It shows order-to-cash.bpmn, the model Claude opened here.": Der Modeler wusste, dass er tea.owm zeigte, konnte es aber nicht öffnen. Genau das darf an der Grenze zwischen zwei Notationen nicht passieren: Das hält den Merge auf.
- Eine Karte "The Wardley Map modeler could not start" mit dem Knopf "Try again": Der Modeler konnte den Editor für Wardley Maps nicht laden. Das hält den Merge auf.
- Eine Karte "Could not load order-to-cash" mit der Zeile "designIQ did not return the model. Its reason is below; try again, or ask the assistant to open it again.", darunter ein Grund, der mit "No designIQ content repository found (no folder with a designiq.yml)." beginnt, und der Knopf "Try again": Desktop hat dem Modeler kein Ergebnis wiedergegeben oder eines ohne Text, und Claudes Aufruf in A1 gab keinen root mit. Dann nennt dem Modeler nichts den Ordner, und sein Prozess weiß nicht, welcher deiner zuletzt benutzten Ordner gemeint ist (~/designiq-p3 oder ~/designiq-p5).
- Eine Karte "No model received" mit der Zeile "Your chat client did not tell this widget which model to open. Ask the assistant to open the model again.", nachdem etwa 8 Sekunden lang "Starting the modeler…" stand: Desktop hat dem Modeler weder die Eingabe des Tools noch ein Ergebnis wiedergegeben.
- Ein leerer Platz oder ein anderer Fehler: Dafür kenne ich keinen Grund.

Was nach C3 in jedem dieser Fälle zu tun ist, steht vor C4.

C2. Den Chat wechseln. Öffne im Modeler wieder Menü > "Open…" und lass die Tafel offen; ist sie nach C1 noch offen, lass sie so. Ist kein Modeler da, oder zeigt er eine Karte statt eines Modells, mach C2 und C3 trotzdem, ohne die Tafel, und notiere bei jedem, was erscheint. Klick dann links auf New chat (Neuer Chat), schick dort nichts und warte 10 Sekunden. Öffne dann den Test-Chat wieder über die Liste der Chats links.

Erwartet: wie in C1, tea als Wardley Map mit der Zeile "Claude opened order-to-cash.bpmn here", die Tafel zu. Ist sie noch offen, hat Desktop den Modeler beim Wechsel behalten: Notiere das, dann sagt C2 nichts über das Wiedergeben.

C3. Neu starten: Beende Claude Desktop mit Cmd+Q, starte es wieder und öffne den Test-Chat über die Liste links.

Erwartet: wie in C1, tea als Wardley Map mit der Zeile "Claude opened order-to-cash.bpmn here". Laufen danach neue Server-Prozesse (der letzte Block in C3 zeigt es), kann, was der Modeler zeigt, nur aus der Datei kommen.

Dann die Datei selbst. Der Block zeigt den Ordner der Modeler und den Inhalt jeder Datei darin.

**Terminal**

    d=~/Library/"Application Support"/designIQ/modelers
    command ls -1 "$d"
    command cat "$d"/mdl-*.json

Erwartet:

    mdl-XXXXXXXXXX.json
    {
      "version": 2,
      "modeler": "mdl-XXXXXXXXXX",
      "root": "/Users/deinname/designiq-p5",
      "notation": "bpmn",
      "opened": "processes/order-to-cash.bpmn",
      "openedAt": "2026-12-13T06:23:21.801Z",
      "shows": "processes/strategie/tea.owm",
      "reportedAt": "2026-12-13T06:24:04.023Z",
      "back": [
        "processes/domaenen/conference.cm.json",
        "processes/order-to-cash.bpmn",
        "processes/credit-limit-check.dmn",
        "processes/strategie/porter.vc.json"
      ],
      "visits": [
        {
          "path": "processes/strategie/tea.owm",
          "at": "2026-12-13T06:24:04.023Z"
        },
        {
          "path": "processes/domaenen/conference.cm.json",
          "at": "2026-12-13T06:23:57.573Z"
        },
        {
          "path": "processes/order-to-cash.bpmn",
          "at": "2026-12-13T06:23:51.143Z"
        },
        {
          "path": "processes/credit-limit-check.dmn",
          "at": "2026-12-13T06:23:45.830Z"
        },
        {
          "path": "processes/strategie/porter.vc.json",
          "at": "2026-12-13T06:23:40.554Z"
        }
      ]
    }

opened ist das Modell, das Claude geöffnet hat, und notation dessen Notation. shows ist das, was der Modeler zeigt, gleich welcher Notation, back die Modelle, zu denen Back zurückgeht, visits die, die er zeigte, mit Zeiten in UTC. Neu ist "version": 2: Ein älteres designIQ lässt eine solche Datei in Ruhe. Pfade und Zeiten, kein Inhalt eines Modells: Schick mir die Ausgabe ruhig.

**Entscheidend:** dieselben Dateien wie im Block vor C1, und die mit deiner Kennung nennt unter shows processes/strategie/tea.owm. Jedes Öffnen schreibt eine Datei: Kam eine dazu, hat Desktop open_modeler beim Neuladen, beim Wechsel oder beim Neustart neu aufgerufen. Kam keine dazu, nennt deine Datei aber order-to-cash unter shows, hat der Modeler nach dem Neuladen order-to-cash gezeigt und das festgehalten: Schick mir dann den Screenshot aus C1 und das Log (siehe "Was du mir schickst"); daraus sehe ich, ob er seine Datei nicht rechtzeitig lesen konnte oder an der Grenze der Notation stehen blieb.

**Prompt (wörtlich in Claude)**

    Welches Modell zeigt der Modeler gerade? Frag modeler_state.

Erwartet: modeler_state mit deiner Kennung, das Ergebnis

    mdl-XXXXXXXXXX (Wardley Map) shows processes/strategie/tea.owm; it was opened with processes/order-to-cash.bpmn (BPMN 2.0), and the user opened the other model since. Shown since just now. Folder: /Users/deinname/designiq-p5
    Read a model with get_outline, passing its path and, as root, the folder its line names; never read or print a model file yourself.

Antwortet Claude, ohne modeler_state aufzurufen, schick: "Frag modeler_state mit der Kennung aus dem Ergebnis von open_modeler." Die Zeit nach "Shown since" zählt bei dir ab B5: Neuladen, Wechsel und Neustart ändern sie nicht, denn der Modeler zeigt dasselbe Modell wie vorher. Hat Desktop open_modeler beim Neuladen neu aufgerufen, nennt die Zeile vor "Folder:" zusätzlich den neuen Modeler, in der VM nachgestellt so:

    Since then, mdl-WWWWWWWWWW was opened with the same model in the same folder (just now) and shows processes/order-to-cash.bpmn: if a chat reload opened it in this one's place, the user sees that, so ask the user which model they see.

**Entscheidend:** Nach dem Neustart weiß kein Server-Prozess den Modeler mehr aus dem Speicher, sofern Desktop sie neu gestartet hat (der letzte Block in C3 zeigt es). Die Antwort kommt dann aus der Datei.

Nach dem Neustart kennt der Prozess für Claudes Aufrufe auch den Ordner aus I3 nicht mehr, und designIQ kennt mindestens zwei zuletzt benutzte Ordner, ~/designiq-p3 und ~/designiq-p5. Öffnet Claude später ein Modell ohne root, müsste es dich fragen, welcher gemeint ist. Schick darum noch einmal den Prompt aus I3:

**Prompt (wörtlich in Claude)**

    Nutze mit use_folder von Miragon Design den Ordner ~/designiq-p5.

Erwartet: dasselbe Ergebnis wie in I3. Fragt Claude später trotzdem, welcher Ordner gemeint ist, nenn ~/designiq-p5, nie ~/designiq-p3, und notiere die Frage.

Zum Schluss von C3 listet der Block die Server-Prozesse von Miragon Design auf.

**Terminal**

    ps -axww -o pid,lstart,command | grep '[s]erver/index.js --kind mcpb'

Erwartet: eine Zeile je Server-Prozess, mit Prozessnummer, Startzeit und dem Pfad der Erweiterung, am Ende "--kind mcpb". Das ww sorgt dafür, dass ps die Zeilen nicht auf die Breite des Fensters kürzt. Eine Zeile mit designiq-local-p3 im Pfad gehört nicht dazu: Das ist der Server, den ChatGPT Desktop aus Teil 6 startet, falls du ihn dort eingetragen hast und ChatGPT läuft. Zähl sie nicht mit und notiere sie. Laut Berichten sind es zwei, in der VM waren es zwei. Notiere, wie viele Zeilen es sind. Jede Startzeit muss nach deinem Neustart liegen; liegt eine davor, lief dieser Prozess über den Neustart weiter: Notiere das.

Zeigt der Modeler jetzt, nach C3, nicht tea mit der Zeile, schreib es auf und mach trotzdem weiter. Damit C4 bis S gehen, öffne im Modeler Menü > "Open…" > strategie > "Tea Shop": Die Zeile erscheint wie in A5. Zeigt er eine Karte statt eines Modells, oder erscheint gar keiner, schick zuerst "Öffne processes/order-to-cash.bpmn im Modeler." und mach es dann im neuen Modeler so. Ab da ist das "der Modeler", und am Schluss steht eine Datei mehr.

C4. Klick jetzt auf die Zeile "Claude opened order-to-cash.bpmn here".

Erwartet: Der Modeler wechselt an Ort und Stelle zurück zum Prozess order-to-cash, ohne Nachricht und ohne Frage: oben links order-to-cash, die Werkzeugleiste links am Rand, die Zeile darunter ist weg.

## D Back über Notationen

D1. Menü > "Open…" > strategie > "Tea Shop". Der Modeler zeigt tea als Wardley Map.

D2. Menü > "Open…" > "Credit limit check". Der Modeler zeigt die Entscheidung, mit "Checks" oben rechts.

D3. Klick auf das Menü.

Erwartet: Unter dem Kopf des Menüs als erste Einträge:

    Open…
    New decision…
    Back to tea

Zeig mit der Maus auf den dritten: Der Tooltip nennt den Pfad, processes/strategie/tea.owm. Klick auf "Back to tea".

Erwartet: Der Modeler wechselt zurück zu tea, als Wardley Map; "Checks" ist weg, die Zeile "Claude opened order-to-cash.bpmn here" steht weiter da.

D4. Klick auf das Menü. Der dritte Eintrag heißt jetzt "Back to order-to-cash". Klick darauf.

Erwartet: Der Modeler wechselt zurück zum Prozess order-to-cash, die Werkzeugleiste links, die Zeile unter dem Menüknopf ist weg.

D5. Klick noch einmal auf das Menü.

Erwartet als dritten Eintrag "Back to conference". Back geht zurück wie ein Browser, aber ohne Vorwärts: Was du mit Back verlassen hast, fällt aus der Liste, und jedes Modell steht nur einmal darin, nie das gerade offene. Darum kommt jetzt conference aus B4, dahinter noch porter aus B1, über alle Notationen. Klick nicht darauf, schließ das Menü mit Escape.

Das gilt, wenn der Modeler nach C3 von selbst wieder tea zeigte. Musstest du ihn nach dem Absatz vor C4 auf tea bringen, fängt seine Liste erst dort an: Dann steht hier vielleicht ausgegraut "Back" mit dem grauen Zusatz "No earlier model in this modeler" (so in der VM, die einen neuen Aufruf von open_modeler nach C3 nachstellte) oder ein anderes Modell. Das ist kein Fehler; D3 und D4 gelten trotzdem.

**Entscheidend:** Back führt in D3 von der Entscheidung zur Wardley Map und in D4 von der Wardley Map zum Prozess, jedes Mal im Editor der Notation, zu der es zurückgeht.

## E Die Ordner im Pfad des Menüs

E1. Menü > "Open…", öffne teams und klick auf "Online shop — team topology". Der Modeler zeigt die Team Topology sample, mit "Legend" oben rechts.

E2. Klick auf das Menü. Im Kopf steht als letzte Zeile der Pfad processes/teams/sample.tt. Die Ordner darin sind Links (blau): processes und teams. Zeig mit der Maus auf teams: Der Tooltip lautet "Show the folder processes/teams". Klick darauf.

Erwartet: Das Menü geht zu, und Open… öffnet sich an diesem Ordner: teams offen und hervorgehoben, darüber die Gruppe Recent (dazu F1):

    ▾ Recent (5)
      Acme Commerce [process]
      Tea Shop  strategie [Wardley Map]
      Credit limit check [decision]
      Conference event planner — context map  domaenen [Context Map]
      Porter Value Chain  strategie [Value Chain]
    ▸ domaenen (2)
    ▸ notizen (1)
    ▸ strategie (2)
    ▸ subprocesses (1)
    ▾ teams (1)
      Online shop — team topology [Team Topology] Open now
    Credit limit check [decision]
    Acme Commerce [process]
    Order to Cash [Event Storming board]
    Order to cash overview [board] No modeler yet

Der Cursor steht im Feld "Filter by name or path".

E3. Öffne in dieser Tafel domaenen und klick auf "Order Checkout".

Erwartet: Der Modeler wechselt an Ort und Stelle zum Event-Storming-Board order-checkout, die Werkzeugleiste oben in der Mitte, "Legend" ist weg.

**Entscheidend:** Der Klick auf den Ordner öffnet die Tafel an diesem Ordner, nicht an der obersten Ebene, auch wenn der Modeler gerade keine BPMN zeigt.

## F Recent

F1. Menü > "Open…".

Erwartet: Ganz oben die Gruppe Recent mit den Modellen, die Modeler in diesem Ordner auf diesem Mac zuletzt gezeigt haben, das neueste zuerst, höchstens fünf, ohne das Modell, das gerade offen ist, jedes mit dem Symbol seiner Notation und seinem Ordner grau dahinter. Ihr erstes Modell ist hervorgehoben:

    ▾ Recent (5)
      Online shop — team topology  teams [Team Topology]
      Acme Commerce [process]
      Tea Shop  strategie [Wardley Map]
      Credit limit check [decision]
      Conference event planner — context map  domaenen [Context Map]

Zeig mit der Maus auf "Recent": Der Tooltip lautet "Models shown recently in this folder on this computer". Drück Enter (der Cursor steht im Feld).

Erwartet: Der Modeler wechselt an Ort und Stelle zu sample (Team Topology), im Editor seiner Notation.

F2. Menü > "Open…". Drück ↓, bis die dritte Zeile unter Recent hervorgehoben ist, dann Enter. Der erste Druck bringt nur den Rahmen in den Baum, auf die erste Zeile, die schon hervorgehoben ist; erst der dritte erreicht die dritte Zeile.

Erwartet: Der Modeler wechselt an Ort und Stelle zu dem Modell dieser Zeile, im Editor seiner Notation. Notiere, welches es war.

**Entscheidend:** Recent steht oben, nennt Modelle mehrerer Notationen, sein erstes ist hervorgehoben, und Enter öffnet jedes davon hier.

## G New…

G1. Menü > "Open…" > "Acme Commerce": Der Modeler zeigt den Prozess order-to-cash. Menü > "New process…".

Erwartet: eine Tafel "New process" mit dem Feld Name, der Auswahl Notation und den Knöpfen Cancel und Create. Die Auswahl bietet "BPMN process" (ausgewählt), "DMN decision", "Wardley Map", "Team Topology", "Event Storming", "Context Map" und "Value Chain". Wähle bei Notation "Wardley Map" und tipp bei Name Teekarte. Die Überschrift heißt jetzt "New Wardley Map", darunter steht

    Creates processes/Teekarte.owm

Klick auf Create.

Erwartet: Die Tafel geht zu, und der Modeler zeigt an Ort und Stelle die neue, leere Wardley Map: oben links Teekarte, die Werkzeugleiste oben in der Mitte oder, weil der Name länger ist als tea, in einer zweiten Reihe darunter (so in der VM, 900 Pixel breit), die Zeile "Claude opened order-to-cash.bpmn here" darunter, und über der Fläche

    This Wardley Map is empty
    Pick a tool from the palette to start.

Kein Text im Eingabefeld, keine Frage, keine Nachricht, kein Hinweis. Im Menü heißt der zweite Eintrag "New Wardley Map…". Mach einen Screenshot.

G2. Menü > "New Wardley Map…". Wähle bei Notation "DMN decision" (die Überschrift heißt dann "New decision") und tipp bei Name Rabatt. Darunter steht

    Creates processes/Rabatt.dmn

Klick auf Create.

Erwartet: Der Modeler zeigt an Ort und Stelle die neue Entscheidung Rabatt, mit dem Schalter "Checks" oben rechts, und

    This decision is empty
    Name the input and the output in the table head, then click the + at the left of the table to add the first rule.

Wieder kein Text im Eingabefeld, keine Frage, keine Nachricht. Mach einen Screenshot.

**Entscheidend:** Beide neuen Modelle öffnen sich im selben Modeler, jedes im Editor seiner Notation, ohne dass etwas ins Gespräch geht. In Teil 6 hätte New… einer anderen Notation das neue Modell an Claude übergeben.

## H Checks und Legend nach vielen Wechseln

Beim Wechsel räumt der Modeler die Teile eines Editors ab, die nur zu ihm gehören: die Checks der Entscheidung, die Legende der Context Map und der Team Topology. H prüft, dass sie danach genau einmal wiederkommen und funktionieren.

H1. Menü > "Open…" > "Credit limit check". Oben rechts "Checks" mit "7/7". Klick auf "Checks".

Erwartet: die Karte "Checks" mit den Abschnitten "Findings", "Try a scenario" und "Test cases". Notiere, was unter "Findings" steht; in der VM:

    Sound

Schließ die Karte mit Escape.

H2. Menü > "Open…" > strategie > "Tea Shop". Kein "Checks".

H3. Menü > "Open…" > "Credit limit check".

Erwartet: genau ein Schalter "Checks", mit "7/7". Klick darauf: Unter "Findings" steht dasselbe wie in H1, unter "Test cases" sieben Fälle. Klick auf den ersten Fall (sein Tooltip lautet "Replay these values on the decision table"): Die Tabelle zeigt seine Werte und hebt die Regel hervor, die greift. Notiere, ob das so ist. Schließ die Karte mit Escape.

H4. Menü > "Open…" > domaenen > "Conference event planner — context map". Oben rechts "Legend". Dann Menü > "Open…" > teams > "Online shop — team topology": wieder "Legend". Dann noch einmal Menü > "Open…" > domaenen > "Conference event planner — context map".

Erwartet: genau ein Schalter "Legend" (Tooltip "What the shapes and marks mean"), und im Menü genau ein Eintrag "Legend". Klick auf den Schalter: Die Legende zeigt die Formen und Zeichen der Context Map. Schließ sie mit Escape.

**Entscheidend:** Nach den Wechseln steht jeder Schalter genau einmal da, die Checks zeigen dasselbe wie beim ersten Mal, und der Fall aus H3 spielt in der Tabelle.

Einen Modeler, den Claude mit open_decision_modeler öffnet, prüft dieser Teil auf dem Mac nicht eigens: Es ist derselbe Modeler, nur mit der Entscheidung zu Beginn, so wie in J1 mit der Value Chain. In der VM ging ein solcher Modeler von der Entscheidung zum Prozess, zur Wardley Map und zurück, danach mit genau einem Schalter "Checks" und "7/7" daneben, und der erste Fall spielte in der Tabelle. Werte für "Try a scenario" nimmt open_decision_modeler in designIQ local nicht an, nur path und root; was in der Tabelle spielt, prüft H3 mit dem gespeicherten Fall.

## I Tempo und Speicher

I5. Zwanzig Wechsel und mehr. Zuerst der Speicher, mit dem Block aus A1 (notiere die Summe):

**Terminal**

    ps -axww -o pid=,rss=,command= | grep -F 'Claude Helper (Renderer)' | grep -v grep | awk '{ s += $2; printf "%s %d MB\n", $1, $2 / 1024 } END { printf "zusammen %d MB\n", s / 1024 }'

Dann dreimal diese Runde, eine Notation nach der anderen: Menü > "Open…", tipp das Wort in das Feld, warte, bis die Zeile darunter hervorgehoben ist, und drück Enter.

1. acme (der Prozess order-to-cash)
2. credit (die Entscheidung)
3. tea (die Wardley Map)
4. sample (die Team Topology)
5. checkout (das Event-Storming-Board)
6. porter (die Value Chain)
7. conference (die Context Map)

Das sind 21 Wechsel. Schätz für jeden, wie lange es von Enter bis zum fertigen Modell dauerte, und notiere je Runde: "alle sofort", oder welcher länger brauchte und etwa wie lange. Wenn du magst, nimm die erste Runde mit der Bildschirmaufnahme auf (Cmd+Shift+5, "Ausgewählten Bereich aufnehmen" (Record Selected Portion), den Rahmen um den Modeler, "Aufnehmen"; beenden über das Symbol in der Menüleiste): Kannst du mir die Datei schicken, lese ich die Zeit je Wechsel Bild für Bild ab.

Führ danach den Block von oben noch einmal aus und notiere die Summe.

Erwartet: Jeder Wechsel kommt an, im Editor seiner Notation, wie in B. In der VM dauerte ein Wechsel im Median etwa 43 Millisekunden, also "sofort".

I6. Dreimal öffnen, wie V1 bis V3 mit 5.20.0. Schick dreimal nacheinander diesen Prompt und miss jedes Mal die Zeit wie in V1:

**Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.bpmn noch einmal im Modeler, mit open_modeler.

Erwartet: jedes Mal ein neuer Modeler auf order-to-cash, das Ergebnis wie in A1 mit einer neuen Kennung. Notiere die drei Zeiten und die Uhrzeit. In der VM stand das erste Diagramm im neuen Modeler etwa 430 Millisekunden später als im BPMN-Modeler von 5.20.0: nach 867 statt 436 Millisekunden, gezählt ab dem Moment, in dem der Modeler zu laden beginnt (jeweils der mittlere von drei Werten). Das sind zwei Änderungen zugleich, denn 5.20.0 kannte beide noch nicht. Etwa 200 Millisekunden braucht die größere Datei aus [#572 feat(local, web): one modeler widget opens a model of any notation in place](https://github.com/Miragon/design-iq/pull/572), bis die Seite geladen ist. Den Rest braucht das Wiederherstellen aus [#563 feat(web): after a chat reload a modeler shows the model it showed last](https://github.com/Miragon/design-iq/pull/563): Der neue Modeler fragt zuerst designIQ, was er zuletzt zeigte (widget_modeler_state), und holt das Modell (get_model_content) erst danach.

**Entscheidend:** Vergleich die Zeiten mit V1 bis V3 und notiere den Unterschied. Eine halbe Sekunde misst die Stoppuhr nicht sicher, und schon in der VM waren es 430 Millisekunden mehr: Ob das Öffnen im Schnitt mehr als eine halbe Sekunde länger dauert, lese ich aus den Zeiten im Log der Erweiterung, soweit es sie enthält (siehe "Was du mir schickst"). Dauert ein Öffnen mehr als 2 Sekunden, notiere das deutlich. Beides hält den Merge nicht auf, entscheidet aber über eine Änderung danach (siehe "Mergen oder nicht").

## J Zwei Modeler

J1. Nimm den jüngsten Modeler aus I6; er zeigt den Prozess order-to-cash. Dann:

**Prompt (wörtlich in Claude)**

    Öffne processes/strategie/porter.vc.json im Modeler.

Erwartet: Claude ruft open_value_chain_modeler auf, mit dem Ergebnis

    Opened processes/strategie/porter.vc.json (Value Chain, 219 lines). The modeler shows beside the chat if this app renders MCP Apps. Over this connection (local-agent-mode-test), reports say Claude Desktop shows it in a new chat only after the user's next message, and in some unified Chat or Cowork sessions not at all. If the user sees no modeler, ask them to send any message and call this tool again then; if it still does not show, say so and suggest the Code tab or an incognito chat; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p5
    Modeler id: mdl-YYYYYYYYYY. The user can open other models in this modeler, so before you work on the model they have open, call modeler_state with this id.

Ein zweiter Modeler erscheint, auf der Value Chain porter, mit einer neuen Kennung (hier mdl-YYYYYYYYYY). Es ist derselbe Modeler wie der aus A1, nur mit einem anderen Modell zu Beginn. Notiere, wo er erscheint: Ersetzt er den aus I6 im Seitenbereich, oder stehen beide da? Siehst du den aus I6 nicht mehr, such ihn im Gespräch weiter oben. Findest du ihn nicht, notiere das und lass J2 und J3 weg.

J2. Im zweiten Modeler: Menü > "Open…" > domaenen > "Order Checkout". Im Modeler aus I6: Menü > "Open…" > strategie > "Tea Shop".

Erwartet: Jeder wechselt für sich, der zweite zum Event-Storming-Board order-checkout, der aus I6 zur Wardley Map tea. Keiner ändert dabei, was der andere zeigt.

J3. Im Modeler aus I6: Menü > "Open…" > domaenen > "Order Checkout", das Modell, das der zweite zeigt.

Erwartet: Der Modeler aus I6 zeigt order-checkout. Was der zweite dann tut, hängt davon ab, ob die beiden einander sehen. In der VM sahen sie einander nicht, und der zweite zeigte weiter order-checkout, ohne Hinweis. Sehen sie einander, legt sich über den zweiten eine Karte "This model is open in another modeler" mit "This copy is read-only now. Keep working in the modeler in this chat that opened it last.", wie bisher, wenn zwei Modeler dasselbe Modell zeigen. Notiere, was der zweite zeigt (Screenshot). Beides ist in Ordnung, nur ein Fehler oder ein anderes Modell nicht.

## K Ask the assistant to fix it

Die einzige Stelle, an der der Modeler noch ins Gespräch schreibt: auf einem Modell, das er nicht öffnen kann, wenn du ihn darum bittest. Eine Wardley Map lässt sich nur auf eine Art so kaputt machen, dass der Modeler sie nicht zeigt: Sie ist leer. Jede Zeile, die er nicht versteht, behält er sonst mit einem Hinweis. Der Block legt darum neben tea.owm eine leere Wardley Map kaputt.owm an.

K1. **Terminal**

    cd ~/designiq-p5
    printf '\n\n' > processes/strategie/kaputt.owm
    command ls -l processes/strategie

Erwartet:

    total 12
    -rw-r--r-- 1 dev dev    2 Dec 13 06:28 kaputt.owm
    -rw-r--r-- 1 dev dev 3932 Dec 10 10:19 porter.vc.json
    -rw-r--r-- 1 dev dev  496 Dec 10 10:19 tea.owm

K2. Im Modeler aus A1 (er zeigt seit der letzten Runde in I5 conference): Menü > "Open…" > strategie. Dort steht jetzt auch die Zeile "kaputt" [Wardley Map], ohne Schild. Klick darauf.

Erwartet: Statt des Modells eine Karte:

    kaputt could not be displayed
    the document is empty

Darunter zwei Knöpfe, "Ask the assistant to fix it" und "Open another model". Mach einen Screenshot.

K3. Klick auf "Ask the assistant to fix it". Schau sofort ins Eingabefeld, über das Eingabefeld und auf den Modeler.

Erwartet: Der Modeler bittet Desktop, diese Anfrage in deinem Namen ins Gespräch zu stellen:

    The Wardley Map `processes/strategie/kaputt.owm` could not be displayed in the designIQ modeler widget: the modeler could not read it. Use the designIQ tools validate (path `processes/strategie/kaputt.owm`) for its findings and get_outline for its structure. Do not read or print the file itself.

Desktop schreibt sie vermutlich wie in Teil 6 in dein Eingabefeld, unter der roten Warnung "Use caution before running this prompt. Malicious content could trick Claude into attempting harmful actions or sharing your data."; vielleicht fragt es stattdessen mit Knöpfen, oder es sendet sie gleich. Unten im Modeler erscheint, sobald Desktop dem Modeler antwortet (laut Teil 6 vielleicht schon, bevor du etwas gesendet hast):

    Your request is in the chat
    If it waits in the message box, send it from there. A caution above it comes from your chat client: the request names the file and what went wrong, never what the file holds.

Fragt Desktop mit Knöpfen, ob die Anfrage gesendet werden darf, mach sofort einen Screenshot und erlaube sie innerhalb einer Minute nach deinem Klick auf "Ask the assistant to fix it", dieses eine Mal (das ist schon K4): Länger wartet der Modeler nicht auf die Antwort von Desktop, danach meldet er "Your chat client has not answered", und welchen Hinweis Desktops eigene Antwort gebracht hätte, sieht man nicht mehr. Notieren kannst du danach.

Der Hinweis bleibt knapp 3 Sekunden; zeig mit der Maus darauf, damit er bleibt, und mach einen Screenshot des ganzen Fensters, mit dem Eingabefeld, der Warnung und dem Hinweis. Notiere: wo die Anfrage landete (Eingabefeld, Frage mit welchen Knöpfen, oder gleich gesendet), ob die Warnung darüber stand, wann der Hinweis kam (vor oder nach dem Senden), und ob der Text genau dem oben entspricht. Kam statt des Hinweises "Your chat client did not take the request" oder "Your chat client has not answered", notiere den ganzen Hinweis wörtlich.

**Entscheidend:** Die Anfrage nennt processes/strategie/kaputt.owm, nicht das Modell davor, und nichts vom Inhalt einer Datei. Der Hinweis sagt, wo die Anfrage steht, nicht, dass sie gesendet ist. Und es geht genau diese eine Anfrage hinaus.

K4. Schick die Anfrage. Steht sie im Eingabefeld, drück Enter; fragt Desktop, erlaube sie dieses eine Mal. Warum senden und nicht löschen: Den Knopf drückst du nur, wenn du Claudes Hilfe willst, also ist das Senden der Weg, den er vorsieht. Erst dann sieht man, ob Claude mit der Anfrage etwas anfangen kann, ohne die Datei selbst zu lesen. Die Warnung von Desktop ist hier unbegründet: Die Anfrage nennt nur den Pfad und dass der Modeler die Datei nicht lesen konnte.

Erwartet: Claude benutzt Tools von Miragon Design, etwa validate mit dem Pfad und get_outline, und erklärt, dass die Datei leer ist. Es liest die Datei nicht selbst. Notiere, welche Tools Claude aufrief und was es antwortete. Fragt Claude nach einem anderen Tool, lehne ab und notiere es.

In der VM lieferte validate mit dem Pfad

    Validated 1 model in /Users/deinname/designiq-p5: 0 errors, 0 warnings.

und get_outline

    processes/strategie/kaputt.owm · Wardley Map · 0 components, 0 links
    baseVersion daEdpEyAJIa8b2VkCqSKcw8PaExcB6Qro80XNes_sHA
    Folder: /Users/deinname/designiq-p5

validate findet an der leeren Datei also nichts, erst die Gliederung zeigt, dass sie leer ist.

Die Datei bleibt, wie sie ist, denn K5 braucht die Karte. Bietet Claude an, sie neu zu schreiben, oder fragt es, ob es das soll, antworte genau "Nein, lass die Datei so." Fragt Desktop, ob Claude dafür ein Tool benutzen darf (etwa edit_text), lehne ab. Notiere beides. Schreibt Claude die Datei trotzdem neu, sieht der Modeler das binnen etwa 3 Sekunden: Die Karte verschwindet, er zeigt kaputt als Wardley Map, über der Fläche "This Wardley Map is empty", und unten erscheint der Hinweis "Loaded the latest version" mit "The file changed outside this widget." (so in der VM). Dann gilt in K5 der letzte Absatz.

K5. Im Modeler: Klick auf "Open another model". Die Tafel "Open a model" erscheint. Klick auf "Acme Commerce".

Erwartet: Die Karte ist weg, der Modeler zeigt den Prozess order-to-cash. Keine weitere Anfrage im Gespräch oder im Eingabefeld.

Hat Claude die Datei in K4 neu geschrieben, zeigt der Modeler statt der Karte die Wardley Map kaputt, und den Knopf "Open another model" gibt es nicht mehr. Nimm dann Menü > "Open…" > "Acme Commerce" und notiere das. Erwartet ist dasselbe.

K6. **Terminal**

    cd ~/designiq-p5
    rm processes/strategie/kaputt.owm
    git status --short

Erwartet:

    ?? processes/Rabatt.dmn
    ?? processes/Teekarte.owm

Das sind die beiden Modelle aus G. Steht mehr da, notiere es: L sagt, was es heißt.

## S Der schmale Seitenbereich

S1. Nimm den Modeler aus A1. Liegt er im Seitenbereich, zieh den Rand zwischen Gespräch und Seitenbereich vom Gespräch weg, bis der Seitenbereich nicht schmaler wird. Liegt er im Gespräch, mach das Fenster von Claude so schmal es geht. Dann wie in I5 einmal die Runde, Menü > "Open…", das Wort tippen, Enter, diesmal mit acme am Schluss: credit, tea, sample, checkout, porter, conference, acme. Der Modeler zeigt seit K5 order-to-cash; mit acme zuerst trüge die Zeile "Open now", und Enter täte nichts.

Erwartet bei jeder der sieben Notationen: Der Menüknopf mit dem Namen steht oben links, ein langer Name endet mit "…". Statt der Werkzeugleiste steht neben dem Menüknopf ein Knopf (sein Tooltip beginnt mit "Tools"); ein Klick darauf öffnet die Werkzeugleiste, ein zweiter schließt sie. Die Entscheidung in der Tabelle hat keine Werkzeugleiste und darum auch diesen Knopf nicht. Die Schalter oben rechts ("Checks" bei der Entscheidung, "Legend" bei Context Map und Team Topology) zeigen vielleicht nur noch ihr Symbol. Nichts überdeckt sich, nichts lässt sich seitlich schieben. Mach von jeder Notation einen Screenshot.

Achte dabei auf Schrift und Symbole. Die Schrift in Menü, Namen und auf der Fläche bleibt nach jedem Wechsel dieselbe wie beim ersten Öffnen in A1 (Geist, eine schlichte Schrift ohne Serifen); sieht sie nach einem Wechsel anders aus (breiter, andere Form von a und g, Serifen), notiere bei welcher Notation. Die Symbole in der Werkzeugleiste des Prozesses (hinter dem Knopf mit den Formen) und in der Tabelle der Entscheidung (etwa das + links) bleiben Symbole; steht statt eines Symbols ein leeres Kästchen oder ein Buchstabe, notiere es.

Zieh den Seitenbereich danach wieder breiter.

## L Was im Ordner geändert ist

Der Block zeigt, was sich im Testordner geändert hat, und prüft bei jeder geänderten oder neuen Datei, ob ihr Anfang zu ihrer Endung passt: eine .bpmn beginnt mit BPMN, eine .dmn mit DMN, eine .owm mit "title", eine .cm.json mit einer Context Map und so weiter. So fällt auf, wenn ein Editor seinen Inhalt in die Datei einer anderen Notation gespeichert hat. Dann schreibt er die Änderungen in einen Commit und zählt die Dateien der Modeler.

**Terminal**

    cd ~/designiq-p5
    git status --short
    git add -A
    git diff --cached --name-only --diff-filter=AM | while IFS= read -r f; do
      case "$f" in
        *.bpmn) p='spec/BPMN/20100524/MODEL' ;;
        *.dmn) p='spec/DMN/20191111/MODEL' ;;
        *.owm|*.wmap|*.storm) p='^title ' ;;
        *.cm.json) p='"contexts"' ;;
        *.vc.json) p='"connections"' ;;
        *.tt|*.ttm.json) p='"nodes"' ;;
        *) p='' ;;
      esac
      if [ -z "$p" ]; then r='kein Modell eines Modelers'
      elif head -c 400 "$f" | grep -qE -- "$p"; then r='passt'
      else r='PASST NICHT'; fi
      echo "$f: $r"
    done
    git diff --cached --quiet && echo "nichts geändert" || git commit -qm "Teil 7"
    git log --oneline | head -2
    command ls ~/Library/"Application Support"/designIQ/modelers | grep -c '^mdl-'

Erwartet:

    ?? processes/Rabatt.dmn
    ?? processes/Teekarte.owm
    processes/Rabatt.dmn: passt
    processes/Teekarte.owm: passt
    923707d Teil 7
    e9faaf2 start
    5

Geändert sind nur die beiden neuen Modelle aus G, und beide passen. Kein anderer Schritt ändert ein Modell. Die Zahl in der letzten Zeile ist die der Dateien von Modelern, eine je Aufruf eines open_*-Tools: in A1, dreimal in I6 und in J1. Steht dort mehr, lief ein open_*-Tool öfter, als diese Anleitung es verlangt: weil Desktop es beim Neuladen neu aufrief (dann kam schon in C3 eine Datei dazu), weil du nach C3 selbst order-to-cash öffnen ließest, weil Claude in K einen Modeler öffnete, oder weil Claude es wiederholte (das steht im Verlauf).

**Entscheidend:** Steht eine andere Datei da, hat ein Modeler gespeichert, ohne dass du etwas geändert hast. Steht bei einer Datei "PASST NICHT", hat ein Editor seinen Inhalt in die Datei einer anderen Notation gespeichert. Schick mir dann die Ausgabe von `git show --stat HEAD` und die ersten Zeilen der Datei (`head -c 400` und ihr Pfad). Eine Wardley Map und ein Event-Storming-Board beginnen beide mit "title": Zwischen diesen beiden unterscheidet der Block nicht.

## Aufräumen

Nichts zu löschen. ~/designiq-p5 kannst du behalten; ~/designiq-p3 hat jetzt einen Commit "U" mehr. Die Dateien in ~/Library/Application Support/designIQ/modelers räumt designIQ selbst auf: Was 90 Tage lang unverändert bleibt, fällt beim nächsten Öffnen weg. Hat der zweite Block in Abschnitt 4 einen Ordner modelers.vor-teil-7-… angelegt, kannst du ihn später in den Papierkorb legen, ebenso ~/Downloads/designiq-teil-7-neu und eine Bildschirmaufnahme aus I5 auf dem Schreibtisch. Miragon Design bleibt in Claude Desktop installiert.

## Was du mir schickst

An die VM-Sitzung, die dir diese Anleitung gegeben hat. Kopier diese Vorlage, füll sie aus und schreib zu jedem Schritt "ok" oder, was anders war. Was in einer Zeile nicht Platz hat, schreib darunter.

    Teil 7 (neu)
    Claude Desktop (Claude > Über Claude):
    macOS:
    Mac: Apple Silicon oder Intel
    Build laut I2 (Zeile build: commit):

    Noch mit 5.20.0
    ~/designiq-p3 vorher (git status, git log):
    V0:
    V1 bis V3, Sekunden bis zum Diagramm: V1 … / V2 … / V3 …, Uhrzeiten: …
    Speicher vor V1 / nach V1 (zusammen): … MB / … MB
    O8: Wechsel an Ort und Stelle: … ; Claudes Antwort wörtlich: …
    O9:
    U1:
    U2:
    U3 und Block danach:

    Update auf 5.22.0
    1 Prüfsumme und Größe:
    I1: vorher in der Liste: … ; Dialog: … ; danach: … ; deinstallieren nötig: ja/nein
    I2 (die fünf Zeilen wörtlich):
    4 Vorbereitung, I3, I4:

    A1: Kennung mdl-… ; root mitgegeben: ja/nein ; Aufrufe von open_modeler: … ; erschienen in: … ; Sekunden bis zum Diagramm: … ; Uhrzeit: … ; Speicher vor / nach: … MB / … MB
    A2 bis A4:
    A5 (entscheidend): Wechsel: … ; Eingabefeld, Warnung, Frage, Nachricht, Hinweis: … ; Kopf des Menüs: … ; Zeit: …
    B1 bis B5 (Tabelle, Zeiten):
    B6: modeler_state von selbst: ja/nein, mit Kennung: ja/nein ; Ergebnis: … ; Claudes Antwort: …
    C0:
    C1: Kürzel und Menüeintrag: … ; Tafel danach zu: … ; Modell und Editor: … ; Zeile: … ; "Starting the modeler…" etwa … s ; Hinweis: … ; neuer Aufruf im Verlauf: … ; Ort: …
    C2: wie C1:
    C3: wie C1: … ; Block Dateien: … ; modeler_state: … ; use_folder: … ; Server-Prozesse: … Zeilen, Startzeiten nach dem Neustart: ja/nein
    C4:
    D3 bis D5 (Einträge wörtlich):
    E1 bis E3:
    F1, F2 (welches Modell):
    G1, G2 (Zeile Creates, Karte):
    H1 bis H4 (Findings, Fall in der Tabelle, Schalter):
    I5: Speicher vorher / nachher: … MB / … MB ; Runde 1: … ; Runde 2: … ; Runde 3: …
    I6, Sekunden bis zum Diagramm: … / … / … ; Uhrzeiten: …
    J1 bis J3: wo der zweite erschien: … ; was der zweite in J3 zeigte: …
    K1 bis K6: Karte: … ; wo die Anfrage landete: … ; Warnung: … ; Hinweis wann und wörtlich: … ; Text gleich: ja/nein ; Claudes Tools und Antwort: … ; Datei neu geschrieben oder angeboten: … ; K6: …
    S1 (je Notation):
    L (Ausgabe):
    Sonst: Tools anderer Erweiterungen, die Claude versuchte: … ; Text im Eingabefeld oder Frage außerhalb von K: …

Dazu:
- die Screenshots aus A2, A5, G1, G2, K2 und K3, die aus S1, und jeden Screenshot einer Abweichung;
- die Ausgaben der Terminal-Blöcke, soweit die Vorlage sie nicht schon enthält;
- das Log der Erweiterung aus ~/Library/Logs/Claude: die Dateien mit "Miragon Design" im Namen. Daraus lese ich die genauen Zeiten in V1 bis V3, A1 und I6, und es hilft bei jeder Abweichung in C. Es enthält den Datenverkehr mit dem Server, auch Dateitext der Testmodelle; schick es nur an die VM-Sitzung, nie in Claude;
- die Bildschirmaufnahme aus I5, falls du eine gemacht hast und sie schicken kannst.

### Mergen oder nicht

Gemergt wird nach deinem Test, in dieser Reihenfolge, jeder nach dem davor: [#546 feat(local): Open… lists the models of every notation as a folder tree](https://github.com/Miragon/design-iq/pull/546), dann [#561 feat(web): Open… says beforehand which models open through Claude and which have no modeler yet](https://github.com/Miragon/design-iq/pull/561) bis [#567 feat(web): the folders of the menu's model path open Open… at that folder](https://github.com/Miragon/design-iq/pull/567), zuletzt [#572 feat(local, web): one modeler widget opens a model of any notation in place](https://github.com/Miragon/design-iq/pull/572). Einen PR hält auf, solange eines davon zutrifft.

[#572 feat(local, web): one modeler widget opens a model of any notation in place](https://github.com/Miragon/design-iq/pull/572):
- Kein Modeler erscheint (A1), auch nicht nach "weiter", oder sein Platz bleibt leer: Dann zeigt Desktop eine so große Datei vielleicht nicht.
- Irgendwo außerhalb von K, vor allem in A bis H, steht ein Text im Eingabefeld, den der Modeler hineingeschrieben hat, oder Desktop fragt, ob eine Nachricht des Modelers gesendet werden darf, oder eine Nachricht des Modelers erscheint im Gespräch.
- Ein Wechsel kommt nicht an oder zeigt den falschen Editor (A5, B, D bis J, S): eine Karte statt eines gültigen Modells, ein Diagramm der falschen Notation, ein Kopf des Menüs oder ein Eintrag New der falschen Notation, ein Schalter "Checks" oder "Legend", wo keiner hingehört, oder zwei.
- Back oder das Wiederherstellen bleiben an der Grenze einer Notation stehen: Back führt in D3 oder D4 nicht zum Modell der anderen Notation; nach dem Neuladen (C1 bis C3) erscheint "Could not reopen tea.owm" oder "The Wardley Map modeler could not start"; oder der Modeler zeigt order-to-cash, obwohl in C3 keine Datei dazukam und das Log zeigt, dass er seine Datei rechtzeitig las.
- K: Die Anfrage nennt eine andere Datei als kaputt.owm oder etwas vom Inhalt einer Datei, der Hinweis sagt etwas anderes als in K, oder es geht mehr als die eine Anfrage hinaus.
- L: git status zeigt eine Datei außer den beiden aus G, oder eine Zeile sagt "PASST NICHT".

Die PRs davor, soweit dieser Lauf sie prüft:
- [#561 feat(web): Open… says beforehand which models open through Claude and which have no modeler yet](https://github.com/Miragon/design-iq/pull/561) (A2, A3): "No modeler yet" fehlt bei "Kickoff" oder "Order to cash overview", der Satz unter dem Baum lautet anders, oder ein Klick auf eine der beiden Zeilen wechselt das Modell oder schreibt ins Gespräch.
- [#562 feat(local): each open names its modeler, and designIQ keeps on disk what that modeler shows](https://github.com/Miragon/design-iq/pull/562) (A1, C3): Das Ergebnis von open_modeler endet ohne die Zeile "Modeler id: …", oder es liegt keine Datei im Ordner modelers.
- [#563 feat(web): after a chat reload a modeler shows the model it showed last](https://github.com/Miragon/design-iq/pull/563) (A5, C): Die Zeile "Claude opened … here" fehlt nach dem Wechsel in A5 oder steht, während der Modeler order-to-cash zeigt; ein Klick darauf führt nicht zurück (C4); oder der Modeler zeigt nach dem Neuladen einen Fehler oder ein drittes Modell. Die Karten "Could not load order-to-cash" mit dem Grund, der mit "No designIQ content repository found" beginnt, und "No model received" stehen unten unter "Offen zur Entscheidung".
- [#564 feat(local): modeler_state tells Claude which model each modeler shows](https://github.com/Miragon/design-iq/pull/564) (B6, C3): modeler_state nennt ein anderes Modell oder eine andere Notation, als der Modeler zeigt, oder kennt die Kennung aus A1 nicht.
- [#565 feat(web): Back in the modeler's menu returns to the model it showed before](https://github.com/Miragon/design-iq/pull/565) (D3, D4): Back fehlt dort im Menü oder führt woandershin. D5 zählt hier nur, wenn der Modeler nach C3 von selbst wieder tea zeigte.
- [#566 feat(local, web): the models shown recently head Open…](https://github.com/Miragon/design-iq/pull/566) (F): Recent fehlt, nennt das offene Modell, oder Enter öffnet ein anderes Modell als das hervorgehobene.
- [#567 feat(web): the folders of the menu's model path open Open… at that folder](https://github.com/Miragon/design-iq/pull/567) (E2): Der Klick auf teams öffnet die Tafel nicht an diesem Ordner.

Offen zur Entscheidung, je nach deinem Befund:
- Hält etwas [#572 feat(local, web): one modeler widget opens a model of any notation in place](https://github.com/Miragon/design-iq/pull/572) auf, entscheidest du, ob [#546 feat(local): Open… lists the models of every notation as a folder tree](https://github.com/Miragon/design-iq/pull/546) bis [#567 feat(web): the folders of the menu's model path open Open… at that folder](https://github.com/Miragon/design-iq/pull/567) so lange warten: Sie bringen die Übergabe an Claude, die Teil 6 als untauglich gezeigt hat und erst #572 wieder entfernt.
- A1: Zeigt Desktop den Modeler nicht, schlage ich einen Modeler vor, der sich beim Start selbst entpackt (etwa 1,9 statt 3,6 MB), statt zurück zu Nachrichten an Claude. Das entscheidest du.
- I6: Ob das Öffnen im Schnitt mehr als eine halbe Sekunde über V1 bis V3 liegt, lese ich aus den Zeiten im Log, soweit es sie enthält, nicht aus der Stoppuhr. Das Log trennt auch die beiden Ursachen: Bis zum ersten Aufruf des Modelers lädt die Seite, mit der größeren Datei aus [#572 feat(local, web): one modeler widget opens a model of any notation in place](https://github.com/Miragon/design-iq/pull/572); bis get_model_content beginnt, wartet er auf die Antwort von widget_modeler_state, das Wiederherstellen aus [#563 feat(web): after a chat reload a modeler shows the model it showed last](https://github.com/Miragon/design-iq/pull/563); bis widget_modeler_moved (damit meldet er das gelandete Modell) liest und zeichnet er es. Liegt das Öffnen so weit darüber, oder dauert eines mehr als 2 Sekunden, ändere ich in einem eigenen PR den Teil, der die Zeit braucht: Für das Laden kommen die Editoren erst, wenn ein Modell sie braucht; für das Warten fragt der Modeler widget_modeler_state und liest das Modell zugleich statt nacheinander. Wächst der Speicher in I5 deutlich, mehr als um die Größe eines Modelers, kürze ich in einem eigenen PR, was jeder Modeler mitbringt. Beides hält den Merge nicht auf.
- K: Wo die Anfrage landet, entscheidet, ob "Ask the assistant to fix it" in designIQ local bleibt. Landet sie wie in Teil 6 im Eingabefeld unter der roten Warnung, kannst du den Knopf behalten (mein Vorschlag: Er ist deine eigene Bitte an Claude, keine Navigation) oder ihn in designIQ local streichen.
- C1 bis C3: Zeigt der Modeler nach dem Neuladen order-to-cash ohne die Zeile, obwohl in C3 keine Datei dazukam, hat Desktop dem Modeler das Ergebnis ohne die Kennung wiedergegeben (oder gar keins, wenn Claudes Aufruf in A1 einen root mitgab), oder seine Datei kam nicht rechtzeitig. Was davon, zeigt erst das Log. Danach entscheiden wir, ob das Wiederherstellen so kommt.
- C1 bis C3: Zeigt der Modeler die Karte "Could not load order-to-cash" mit dem Grund, der mit "No designIQ content repository found" beginnt, und bleibt sie stehen, hat Desktop ihm kein Ergebnis wiedergegeben oder eines ohne Text, und Claudes Aufruf in A1 gab keinen root mit. Zeigt er "No model received", hat Desktop ihm weder die Eingabe noch ein Ergebnis wiedergegeben; dann weiß kein Modeler, was er öffnen soll. Schick mir in beiden Fällen einen Screenshot der Karte und das Log. Dann entscheiden wir, ob das Wiederherstellen so kommt oder ob ein Modeler seinen Ordner auch ohne Ergebnis finden muss.
- C1 bis C3: Ruft Desktop open_modeler beim Neuladen neu auf (in C3 eine Datei mehr als vor C1, der Modeler zeigt order-to-cash ohne die Zeile, modeler_state nennt den neuen Modeler), merkt sich der Modeler nichts über ein Neuladen hinaus, und Back fängt danach leer an. Das ist der vorgesehene Rückfall und kein Fehler der PRs. Dann entscheidest du, ob modeler_state, Back und Recent trotzdem kommen (sie helfen auch innerhalb eines Modelers), oder ob erst eine Kennung kommt, die ein neuer Aufruf wiederverwendet.
- B6: Ruft Claude modeler_state nicht von selbst auf, sondern erst nach der Nachfrage, ändere ich den Text, der Claude dazu anhält, bevor [#564 feat(local): modeler_state tells Claude which model each modeler shows](https://github.com/Miragon/design-iq/pull/564) kommt.

Kein Grund zum Aufhalten, aber bitte notieren: der Wortlaut des Installationsdialogs; Desktop aktualisiert nicht von selbst; Cmd+R lädt den Chat nicht neu; ein Modeler erscheint nach dem Neuladen an einer anderen Stelle als vorher; ein neuer Modeler stapelt sich, statt den alten im Seitenbereich zu ersetzen; in J3 sehen die beiden Modeler einander oder nicht; Claude sagt in O8, was der Modeler zeigt.
