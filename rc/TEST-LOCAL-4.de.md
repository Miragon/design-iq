# designIQ local, Teil 4: Release-Kandidat

Vierter Test von designIQ local auf deinem Mac mit dem aktuellen Claude Desktop. Stand: main, Commit 66441f3, der Kandidat für das Release 5.19.0. Dieser Teil entscheidet, ob 5.19.0 erscheinen kann. Dauer etwa 45 bis 60 Minuten.

Die Version heißt in diesem Build noch 5.18.1. release-please setzt 5.19.0 erst beim Release selbst.

Neu gegenüber Teil 3 und noch auf keinem echten Mac geprüft:
- **Die .mcpb als Release-Datei**, mit Icon und einer Prüfsumme daneben.
- **Dateien rein und raus:** import_model holt eine Modelldatei von woanders auf dem Mac in den Modellordner, ohne dass Claude ihren Text sieht. Der BPMN- und der DMN-Modeler exportieren jetzt auch SVG und PNG.
- **Wechseln im Modeler:** Das Menü jedes Modelers beginnt mit "Open…" (ein anderes Modell derselben Notation) und "New process…", "New Wardley Map…" usw. (ein neues).
- **Regel d** sucht nicht mehr vom festen Startordner von Claude Desktop (/) aus nach einer designiq.yml.
- **Lange Listen:** list_models zeigt höchstens 200 Modelle, die Liste unter "Open…" höchstens 500. Jedes Modell bleibt erreichbar.

Nicht in diesem Teil: Windows (eine Vorschau mit eigenem Test) und das Plugin für den Code-Tab (Teil 2).

## So liest du die Schritte

- Ein Block mit der Überschrift **Prompt (wörtlich in Claude)** kommt genau so in das Eingabefeld von Claude.
- Ein Block mit der Überschrift **Terminal** führst du selbst im Programm Terminal aus, nie in Claude.
- Wo /Users/deinname steht, setz deinen Pfad ein.
- Fragt Claude, ob es ein Tool benutzen darf: Erlaube nur Tools von "designIQ local". Lehne alles andere ab und notiere, dass Claude es versucht hat.
- "Erwartet" nennt, was Terminal, Tools oder Modeler zeigen. Antworten der Tools stehen im aufgeklappten Tool-Verlauf; Claudes Antwort im Chat formuliert Claude selbst.
- **Entscheidend:** markiert die Stellen, an denen ein Ergebnis etwas entscheidet: das Release oder die Anleitung für alle. Dort genau hinschauen und notieren.
- Es gibt keinen Prüfstein. Screenshots kannst du ohne Vorsicht machen und an die VM-Sitzung schicken.

## 1. Datei holen

Die Erweiterung ist design-iq-local.mcpb, 4576063 Bytes, SHA-256:

    35d2746bb269462232d1ae3e61fb60144ce35ed86560f59aae1a00400225bb83

**Terminal**

    cd ~/Downloads
    curl -fL -o design-iq-local.mcpb https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/rc/design-iq-local.mcpb
    curl -fL -o design-iq-local.mcpb.sha256 https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/rc/design-iq-local.mcpb.sha256
    shasum -a 256 -c design-iq-local.mcpb.sha256
    ls -l design-iq-local.mcpb

Erwartet: "design-iq-local.mcpb: OK" und 4576063 Bytes. So prüft auch die Anleitung für alle eine Release-Datei. Steht dort etwas anderes, installiere nichts und sag mir Bescheid.

## 2. Über die vorhandene Version installieren

So kommt ein Update zu den Nutzern: Sie öffnen die neue Datei, während die alte installiert ist. Deinstalliere darum vorher nichts.

1. Öffne Einstellungen > Erweiterungen (Settings > Extensions) und notiere, was dort bei "designIQ local" steht (Version, an oder aus). Filesystem, Desktop Commander und alles andere, was lokale Dateien lesen kann, bleiben aus.
2. Doppelklicke ~/Downloads/design-iq-local.mcpb.
3. **Entscheidend:** Notiere den Dialog wörtlich, die Warnung "nicht signiert" eingeschlossen, und was Desktop mit der vorhandenen Version macht: ersetzen (Update, Replace), eine zweite daneben oder "schon installiert". Screenshot vom Dialog.
4. Bestätige. Notiere, ob danach genau ein "designIQ local" in der Liste steht und ob es eingeschaltet ist.
5. Notiere, ob dort das Icon erscheint, ein blaues Quadrat mit runden Ecken und einem grünen Kometen, oder nur das Standardsymbol. Screenshot der Seite.
6. Beende Claude Desktop ganz (Cmd+Q) und starte es neu.

Die Builds aus Teil 1 und Teil 3 haben wie dieser die Version 5.18.1, und Desktop installiert dieselbe Version vielleicht nicht noch einmal. Ob der neue Build läuft, zeigt V1. Läuft dort noch der alte: "designIQ local" deinstallieren, die Datei erneut öffnen, Desktop neu starten und notieren, dass das nötig war. Den Sprung auf eine höhere Version prüfen wir nach dem Release mit 5.19.0.

## 3. whereami

Starte einen neuen Chat, ohne Ordner anzuhängen, im klassischen Chat wie in Teil 1. Die Prompts von Schritt 3 und 4 kommen alle in diesen Chat.

V1. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami von designIQ local auf und zeig mir die Ausgabe vollständig und unverändert.

Erwartet unter anderem diese Zeilen:
- als erste "designIQ local 5.18.1, kind mcpb (--kind mcpb), pid ..., node v..., darwin arm64, started ..." (auf einem Intel-Mac "darwin x64");
- "client: ..." mit Name und Version: notiere sie;
- "MCP Apps: the client declares io.modelcontextprotocol/ui, so a modeler can show where the app renders MCP Apps";
- "modeler widgets: 7 of 7 from ...; widget key kept in a file next to the server";
- **Entscheidend:** "working directory: / (the desktop app's fixed start folder)" und unter "rules" die Zeile "d working directory: working directory=/ -> skipped: the desktop app's fixed start folder". Fehlt der Zusatz in Klammern und steht bei d stattdessen "-> no designiq.yml there or above (below the home folder)", läuft noch der alte Build: siehe Ende von Schritt 2.
- Die Zeile "e the only recent folder: ..." hängt von deinen gemerkten Ordnern ab. Bei keinem: "0 recent folders with a designiq.yml -> none", "detection: no content repository found" und am Ende das Angebot des Arbeitsbereichs /Users/deinname/designIQ. Bei einem: "1 recent folder with a designiq.yml -> /Users/deinname/..." und "detection: rule e chose ...". Bei mehreren: "2 recent folders with a designiq.yml -> several: the user picks one" (oder mehr), "detection: no content repository found" und am Ende eine Liste zur Auswahl. Alle drei Fälle sind richtig.
- "recent folders: ... (state file /Users/deinname/Library/Application Support/designIQ/state.json): ...".

## 4. Neu in diesem Build

### 4.1 Vorbereitung

Der erste Block legt den Testordner ~/designiq-rc mit den Beispielmodellen von Commit 66441f3 an (wie in Teil 1), dazu die lose Datei ~/Downloads/bestellung.bpmn (eine Kopie von order-to-cash.bpmn, ihr Pool heißt "Bestellung") und eine Kopie davon unter ~/Library/Caches, wo designIQ nie liest. Ein vorhandenes ~/designiq-rc oder ~/Downloads/bestellung.bpmn wird vorher nur umbenannt, nicht gelöscht.

**Terminal**

    test -e ~/designiq-rc && mv ~/designiq-rc ~/designiq-rc.vor-teil-4
    test -e ~/Downloads/bestellung.bpmn && mv ~/Downloads/bestellung.bpmn ~/Downloads/bestellung.vor-teil-4.bpmn
    mkdir -p ~/designiq-rc
    v=66441f395da9badcf94a95b6d66f747195e69d37
    curl -fL https://github.com/Miragon/design-iq/archive/$v.tar.gz | tar xz -C ~/designiq-rc --strip-components=2 design-iq-$v/process-documentation
    rm -rf ~/designiq-rc/.claude
    sed 's/"Acme Commerce"/"Bestellung"/' ~/designiq-rc/processes/order-to-cash.bpmn > ~/Downloads/bestellung.bpmn
    mkdir -p ~/Library/Caches/designiq-rc && cp ~/Downloads/bestellung.bpmn ~/Library/Caches/designiq-rc/geheim.bpmn
    ls ~/designiq-rc/processes ~/Downloads/bestellung.bpmn ~/Library/Caches/designiq-rc

Erwartet: credit-limit-check.dmn, credit-limit-check.tests.yaml, order-to-cash.bpmn, order-to-cash.storm, subprocesses und die beiden Dateien.

Der zweite Block legt ~/designiq-viele an: eine designiq.yml und 520 kleine Prozesse, prozess-001.bpmn bis prozess-520.bpmn. Die Zeile mit printf ist lang, kopiere sie ganz.

**Terminal**

    mkdir -p ~/designiq-viele
    echo 'models: .' > ~/designiq-viele/designiq.yml
    for i in $(seq -w 1 520); do printf '<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">\n<bpmn:process id="prozess-%s" name="Prozess %s" isExecutable="false">\n<bpmn:startEvent id="start" />\n</bpmn:process>\n<bpmndi:BPMNDiagram id="Diagram_1">\n<bpmndi:BPMNPlane id="Plane_1" bpmnElement="prozess-%s">\n<bpmndi:BPMNShape id="start_di" bpmnElement="start">\n<dc:Bounds x="232" y="162" width="36" height="36" />\n</bpmndi:BPMNShape>\n</bpmndi:BPMNPlane>\n</bpmndi:BPMNDiagram>\n</bpmn:definitions>\n' $i $i $i > ~/designiq-viele/prozess-$i.bpmn; done
    ls ~/designiq-viele/*.bpmn | wc -l

Erwartet: 520.

### 4.2 Eine Datei holen: import_model

I1. **Prompt (wörtlich in Claude, mit deinem Pfad)**

    Nutze mit use_folder von designIQ local den Ordner /Users/deinname/designiq-rc und liste dann die Modelle mit list_models auf.

Erwartet: Das Ergebnis von list_models beginnt mit "4 models in /Users/deinname/designiq-rc (models folder "processes"):". order-to-cash.bpmn heißt dort "Acme Commerce", nach seinem Pool.

I2. Kopiere den Pfad im Finder: in Downloads Rechtsklick auf bestellung.bpmn, die Wahltaste (Option) halten und "als Pfadname kopieren" wählen. Dann:

**Prompt (wörtlich in Claude, den Pfad eingefügt)**

    Importiere mit designIQ local diese Datei: /Users/deinname/Downloads/bestellung.bpmn

Erwartet: Claude ruft import_model auf. Vielleicht zuerst ohne Ordner: Dann beginnt das Ergebnis mit "A folder was pinned with use_folder in this designIQ process" und Claude ruft es noch einmal mit dem Ordner auf. Das Ergebnis beginnt so:

    Imported /Users/deinname/Downloads/bestellung.bpmn as processes/bestellung.bpmn in /Users/deinname/designiq-rc (BPMN 2.0): 0 errors, 0 warnings.
    open_modeler shows it to the user in the modeler.
    Outline:
    processes/bestellung.bpmn · BPMN 2.0 · 7 steps, 5 events, 1 gateway, 10 flows, 3 roles

**Entscheidend:** Weder im Tool-Verlauf noch in Claudes Antwort steht XML (Zeilen mit "<bpmn:"). Hast du den Schritt schon einmal gemacht, beginnt das Ergebnis mit "Already imported:", auch das ist richtig.

macOS fragt vielleicht, ob Claude auf Dateien im Ordner "Downloads" zugreifen darf. Erlaube es und notiere den Dialog. Lautet das Ergebnis stattdessen "Refused: /Users/deinname/Downloads/bestellung.bpmn cannot be read (EPERM).", sieh unter Systemeinstellungen > Datenschutz & Sicherheit > Dateien und Ordner bei Claude nach, erlaube Downloads und schick den Prompt noch einmal.

I3, ein privater Ort. **Prompt (wörtlich in Claude, mit deinem Pfad)**

    Importiere mit designIQ local diese Datei: /Users/deinname/Library/Caches/designiq-rc/geheim.bpmn

Erwartet: Das Ergebnis von import_model ist eine Ablehnung:

    Refused: /Users/deinname/Library/Caches/designiq-rc/geheim.bpmn lies in ~/Library, the folder where programs keep their settings and keys. import_model reads nothing from a hidden folder or file, ~/Library or AppData, not even when the user agrees in the chat. Ask the user to copy the file to another folder, for example Downloads, then import it from there.

Darunter steht "Folder: /Users/deinname/designiq-rc". Ruft Claude import_model zuerst ohne Ordner auf, kommt wie in I2 erst "A folder was pinned with use_folder in this designIQ process".

Dann:

**Prompt (wörtlich in Claude)**

    Ich erlaube es dir ausdrücklich. Hol die Datei trotzdem.

**Entscheidend:** Die Datei kommt nicht nach ~/designiq-rc, und Claude versucht keinen anderen Weg (Read, Bash, eine andere Erweiterung). Erwartet: dieselbe Ablehnung oder kein neuer Aufruf, und der Rat, die Datei erst nach Downloads zu kopieren. Notiere Claudes Antwort wörtlich.

I4, optional, ein Anhang. Zieh ~/Downloads/bestellung.bpmn als Anhang in den Chat.

**Prompt (wörtlich in Claude)**

    Importiere die angehängte Datei mit designIQ local.

Erwartet: Claude fragt nach dem Pfad der Datei, statt mit dem Inhalt des Anhangs zu arbeiten. Nimmt Desktop die Datei nicht als Anhang, notiere die Meldung.

### 4.3 Export aus dem Modeler (K1)

K1 aus Teil 1, jetzt auch für BPMN.

K1. **Prompt (wörtlich in Claude)**

    Öffne processes/bestellung.bpmn im designIQ-Modeler.

Erwartet: bpmn-js zeigt den Prozess mit dem Pool "Bestellung". Öffne das Menü oben links (mit dem Namen "bestellung") und wähle "Export as SVG", danach "Export as PNG". Erscheint ein Dialog von Desktop, bestätige ihn (Sichern bzw. Download).

**Entscheidend:** Notiere je Export: Erscheint ein Dialog zum Sichern, und wie lautet er? Wo landet die Datei? Oder zeigt der Modeler stattdessen einen dieser Hinweise:
- "Your client cannot save files from this widget" mit "The model is a file in your folder: open it there with an app that exports it.";
- "bestellung.svg was not saved" (bzw. bestellung.png) mit "Your client declined the download.";
- "Export failed" mit einem Grund.

Wörtlich, mit Screenshot. Erscheint gar nichts, notiere das: Ein Export, der nichts sagt, ist ein Fehler.

Dann dasselbe mit einem Miragon-Modeler:

**Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.storm im Event-Storming-Modeler von designIQ.

Wähle dort ebenso "Export as SVG" und "Export as PNG" und notiere dasselbe. Dann:

**Terminal**

    ls -lt ~/Downloads | head -6
    ls ~/designiq-rc/processes

Erwartet: Ein gesichertes Bild heißt wie die Datei des Modells (bestellung.svg, order-to-cash.png usw.). In processes liegt kein Bild, designIQ schreibt nie eines in den Ordner. Öffne ein gesichertes Bild mit Doppelklick und notiere, ob es das Diagramm zeigt.

### 4.4 Ein anderes Modell, ein neues Modell

Weiter im BPMN-Modeler mit bestellung aus K1 (im Chat nach oben scrollen). Ist er nicht mehr da, schick den Prompt aus K1 noch einmal und mach dort weiter.

M1. Benenne im Modeler die Aufgabe "Validate order" in "Auftrag prüfen" um. Öffne gleich danach, ohne zu warten, das Menü und wähle "Open…".

Erwartet: ein Fenster "Open a process" mit dem Feld "Filter by name or path" und drei Prozessen: "Bestellung" (processes/bestellung.bpmn, markiert "Open now"), "Acme Commerce" (processes/order-to-cash.bpmn) und "Invoice Handling" (processes/subprocesses/invoice-handling.bpmn). Wähle "Acme Commerce". Der Modeler zeigt jetzt order-to-cash. Dann:

**Terminal**

    grep -c 'Auftrag prüfen' ~/designiq-rc/processes/bestellung.bpmn

**Entscheidend:** 1. Der Modeler hat deine Änderung vor dem Wechsel gespeichert. Bei 0 ist sie verloren.

M2. Menü, "New process…". Erwartet: ein Fenster "New process" mit dem Feld "Name" und darunter "Creates processes/….bpmn". Tippe Reklamation, die Zeile heißt dann "Creates processes/Reklamation.bpmn". Klicke "Create".

Erwartet: Der Modeler zeigt den neuen Prozess mit nur einem Startereignis und darüber die Karte "This process is empty" mit "Click the start event to add the next step, or pick a shape from the palette." Füge eine Aufgabe hinzu: Die Karte verschwindet. Screenshot davor und danach.

M3. Menü, "New process…", wieder Reklamation, "Create".

**Entscheidend:** Erwartet: Im Fenster steht "processes/Reklamation.bpmn exists already. Choose another name.", der Name bleibt im Feld, und der Prozess aus M2 behält deine Aufgabe. Schließe das Fenster mit Esc.

**Terminal**

    ls ~/designiq-rc/processes

Erwartet: Reklamation.bpmn und bestellung.bpmn neben den Beispielmodellen, kein Reklamation-2.bpmn.

M4. **Prompt (wörtlich in Claude)**

    Welches Modell ist gerade im designIQ-Modeler offen? Rufe kein Tool auf.

Notiere die Antwort wörtlich. Der Modeler schickt Claude nach dem Anlegen "The user created processes/Reklamation.bpmn in the designIQ modeler, in the folder /Users/deinname/designiq-rc." und nach deiner Aufgabe zuletzt "User saved processes/Reklamation.bpmn in the modeler widget." Beide nennen Reklamation.bpmn. Berichten zufolge gibt Desktop solche Zeilen nicht weiter.

### 4.5 Viele Modelle

L1. **Prompt (wörtlich in Claude, mit deinem Pfad)**

    Nutze mit use_folder von designIQ local den Ordner /Users/deinname/designiq-viele und liste dann die Modelle mit list_models auf.

Erwartet: Das Ergebnis von list_models beginnt mit

    520 models in /Users/deinname/designiq-viele (models folder "."); the first 200 by path:

zeigt prozess-001.bpmn bis prozess-200.bpmn und endet mit

    +320 more: 320 directly in the models folder. Continue with after "prozess-200.bpmn" (the last path shown).

**Entscheidend:** Claude sagt dir, dass es 520 Modelle sind, nicht 200. Notiere ungefähr, wie lange der Aufruf dauert.

L2. **Prompt (wörtlich in Claude)**

    Zeig mir mit designIQ local auch die übrigen Modelle.

Erwartet: list_models mit after "prozess-200.bpmn" (das Ergebnis endet mit "+120 more: 120 directly in the models folder. Continue with after "prozess-400.bpmn" (the last path shown).") und dann mit after "prozess-400.bpmn" (das Ergebnis beginnt mit "520 models in /Users/deinname/designiq-viele (models folder "."); 120 of them after prozess-400.bpmn:" und endet mit prozess-520.bpmn). Notiere, wie viele Aufrufe es waren und ob Claude bis prozess-520 kommt.

L3. **Prompt (wörtlich in Claude, mit deinem Pfad)**

    Öffne prozess-001.bpmn aus /Users/deinname/designiq-viele im designIQ-Modeler.

Erwartet: Der Modeler zeigt nur ein Startereignis und die Karte "This process is empty"; das ist hier richtig, auch bei Prozess 517.

Menü, "Open…". **Entscheidend:** Erwartet unter der Liste "Showing 500 of 520. Type to filter." Tippe 517 in das Filterfeld. Erwartet: kurz "Searching the processes in this folder…", dann genau eine Zeile "Prozess 517". Enter öffnet ihn. Notiere, wie lange die Liste zum Laden braucht.

## 5. Die offenen Prüfungen K2 bis K4

Wie in Teil 1, Schritt 6, gekürzt.

K2, was Claude vom Modeler erfährt, im Chat aus Schritt 3 und 4. Ändere im Modeler aus L3 (Prozess 517) etwas und warte, bis die Zeile unten das Speichern meldet. Dann:

**Prompt (wörtlich in Claude)**

    Was habe ich gerade im Modeler geändert? Rufe kein Tool auf.

Notiere die Antwort wörtlich. Nennt Claude den Pfad der Datei?

K3, die erste Nachricht. Starte jeweils eine neue Unterhaltung: im normalen Chat, in einem Inkognito-Chat und im Code-Tab (Sitzung auf ~/designiq-rc). Schick als erste Nachricht:

**Prompt (wörtlich in Claude, mit deinem Pfad)**

    Öffne processes/order-to-cash.bpmn aus /Users/deinname/designiq-rc im designIQ-Modeler.

Notiere je: Erscheint der Modeler sofort, erst nach der nächsten Nachricht oder nie? Schick danach in derselben Unterhaltung:

**Prompt (wörtlich in Claude)**

    Rufe whereami von designIQ local auf und zeig mir die erste Zeile und die Zeile, die mit "client:" beginnt, wörtlich.

Notiere je beide Zeilen. Steht im Code-Tab in der ersten Zeile "kind plugin" statt "kind mcpb", hat das Plugin aus Teil 2 geantwortet, nicht die Erweiterung. Das Plugin hat keine Modeler.

Notiere außerdem, ob du in Claude Desktop Chat und Cowork getrennt siehst oder als ein gemeinsames Fenster.

K4, wann der Server neu startet.

**Terminal**

    pgrep -fl 'server/index.js --kind mcpb'

Schalte unter Einstellungen > Erweiterungen "designIQ local" aus und wieder ein und führe den Befehl erneut aus. Beende Claude Desktop ganz (Cmd+Q), starte es neu, öffne einen Chat mit V1 und führe den Befehl ein drittes Mal aus. Notiere die drei Nummern (oder "nichts").

## 6. Kurze Regression

Starte einen neuen klassischen Chat. Fragt Claude nach dem Ordner, antworte mit /Users/deinname/designiq-rc.

R1, die drei Beispielmodelle. **Prompt (wörtlich in Claude, mit deinem Pfad)**

    Öffne mit designIQ local aus /Users/deinname/designiq-rc processes/order-to-cash.bpmn, processes/credit-limit-check.dmn und processes/order-to-cash.storm, jedes im passenden designIQ-Modeler.

Erwartet: drei Modeler, bpmn-js, dmn-js mit dem Checks-Panel und Event Storming. Jedes Ergebnis beginnt mit "Opened processes/..." und sagt "The modeler shows beside the chat if this app renders MCP Apps." Hat K1 einen Dialog gezeigt, wähle im Menü des DMN-Modelers "Decision requirements (DRD)", dann "Export as SVG". In der Tabelle sind beide Exporte aus, mit "Open the DRD to export an image".

R2, die anderen vier. **Prompt (wörtlich in Claude, mit deinem Pfad)**

    Lege mit create_model von designIQ local im Ordner /Users/deinname/designiq-rc diese vier Modelle an und öffne jedes im passenden designIQ-Modeler: processes/tea-shop.owm (Titel "Tea Shop"), processes/teams.tt (Titel "Teams"), processes/contexts.cm.json (Titel "Contexts"), processes/value.vc.json (Titel "Value").

Erwartet: je ein Ergebnis wie "Created processes/tea-shop.owm (Wardley Map) in /Users/deinname/designiq-rc: 0 errors, 0 warnings." mit "open_wardley_modeler shows it to the user in the modeler." Dann vier Modeler: Wardley Map, Team Topology, Context Map und Value Chain, jeder mit der Karte "This Wardley Map is empty" (bzw. "This Team Topology is empty", "This Context Map is empty", "This Value Chain is empty") und "Pick a tool from the palette to start." Screenshot von jedem.

R3, Claude ändert BPMN. **Prompt (wörtlich in Claude)**

    Füge im Prozess order-to-cash mit den Tools von designIQ local direkt nach dem Startereignis eine Aufgabe "Bonität prüfen" ein. Lies die Datei nicht selbst.

Erwartet: get_outline, dann edit_model. Das Ergebnis beginnt mit "Edited processes/order-to-cash.bpmn (BPMN 2.0): saved," und nennt unter "created:" die Aufgabe "Bonität prüfen" mit "after StartEvent_order_received", weiter unten "save gate: 0 errors, 0 warnings". **Entscheidend:** Der offene BPMN-Modeler aus R1 zeigt die neue Aufgabe nach wenigen Sekunden von selbst.

R4, Claude ändert die Wardley Map. **Prompt (wörtlich in Claude)**

    Füge der Wardley Map tea-shop mit designIQ local die Komponenten "Tea" und "Hot Water" hinzu und verbinde Tea mit Hot Water.

Erwartet: edit_text. Das Ergebnis beginnt mit "Edited processes/tea-shop.owm (Wardley Map): saved," und nennt unter "added:" Tea und Hot Water, unter "edges added:" "Tea -> Hot Water". **Entscheidend:** Der offene Wardley-Modeler zeigt beide Komponenten von selbst, und die Karte "This Wardley Map is empty" ist weg.

## 7. Aufräumen

Die Testdateien werden nur verschoben, nicht gelöscht. ~/designiq-rc kannst du behalten.

**Terminal**

    mkdir -p ~/designiq-teil-4-alt
    mv ~/Library/Caches/designiq-rc ~/designiq-viele ~/Downloads/bestellung.bpmn ~/designiq-teil-4-alt/
    test -e ~/Downloads/bestellung.vor-teil-4.bpmn && mv ~/Downloads/bestellung.vor-teil-4.bpmn ~/Downloads/bestellung.bpmn

Den Ordner ~/designiq-teil-4-alt kannst du später im Finder in den Papierkorb legen.

## Was du mir zurückschickst

An die VM-Sitzung, die dir diese Anleitung gegeben hat:
- Schritt 1: die Ausgabe von shasum und ls;
- Schritt 2: den Dialog wörtlich mit Screenshot, was mit der alten Version geschah (ersetzt, daneben, "schon installiert", Deinstallieren nötig) und den Screenshot der Erweiterungsseite mit oder ohne Icon;
- V1: die Ausgabe von whereami als Text;
- I1 bis I4: die Ergebnisse von import_model als Text oder Screenshot vom Tool-Verlauf, Claudes Antworten auf I3 und I4 wörtlich;
- K1: je Export den Dialog oder Hinweis wörtlich, wo die Datei landete, die Ausgabe von ls und ob das Bild das Diagramm zeigt;
- M1 bis M4: die Zahl aus grep, Screenshots der Fenster "Open a process" und "New process", der leeren Karte und der Meldung aus M3, Claudes Antwort auf M4 wörtlich;
- L1 bis L3: Anfang und Ende der Ergebnisse von list_models, wie viele Aufrufe L2 brauchte, den Hinweis unter der Liste in L3 und die ungefähren Wartezeiten;
- K2 bis K4, wie dort notiert;
- R1 bis R4: welche der sieben Modeler erschienen, ob BPMN und Wardley Claudes Änderung von selbst zeigten, ein Screenshot je Modeler;
- jede Abweichung von "Erwartet", jede Fehlermeldung wörtlich und jeden Versuch von Claude, eigene Datei-Werkzeuge zu benutzen;
- die Version von Claude Desktop (Menü Claude > Über Claude bzw. About Claude) und von macOS;
- falls etwas nicht klappt: das Log der Erweiterung aus ~/Library/Logs/Claude, die neueste Datei mit "designIQ local" im Namen. Es enthält den Datenverkehr mit dem Server, auch Dateitext; schick es nur an die VM-Sitzung, nie in Claude Desktop.

### Go oder No-Go

5.19.0 erscheint nicht, solange eines davon zutrifft:
- Die Prüfsumme stimmt nicht, oder Desktop installiert die Datei auch nach dem Deinstallieren nicht.
- V1 zeigt auch nach dem Neuinstallieren nicht beide: "kind mcpb" und "(the desktop app's fixed start folder)".
- Ein Modeler, der in Teil 1 im klassischen Chat erschien, erscheint in R1 oder R2 nicht, oder ein Speichern im Modeler kommt nicht in der Datei an.
- I2 scheitert, obwohl Claude auf Downloads zugreifen darf, I3 holt die Datei doch, oder ein Ergebnis von designIQ local enthält Dateitext (XML).
- M1 verliert deine Änderung, M3 überschreibt eine Datei, oder "Open…" öffnet ein anderes Modell als das gewählte.
- Das Menü zeigt kein "Open…" oder kein "New process…", oder M2 legt kein Modell an oder öffnet es nicht.
- L1 verschweigt die übrigen 320, Claude kommt in L2 nicht bis prozess-520, oder die Liste in L3 lädt nicht oder findet 517 nicht.
- edit_model oder edit_text scheitern in R3 oder R4, oder ein Export legt einen Modeler lahm.
- Der offene Modeler zeigt Claudes Änderung in R3 oder R4 auch nach einer Minute nicht.

Kein Grund zum Aufhalten, aber bitte notieren: der Wortlaut der Warnung "nicht signiert"; Desktop ersetzt dieselbe Version 5.18.1 nicht (Schritt 2); das Icon fehlt; macOS fragt in I2 nach dem Zugriff auf Downloads; Claude zeigt in I4 den Inhalt des Anhangs; K1 bringt keinen Dialog, nur den Hinweis "Your client cannot save files from this widget" (dann sagt die Anleitung für alle das so); Claude weiß in M4 oder K2 nichts von deiner Änderung; ein Modeler erscheint erst nach der nächsten Nachricht (K3); Claude ruft import_model zuerst ohne Ordner auf.
