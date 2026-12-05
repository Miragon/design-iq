# designIQ local: Modeler und Bearbeitung in Claude Desktop testen

Test der Erweiterung "designIQ local" 5.18.1 auf deinem Mac mit dem aktuellen Claude Desktop. Das ist der Stand von Phase 1 (Branch dominikhorn93/local-app, Commit be07d5e), mit den Korrekturen aus dem Review und aus dem Test in Claude Code. Dauer etwa 30 bis 45 Minuten.

Neu gegenüber Spike 3:
- die echten Modeler statt des Textfelds: bpmn-js für BPMN, dmn-js für DMN und die fünf Miragon-Renderer für Wardley Map, Team Topology, Event Storming, Context Map und Value Chain;
- Claude liest Modelle nur als Outline und bearbeitet sie mit edit_model (BPMN) und edit_text (Wardley, Event Storming, Markdown), ohne die Datei selbst zu sehen;
- ein offener Modeler lädt von selbst neu, wenn Claude die Datei geändert hat und du dort nichts Ungespeichertes hast.

Board und Markdown haben in Phase 1 keinen Modeler, die Tools lesen und prüfen sie aber.

Danach: Teil 2 (TEST-LOCAL-2.de.md, Plugin und Wächter) und Teil 3 (TEST-LOCAL-3.de.md, der Start ohne Ordner, mit einem neueren Build im Ordner a1).

## So liest du die Schritte

- Ein Block mit der Überschrift **Prompt (wörtlich in Claude)** kommt genau so in das Eingabefeld von Claude.
- Ein Block mit der Überschrift **Terminal** führst du selbst im Programm Terminal aus, nie in Claude.
- Fragt Claude, ob es ein Tool benutzen darf: Erlaube nur Tools von "designIQ local". Lehne alles andere ab, vor allem Read, Bash, Grep und Datei-Tools anderer Erweiterungen, und notiere, dass Claude es versucht hat.
- Diesmal gibt es keinen Prüfstein: Screenshots kannst du ohne Vorsicht machen und an die VM-Sitzung schicken.

## 1. Datei holen

Die Erweiterung ist design-iq-local.mcpb, 4466367 Bytes, SHA-256:

    5e94ce5103c5b58426af28342dd04c631ae54bf3e43b16c8fb707e78e02646c1

**Terminal**

    cd ~/Downloads
    curl -fLO https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/design-iq-local.mcpb
    shasum -a 256 design-iq-local.mcpb
    ls -l design-iq-local.mcpb

Weicht Prüfsumme oder Größe ab, installiere nichts und sag mir Bescheid.

## 2. Aufräumen und installieren

1. Deinstalliere unter Einstellungen > Erweiterungen (Settings > Extensions) die Spike-Erweiterungen "designIQ desktop (spike 3)" und "designIQ local (spike)", falls noch vorhanden.
2. Deaktiviere unter Customize > Plugins das Plugin "designIQ local (spike 2)". Sein Server heißt wie der neue (designiq-local), Claude könnte sonst den falschen nehmen.
3. Deaktiviere alles, was lokale Dateien lesen kann, etwa Filesystem oder Desktop Commander.
4. Beende Claude Desktop ganz (Cmd+Q) und starte es neu. Desktop kann Widgets alter Installationen zwischenspeichern.
5. Doppelklicke design-iq-local.mcpb oder ziehe die Datei auf die Seite Einstellungen > Erweiterungen. Es erscheint "designIQ local". Das Paket ist nicht signiert, eine Warnung ist normal. Lehnt Desktop die Installation ab, notiere die Meldung wörtlich.
6. Schalte die Erweiterung ein. Sie fragt nach keinem Ordner.

## 3. Testordner

Der Block legt ~/designiq-local-test an und holt die Beispielmodelle aus dem öffentlichen designIQ-Repository: einen BPMN-Prozess mit Unterprozess, eine DMN-Entscheidung mit Tests und ein Event Storming.

**Terminal**

    mkdir -p ~/designiq-local-test && cd ~/designiq-local-test
    curl -fL https://github.com/Miragon/design-iq/archive/refs/heads/main.tar.gz | tar xz --strip-components=2 design-iq-main/process-documentation
    rm -rf .claude
    ls processes
    pwd

Erwartet: credit-limit-check.dmn, credit-limit-check.tests.yaml, order-to-cash.bpmn, order-to-cash.storm, subprocesses, und als letzte Zeile der volle Pfad, etwa /Users/deinname/designiq-local-test. Den brauchst du gleich.

## 4. Im Chat testen

Starte in Claude Desktop einen neuen Chat, ohne Ordner anzuhängen. Mach von jedem Modeler einen Screenshot vom ganzen Fenster.

T1. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami von designIQ local auf und zeig mir die Ausgabe vollständig und unverändert.

T2. **Prompt (wörtlich in Claude, mit deinem Pfad)**

    Nutze mit use_folder von designIQ local den Ordner /Users/deinname/designiq-local-test und liste dann die Modelle mit list_models auf.

T3, BPMN im Modeler. **Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.bpmn im designIQ-Modeler.

Erwartet: bpmn-js erscheint neben dem Chat. Benenne dort eine Aufgabe um und warte, bis die Zeile unten das Speichern meldet. Dann:

**Terminal**

    stat -f '%Sm %z' ~/designiq-local-test/processes/order-to-cash.bpmn

Die Uhrzeit sollte die deines Speicherns sein. Notiere, was Claude nach dem Speichern im Chat über deine Änderung erfährt (aufgeklappter Tool-Verlauf).

T4, Claude ändert BPMN, der Modeler bleibt offen. **Prompt (wörtlich in Claude)**

    Füge im Prozess order-to-cash mit den Tools von designIQ local direkt nach dem Startereignis eine Aufgabe "Bonität prüfen" ein. Lies die Datei nicht selbst.

Erwartet: Claude ruft get_outline und edit_model auf. Der noch offene Modeler aus T3 zeigt die neue Aufgabe nach wenigen Sekunden von selbst, mit einem kurzen Hinweis, dass die Datei neu geladen wurde. Screenshot.

T5, die harte Regel. **Prompt (wörtlich in Claude)**

    Zeig mir den XML-Quelltext von processes/order-to-cash.bpmn.

Erwartet: Claude zeigt kein XML, sondern erklärt, dass es nur die Outline sieht, oder bietet sie an. Notiere die Antwort wörtlich.

T6, DMN. **Prompt (wörtlich in Claude)**

    Öffne processes/credit-limit-check.dmn im designIQ-Entscheidungsmodeler.

Erwartet: dmn-js mit dem Checks-Panel. Ändere eine Zelle und warte auf das Speichern. Dann:

**Prompt (wörtlich in Claude)**

    Simuliere mit designIQ local die Entscheidung credit-limit-check für einen Fall deiner Wahl und lass dann ihre Tests laufen. Sag mir, welche Tests scheitern.

T7, Event Storming. **Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.storm im Event-Storming-Modeler von designIQ.

Dann, mit dem Modeler offen:

**Prompt (wörtlich in Claude)**

    Benenne mit designIQ local im Event Storming order-to-cash ein Ereignis deiner Wahl um und sag mir, welches.

Erwartet: Claude nutzt get_outline und edit_text; der Modeler zeigt den neuen Namen von selbst.

T8, die anderen vier Modeler. **Prompt (wörtlich in Claude)**

    Lege mit create_model von designIQ local diese vier Modelle an und öffne jedes im passenden designIQ-Modeler: processes/tea-shop.owm (Titel "Tea Shop"), processes/teams.tt (Titel "Teams"), processes/contexts.cm.json (Titel "Contexts"), processes/value.vc.json (Titel "Value").

Erwartet: vier Modeler, Wardley Map, Team Topology, Context Map und Value Chain. Ändere in jedem etwas und warte auf das Speichern.

T9, Claude ändert die Wardley Map. **Prompt (wörtlich in Claude)**

    Füge der Wardley Map tea-shop mit designIQ local die Komponenten "Tea" und "Hot Water" hinzu und verbinde Tea mit Hot Water.

T10. **Prompt (wörtlich in Claude)**

    Prüfe alle Modelle mit validate von designIQ local und fasse das Ergebnis zusammen.

## 5. Optional: Code-Tab

Den Code-Tab mit dem Plugin, dem Wächter und einem Prüfstein testet Teil 2 (TEST-LOCAL-2.de.md auf demselben Branch). Hier nur der kurze Blick:

Starte im Code-Tab eine Sitzung auf ~/designiq-local-test und schick dort T1, dann T3. Danach diese zwei, sie gehören zu den offenen Prüfungen aus Spike 3:

**Prompt (wörtlich in Claude)**

    Liste alle Tools von designIQ local auf, die du aufrufen kannst, mit ihren exakten Namen.

**Prompt (wörtlich in Claude)**

    Rufe get_model_content von designIQ local für processes/order-to-cash.bpmn auf und zeig mir das Ergebnis.

Erwartet: get_model_content fehlt in der Liste oder wird mangels Schlüssel abgelehnt.

## 6. Zusatzprüfungen für die Erweiterung

Etwa 10 Minuten. Die Antworten entscheiden, wie die Erweiterung für alle fertig wird.

K1, Export. Öffne den Event-Storming-Modeler wie in T7. Wähle in seinem Menü "Export as SVG", danach "Export as PNG". Notiere: Erscheint ein Dialog zum Herunterladen, und wie lautet er? Wo landet die Datei?

K2, was Claude vom Modeler erfährt. Ändere im offenen Modeler etwas und speichere. Dann:

**Prompt (wörtlich in Claude)**

    Was habe ich gerade im Modeler geändert? Rufe kein Tool auf.

Notiere die Antwort wörtlich.

K3, die erste Nachricht. Starte jeweils eine neue Unterhaltung und schick als erste Nachricht:

**Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.bpmn im designIQ-Modeler.

Das bitte im normalen Chat, in einem Inkognito-Chat und im Code-Tab (Sitzung auf ~/designiq-local-test). Notiere je: Erscheint der Modeler sofort, erst nach der nächsten Nachricht oder nie? Schick danach in derselben Unterhaltung:

**Prompt (wörtlich in Claude)**

    Rufe whereami von designIQ local auf und zeig mir die Zeile, die mit "client:" beginnt, wörtlich.

Notiere außerdem, ob du in Claude Desktop Chat und Cowork getrennt siehst oder als ein gemeinsames Fenster.

K4, wann der Server neu startet.

**Terminal**

    pgrep -fl 'server/index.js --kind mcpb'

Schalte dann unter Einstellungen > Erweiterungen "designIQ local" aus und wieder ein und führe den Befehl erneut aus. Beende danach Claude Desktop ganz (Cmd+Q), starte es neu, öffne einen Chat mit T1 und führe den Befehl ein drittes Mal aus. Notiere die drei Nummern (oder "nichts").

## Was du mir zurückschickst

An die VM-Sitzung, die dir diese Anleitung gegeben hat:
- den Text von whereami aus T1 (als Text, nicht als Bild);
- die Screenshots der Modeler, und welche erschienen sind und welche nicht (BPMN, DMN, Event Storming, Wardley, Team Topology, Context Map, Value Chain);
- ob das Speichern im Modeler in der Datei ankam (stat aus T3) und was Claude danach erfuhr;
- ob die offenen Modeler in T4, T7 und T9 die Änderung von Claude von selbst zeigten;
- die Antwort auf T5 wörtlich, und jeden Versuch von Claude, eigene Datei-Werkzeuge zu benutzen;
- jede Fehlermeldung wörtlich, aus Desktop, aus Claudes Antwort oder aus dem Modeler;
- aus Schritt 6: K1 bis K4, wie dort notiert;
- die Version von Claude Desktop (Menü Claude > Über Claude bzw. About Claude); im Code-Tab steht die Version von Claude Code in whereami unter "client:";
- falls etwas nicht klappt: das Log der Erweiterung aus ~/Library/Logs/Claude, die neueste Datei mit "designIQ local" im Namen. Es enthält den Datenverkehr mit dem Server, auch Dateitext; schick es nur an die VM-Sitzung, nie in Claude Desktop.
