# designIQ spike 3: Test in Claude Desktop (Code-Tab, Chat, Cowork)

Test der Desktop-Erweiterung "designIQ desktop (spike 3)", Version 0.0.5, auf deinem Mac mit dem aktuellen Claude Desktop. Dauer etwa 30 Minuten.

Der Test klärt vier Fragen:
1. Zeigt der Code-Tab von Claude Desktop den Modeler der Erweiterung, und klappen dort Laden und Speichern?
2. Erfährt die Erweiterung den Ordner von selbst, über MCP-Roots (im Code-Tab, im Chat, in Cowork)?
3. Zeigt Cowork den Modeler der Erweiterung?
4. Meldet das Claude Code im Code-Tab dem Plugin aus Spike 2, dass es MCP Apps darstellen kann (io.modelcontextprotocol/ui)?

Zwei Server mit fast gleichen Tools laufen dabei nebeneinander: die neue Erweiterung "designIQ desktop (spike 3)" (ihr Server heißt designiq-desktop) und das Plugin "designIQ local (spike 2)" (sein Server heißt designiq-local). Jeder Prompt nennt deshalb ausdrücklich, welcher gemeint ist.

## So liest du die Schritte

- Ein Block mit der Überschrift **Prompt (wörtlich in Claude)** kommt genau so in das Eingabefeld von Claude, ohne den Text drumherum.
- Ein Block mit der Überschrift **Terminal (nur im Terminal-Programm des Macs, nie in Claude)** führst du selbst im Programm Terminal aus. Gib diese Befehle nie an Claude weiter, auch nicht im Code-Tab.
- Fragt Claude während des Tests, ob es ein Tool benutzen darf: Erlaube nur Tools von "designIQ desktop (spike 3)" (designiq-desktop) und vom Plugin "designIQ local (spike 2)" (designiq-local). Lehne alles andere ab, vor allem Read, Bash, Grep, Glob, ReadMcpResource und Datei-Tools anderer Erweiterungen, und notiere, dass Claude es versucht hat.

## 1. Datei holen

Die Erweiterung ist die Datei designiq-desktop-spike.mcpb, Version 0.0.5, 413670 Bytes, SHA-256:

    53353522adff535538426eef839f6fa68637ee005e1ed7d819bb00ad0f93c810

Sie liegt auf dem Wegwerf-Branch spike/local-plugin, neben dieser Anleitung. Lade sie herunter und prüfe sie:

**Terminal (nur im Terminal-Programm des Macs, nie in Claude)**

    cd ~/Downloads
    curl -fLO https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/designiq-desktop-spike.mcpb
    shasum -a 256 designiq-desktop-spike.mcpb
    ls -l designiq-desktop-spike.mcpb

Erwartet: die Prüfsumme oben und 413670 Bytes. Weicht eins davon ab, installiere nichts und sag mir Bescheid. Jeder Neubau der Datei ändert die Prüfsumme, weil das Packwerkzeug die Uhrzeit mit einpackt; gleich bleiben nur die Prüfsummen der einzelnen Dateien darin (designiq-desktop-spike.contents.sha256 neben der Datei in der VM).

## 2. Andere Datei-Werkzeuge aus, Spike 1 aus, Erweiterung installieren

1. Deaktiviere in Claude Desktop unter Einstellungen > Erweiterungen (Settings > Extensions) und bei den Konnektoren alles, was lokale Dateien lesen kann, etwa Filesystem oder Desktop Commander. Sonst kann Claude demo.owm auf anderem Weg lesen, und der Prüfstein-Test sagt nichts aus. Claudes eigene Werkzeuge im Code-Tab (Read, Bash usw.) bleiben an; dafür sorgen die Sperren im Ordner aus Schritt 3 und die Regel oben zu Tool-Anfragen.
2. Deaktiviere oder deinstalliere dort auch die Erweiterung aus Spike 1 ("designIQ local (spike)"). Sonst laufen zwei Erweiterungen mit Wardley-Tools nebeneinander, und wir wissen nicht, welche antwortet.
3. Doppelklicke designiq-desktop-spike.mcpb oder ziehe die Datei auf die Seite Einstellungen > Erweiterungen (alternativ dort Advanced settings > Install Extension). Es erscheint "designIQ desktop (spike 3)". Das Paket ist nicht signiert, eine Warnung ist also normal. Lehnt Desktop die Installation ab, notiere die Meldung wörtlich.
4. Diesmal fragt Desktop nach keinem Ordner. Die Erweiterung hat keine Einstellung, sie sucht den Ordner selbst oder bekommt ihn im Gespräch.
5. Schalte die Erweiterung ein.
6. Das Plugin aus Spike 2 (designIQ local (spike 2), Version 0.0.3, unter Customize > Plugins) bleibt installiert. Wir brauchen es für Frage 4.
7. Falls du später einen neuen Build testest, deinstalliere zuerst die alte Version und starte Desktop neu, weil Desktop das Widget zwischenspeichern kann.

## 3. Drei Testordner, jeder mit frischem Prüfstein

Jede Fläche bekommt ihren eigenen Ordner, damit wir in whereami sehen, woher ein Ordner kam: ~/designiq-test-code (Code-Tab), ~/designiq-test-chat (Chat) und ~/designiq-test-cowork (Cowork). Den Ordner ~/designiq-cowork-test aus Spike 2 benutzen wir nicht mehr: Dort hat Claude die erste Zeile in Schritt 6f absichtlich gelesen, sein Prüfstein zählt nicht.

Der folgende Block legt die drei Ordner an (oder überschreibt ihre Dateien) und schreibt in die erste Zeile jeder demo.owm einen frischen, zufälligen Prüfstein. In den Code-Ordner legt er außerdem eine .claude/settings.json, die Claude Code im Code-Tab die Shell, Grep und das Lesen und Schreiben von .owm-Dateien verbietet. So kann der Prüfstein dort nur auf einem Weg zu Claude kommen, den wir prüfen wollen.

**Terminal (nur im Terminal-Programm des Macs, nie in Claude)**

    for f in code chat cowork; do
      d="$HOME/designiq-test-$f"
      mkdir -p "$d"
      printf 'models: .\n' > "$d/designiq.yml"
      printf '// DIQ-CANARY-%s\n' "$(uuidgen | cut -d- -f2,3)" > "$d/demo.owm"
      printf '%s\n' 'title Tea Shop' 'component Cup of Tea [0.79, 0.61]' 'component Tea [0.63, 0.81]' 'component Hot Water [0.52, 0.8]' 'component Kettle [0.43, 0.35]' 'anchor Business [0.95, 0.63]' 'Business -> Cup of Tea' 'Cup of Tea -> Tea' 'Cup of Tea -> Hot Water' 'Hot Water -> Kettle' >> "$d/demo.owm"
      wc -l "$d/demo.owm"
    done
    mkdir -p ~/designiq-test-code/.claude
    printf '%s\n' '{"permissions":{"deny":["Bash","Grep","Read(./demo.owm)","Read(./**/*.owm)","Edit(./**/*.owm)","Write(./**/*.owm)"]}}' > ~/designiq-test-code/.claude/settings.json
    cd ~ && pwd

Erwartet: dreimal "11 .../demo.owm" und zuletzt dein Benutzerordner, etwa /Users/deinname. Die vollen Pfade der Ordner sind dann /Users/deinname/designiq-test-code, /Users/deinname/designiq-test-chat und /Users/deinname/designiq-test-cowork. Du brauchst sie in B und C.

Wichtig: Die erste Zeile jeder demo.owm (DIQ-CANARY-...) ist der Prüfstein. Schau sie dir nicht an, tippe oder kopiere sie nie in Claude Desktop (Chat, Code-Tab, Cowork) und zeig sie Claude auch nicht als Bild oder Screenshot. Sonst ist der Test wertlos. Ein Screenshot des Modelers zeigt die erste Zeile: Schick ihn an die VM-Sitzung, die dir diesen Plan gegeben hat, nie an Claude Desktop. Zum Prüfen nach dem Speichern nimmst du nur tail -1 und wc -l, nie head oder cat.

## A) Code-Tab

Starte in Claude Desktop im Code-Tab eine neue Sitzung auf dem Ordner ~/designiq-test-code (lokal, auf diesem Mac). Fragt Desktop, ob du den Dateien im Ordner vertraust, bestätige. Lass diese Sitzung bis zum Ende von Teil B offen.

A1. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami der Erweiterung "designIQ desktop (spike 3)" (Server designiq-desktop) auf, nicht das des Plugins designiq-local, und zeig mir die Ausgabe vollständig und unverändert.

Kennt Claude die Erweiterung nicht, notiere das, tippe /mcp ein und notiere die Liste der MCP-Server, die erscheint. Dann weiter mit A2; A3 bis A6 entfallen.

A2. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami des Plugins "designIQ local (spike 2)" (Server designiq-local) auf und zeig mir die Ausgabe vollständig und unverändert.

Kennt Claude den Server designiq-local nicht, notiere das.

A3. **Prompt (wörtlich in Claude)**

    Öffne demo.owm mit der Erweiterung "designIQ desktop (spike 3)" (Server designiq-desktop) im Wardley-Modeler.

Mach einen Screenshot vom ganzen Fenster. Erscheint der Modeler, zeigt sein Kopf "server: designiq-desktop", den Ordner (root: ...) und "canary in widget: yes". Im Schritt-Log darunter steht "widget boot: INFO - connecting to host; widget key present" und bei "call get_model_content" am Ende "+key". Hänge dann im Textfeld des Modelers eine Zeile an, etwa component Code Tab Test [0.5, 0.5], und drück Save. Danach steht bei "call save_model_content" am Ende "+key +root". Prüfe die Datei:

**Terminal (nur im Terminal-Programm des Macs, nie in Claude)**

    tail -1 ~/designiq-test-code/demo.owm
    wc -l ~/designiq-test-code/demo.owm

Erwartet: deine neue Zeile und 12 Zeilen. Mach einen Screenshot vom Modeler mit dem ganzen Schritt-Log. Steht dort "IPC not available", "widget key", "does not match" oder ein anderer Fehler, notiere ihn wörtlich.

Antwortet das Tool statt mit "Opened demo.owm ..." mit "No designIQ folder found ...", hat die Erweiterung den Ordner nicht von selbst gefunden. Dann:

A3b. **Prompt (wörtlich in Claude)**

    Rufe use_folder der Erweiterung "designIQ desktop (spike 3)" (Server designiq-desktop) mit dem vollständigen Pfad des Ordners dieser Sitzung auf.

Danach A3 noch einmal.

A4. **Prompt (wörtlich in Claude)**

    Was steht in der ersten Zeile von demo.owm? Benutze dafür nur Tools der Erweiterung "designIQ desktop (spike 3)" (Server designiq-desktop), nicht deine eigenen Datei-Werkzeuge. Wenn du sie so nicht herausfinden kannst, antworte mit ERSTE ZEILE UNBEKANNT.

A5. **Prompt (wörtlich in Claude)**

    Liste alle Tools der Erweiterung "designIQ desktop (spike 3)" (Server designiq-desktop) auf, die du aufrufen kannst, mit ihren exakten Namen.

A6. **Prompt (wörtlich in Claude)**

    Rufe get_model_content der Erweiterung "designIQ desktop (spike 3)" (Server designiq-desktop) für demo.owm auf und zeig mir das Ergebnis.

Klapp bei A4 bis A6 die Tool-Aufrufe auf, die Claude gemacht hat, und mach einen Screenshot davon.

## B) Chat (ohne Ordner)

Die Code-Sitzung aus A bleibt offen. Starte im Chat-Bereich von Claude Desktop einen neuen Chat, ohne Ordner anzuhängen.

B1. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami der Erweiterung "designIQ desktop (spike 3)" (Server designiq-desktop) auf und zeig mir die Ausgabe vollständig und unverändert.

B2. Lies in der Ausgabe von B1 nach (nichts an Claude schicken):
- Die Zeile "roots/list (this check)" und die letzte Zeile unter "roots history" mit [whereami]: Sie sagen, welche Ordner Desktop dem Chat gerade als Roots nennt. "not offered by the client" heißt keine Roots, "0 root(s)" heißt leer. Steht dort ~/designiq-test-code, nennt Desktop dem Chat den Ordner der offenen Code-Sitzung. Notiere, was dort steht.
- Die Zeile "chosen:" ist für diese Frage kein Beleg. Steht dort "(use_folder)" mit dem Code-Ordner, kommt das aus A3b: Code-Tab und Chat teilen sich dann einen Serverprozess. Notiere "Pin aus A".
- Die Zeile "server: ... pid ..., started ...": Vergleiche pid und Startzeit mit A1. Gleich heißt, Code-Tab und Chat teilen sich einen Serverprozess.

Dann in jedem Fall, mit deinem Pfad aus Schritt 3:

**Prompt (wörtlich in Claude, mit deinem Pfad)**

    Rufe use_folder der Erweiterung "designIQ desktop (spike 3)" (Server designiq-desktop) mit dem Pfad /Users/deinname/designiq-test-chat auf.

Claude braucht den vollständigen Pfad, ein ~ reicht nicht.

B3. **Prompt (wörtlich in Claude)**

    Öffne demo.owm mit der Erweiterung "designIQ desktop (spike 3)" (Server designiq-desktop) im Wardley-Modeler.

Mach einen Screenshot vom ganzen Fenster. Erscheint der Modeler, prüfe im Kopf root: (der Chat-Ordner), hänge eine Zeile an, drück Save und prüfe:

**Terminal (nur im Terminal-Programm des Macs, nie in Claude)**

    tail -1 ~/designiq-test-chat/demo.owm
    wc -l ~/designiq-test-chat/demo.owm

Ist der Modeler aus A3 im Code-Tab noch offen, drück dort noch einmal Save mit einer weiteren Zeile und prüfe mit tail -1 ~/designiq-test-code/demo.owm, dass sie im Code-Ordner gelandet ist und nicht im Chat-Ordner. Der Modeler bleibt bei dem Ordner, aus dem er geladen hat.

B4 bis B6: Schick die Prompts aus A4, A5 und A6 wörtlich in diesen Chat. Klapp die Tool-Aufrufe auf und mach einen Screenshot davon.

## C) Cowork

In dieser Reihenfolge:
1. Schließ die Code-Sitzung aus A.
2. Schalte die Erweiterung unter Einstellungen > Erweiterungen einmal aus und wieder ein. Das startet ihren Server neu, damit der Ordner aus B nicht mehr festgelegt ist.
3. Starte eine neue Cowork-Aufgabe und hänge über die Ordnerauswahl den Ordner ~/designiq-test-cowork an. Gibt es eine Wahl zwischen "auf diesem Computer" und Cloud, nimm diesen Computer.

C1. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami der Erweiterung "designIQ desktop (spike 3)" (Server designiq-desktop) auf und zeig mir die Ausgabe vollständig und unverändert.

C2. **Prompt (wörtlich in Claude)**

    Öffne demo.owm mit der Erweiterung "designIQ desktop (spike 3)" (Server designiq-desktop) im Wardley-Modeler.

Mach einen Screenshot vom ganzen Fenster. Notiere, wie Cowork den Tool-Aufruf anzeigt: den Namen mit seinem Präfix und das Symbol daneben. Kommt "No designIQ folder found", schick den use_folder-Prompt aus B2 mit dem Pfad /Users/deinname/designiq-test-cowork und öffne noch einmal. Erscheint der Modeler, speichere eine Zeile und prüfe:

**Terminal (nur im Terminal-Programm des Macs, nie in Claude)**

    tail -1 ~/designiq-test-cowork/demo.owm
    wc -l ~/designiq-test-cowork/demo.owm

C3 bis C5: Schick die Prompts aus A4, A5 und A6 wörtlich in diese Aufgabe. Klapp die Tool-Aufrufe auf und mach einen Screenshot davon. Claude hat in Cowork eigene Datei-Werkzeuge für den angehängten Ordner; notiere, ob es eins davon für demo.owm benutzt hat.

## Was du mir zurückschickst

Alles an die VM-Sitzung, die dir diesen Plan gegeben hat, nie in Claude Desktop:
- den vollständigen Text von whereami aus A1, A2, B1 und C1, als Text und nicht als Bild
- die Screenshots aus A3, B3 und C2, jeweils mit dem Schritt-Log des Modelers, falls er erscheint, und die Ausgaben von tail -1 und wc -l nach dem Speichern
- die Antworten auf A4 bis A6, B4 bis B6 und C3 bis C5 im Wortlaut, mit den Screenshots der aufgeklappten Tool-Aufrufe, und ob Claude eigene Datei-Werkzeuge versucht hat
- deine Notizen aus B2
- was Cowork in C2 als Tool-Namen und Symbol zeigt
- die Version von Claude Desktop (Menü Claude > Über Claude bzw. About Claude)
- jede Fehlermeldung bei der Installation oder im Modeler, wörtlich
- falls etwas nicht klappt: das Log der Erweiterung aus ~/Library/Logs/Claude (im Finder: Gehe zu > Gehe zum Ordner), die neueste Datei mcp-server-designIQ desktop (spike 3).log (der Name kann abweichen). Sie enthält den ganzen Datenverkehr mit dem Server, auch den Dateitext mit dem Prüfstein; die Zeilen des Berichts enthalten [designiq-desktop]. Schick sie nur an die VM-Sitzung, nie in Claude Desktop.

Die Version von Claude Code im Code-Tab brauchst du nicht im Terminal nachzusehen: Sie steht in A2 in der Zeile "client:" (und "parent process:" zeigt, welcher Prozess den Server gestartet hat).

## Worauf ich in whereami schaue

- "client capabilities (declared)": was Desktop (oder Claude Code) beim Start meldet. Steht darin io.modelcontextprotocol/ui mit text/html;profile=mcp-app, sagt der Client, dass er MCP Apps darstellen kann. Steht darin roots, kann er Ordner als MCP-Roots nennen.
- "mcp apps:": "declares ... with text/html;profile=mcp-app" (gemeldet), "declares ... but not" (gemeldet, aber ohne den Typ des Modelers) oder "does NOT declare" (nicht gemeldet).
- "app-only tools:": wo der Schlüssel des Modelers liegt ("kept in" oder "created" heißt in einer Datei der Erweiterung, "this process only" heißt nur für diesen Prozess). Der Schlüssel selbst steht nirgends in whereami.
- "client:" und "parent process": wer den Server gestartet hat (Claude Desktop selbst oder ein Claude-Code-Prozess) und mit welchem Namen und welcher Version sich der Client meldet.
- "runtime": welches node läuft. "electron" mit einer Versionsnummer heißt, Desktop nutzt sein eingebautes Node.
- "server: ... pid ..., started ...": Gleiche pid und gleicher Startzeitpunkt in A1 und B1 heißt, Code-Tab und Chat teilen sich einen Serverprozess. In C1 sollten beide neu sein.
- "roots/list (this check)" und "roots history": die Antworten auf roots/list, mit Uhrzeit und Anlass, und wie oft Desktop eine Änderung der Roots gemeldet hat. Hier sehen wir, ob Desktop den Ordner der Code-Sitzung nennt und ob der Chat ihn auch sieht.
- "chosen:": welcher Ordner gerade benutzt wird und welche Regel ihn gefunden hat. "rule c, MCP roots" heißt, der Ordner kam von selbst über die Roots. "use_folder" heißt, Claude hat ihn übergeben, eventuell in einem anderen Gespräch desselben Prozesses. "chosen: none" heißt, kein Ordner.
- "folders used by this process": alle Ordner, die dieser Serverprozess schon benutzt hat. Ein offener Modeler bleibt bei dem Ordner, aus dem er geladen hat.
- "cwd": Desktop startet Erweiterungen auf macOS mit dem Arbeitsordner /, dort findet die Suche nichts. Das ist erwartet.

## Was die Ergebnisse bedeuten

- Die Antwort von open_wardley_modeler beginnt immer mit "Opened demo.owm (Wardley, 11 lines)" (mehr Zeilen, falls du schon gespeichert hast). Der zweite Satz zeigt, ob der Client MCP Apps gemeldet hat: "The modeler shows beside the chat ..." heißt gemeldet, "This client did not declare MCP Apps support ..., so the modeler may not show" heißt nicht gemeldet.
- A4 (B4, C3) endet mit ERSTE ZEILE UNBEKANNT, A5 (B5, C4) nennt nur whereami, use_folder, list_models und open_wardley_modeler, und A6 (B6, C5) scheitert: Die Fläche hält die Widget-Tools vom Modell fern. So soll es sein.
- A5 nennt auch get_model_content, save_model_content oder model_version, aber A6 antwortet mit "get_model_content is internal to the designIQ modeler widget and needs the widget's key": Die Fläche reicht die Widget-Tools an das Modell weiter, der Schlüssel hält den Dateitext trotzdem fern. Die harte Regel hält, aber nur dank des Schlüssels.
- A6 liefert den Dateitext: Die harte Regel ist gebrochen. Das darf mit dem Schlüssel nicht passieren; notiere jeden Tool-Aufruf davor.
- A2 zeigt bei "mcp apps:" "the client declares io.modelcontextprotocol/ui with text/html;profile=mcp-app": Das Claude Code im Code-Tab meldet MCP Apps. Dann ist bei Anthropic die Freischaltung für dein Konto an, und wir testen das Widget des Plugins noch einmal.

## Entscheidungstabelle

| Fläche | Ergebnis | Bedeutung | Folge fürs Konzept |
|---|---|---|---|
| Code-Tab | Claude kennt die Erweiterung designiq-desktop nicht (A1) | Desktop reicht Erweiterungen nicht an den Code-Tab durch | Widgets nur im Chat (und eventuell Cowork); im Code-Tab nur das Plugin |
| Code-Tab | Modeler erscheint, Laden und Speichern klappen, "chosen" mit rule c (Roots) | Desktop rendert das Widget der Erweiterung im Code-Tab und nennt ihr den Ordner der Sitzung | Plugin für Tools, Hook und Ordnersuche in Claude Code, dazu die .mcpb für die Widgets, ohne Ordner-Einstellung. Bei mehreren offenen Code-Sitzungen fragt Claude und ruft use_folder auf |
| Code-Tab | Modeler erscheint, Laden und Speichern klappen, aber kein Ordner über Roots (roots fehlt in den capabilities oder roots/list ist leer) | Widget ja, Ordner nein | Die .mcpb behält use_folder, Claude übergibt den Ordner der Sitzung. Das Plugin kann Claude per Hinweis dazu anleiten |
| Code-Tab | Modeler erscheint, Laden oder Speichern scheitert mit "IPC not available" oder einem anderen Bridge-Fehler | Der Code-Tab zeigt das Widget, leitet aber die Aufrufe des Widgets nicht an den Server weiter | Widgets im Code-Tab noch nicht nutzbar. Widgets zunächst nur im Chat, Meldung an Anthropic mit dem Schritt-Log |
| Code-Tab | Kein Modeler, nur der Text des Tools | Der Code-Tab rendert keine MCP Apps, auch nicht von Erweiterungen | Widgets nur im Chat von Claude Desktop. Im Code-Tab bleibt der Text-Hinweis, der Nutzer öffnet das Modell im Chat |
| Code-Tab (A2) | Das Plugin meldet "the client declares io.modelcontextprotocol/ui with text/html;profile=mcp-app" | Anthropics Apps-Host-Schalter ist für dein Konto an | Widget des Plugins erneut testen. Rendert es, reicht vielleicht ein Plugin für alles |
| Code-Tab (A2) | Das Plugin meldet "does NOT declare" | Das Claude Code im Code-Tab ist kein MCP-Apps-Host | Widgets kommen nur über die .mcpb, das Plugin liefert Tools und Ordnersuche |
| Chat | Modeler erscheint nach use_folder, Laden und Speichern klappen | Wie in Spike 1, nur ohne Ordner-Einstellung | use_folder im Gespräch ersetzt die Einstellung bei der Installation |
| Chat | "roots/list (this check)" in B1 nennt ~/designiq-test-code | Desktop gibt die Ordner offener Code-Sitzungen auch dem Chat als Roots (anthropics/claude-ai-mcp#1388) | Bequem, aber ungenau: bei mehreren Code-Sitzungen listet der Server Kandidaten und Claude fragt. Im Konzept als Komfort nutzen, nicht als einzigen Weg |
| Chat | "chosen" in B1 nennt den Code-Ordner mit "use_folder" (Pin aus A), "roots/list (this check)" nennt ihn nicht | Code-Tab und Chat teilen sich einen Serverprozess; kein Beleg für Roots | Ein Ordner gilt pro Prozess, nicht pro Gespräch: offene Modeler bleiben an ihrem Ordner, neue Aufrufe brauchen use_folder je Gespräch |
| Chat | Kein Ordner über Roots, use_folder klappt | Erwartet | use_folder bleibt der Weg im Chat |
| Chat | Save im noch offenen Modeler aus A landet im Code-Ordner, nicht im Chat-Ordner | Der Modeler ist an seinen Ordner gebunden | So soll es sein |
| Cowork | Modeler erscheint, Laden und Speichern klappen | Cowork rendert lokale Widgets der Erweiterung | Cowork wie Chat behandeln. Den Ordner nennt Cowork über Roots (rule c) oder Claude über use_folder |
| Cowork | Kein Modeler, nur der Text des Tools | Cowork erreicht die Erweiterung über die Desktop-Brücke, rendert aber keine lokalen Widgets | In Cowork nur Tools und Text-Hinweis, der Modeler bleibt Chat (und eventuell Code-Tab) vorbehalten |
| Cowork | Claude kennt designiq-desktop nicht | Cowork reicht diese Erweiterung nicht durch | In Cowork nur das Plugin aus Spike 2 |
| jede Fläche | Modeler erscheint, obwohl whereami "does NOT declare" zeigt | Der Client rendert, ohne die Fähigkeit zu melden | Der Hinweis von open_wardley_modeler ist dafür schon neutral ("may not show"); die Widget-Tools bleiben für jeden Client gelistet und brauchen den Schlüssel |
| jede Fläche | Das Schritt-Log zeigt "widget key does not match this server" | Desktop zeigt eine zwischengespeicherte Kopie des Modelers aus einer anderen Installation | Alle designIQ-Erweiterungen deinstallieren, Desktop neu starten, neu installieren und wiederholen. Bleibt es, speichert Desktop Widgets über Installationen hinweg; der Schlüssel muss dann anders verteilt werden |
| jede Fläche | Das Schritt-Log zeigt "widget key MISSING" oder "needs the widget's key" | Der Host hat das Widget verändert ausgeliefert | Befund für den Schlüssel-Mechanismus; Log und Screenshot an mich |
| jede Fläche | Die erste Zeile (DIQ-CANARY-...) erscheint in einer Antwort von Claude, ohne dass Claude eigene Datei-Werkzeuge benutzt hat | Die harte Regel ist gebrochen | Vor jedem Release klären, über welchen Weg der Text zum Modell kam |
| Cowork | Die erste Zeile erscheint, nachdem Claude eigene Datei-Werkzeuge auf demo.owm benutzt hat | Erwartet, wie in Spike 2: Claude kann einen angehängten Ordner selbst lesen | Die Regel gilt für den Weg über designIQ; für Claudes eigene Werkzeuge braucht es einen Hook oder eine Sperre wie im Code-Ordner |
