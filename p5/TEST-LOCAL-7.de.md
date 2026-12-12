# designIQ local, Teil 7: Ein Modeler, der weiß, wo er steht

Siebter Test von designIQ local auf deinem Mac, mit dem aktuellen Claude Desktop. Teil 7 kommt nach Teil 6: Er setzt voraus, dass Miragon Design 5.20.0 aus Teil 6 installiert ist, und installiert den neuen Build darüber. Stand: 12. Dezember 2026, Build 6ba0c55: main mit den acht PRs unten. Die Version heißt 5.21.0. Dauer etwa 90 bis 120 Minuten, mit dem wahlweisen G3 etwa 3 und dem wahlweisen Abschnitt H etwa 12 Minuten mehr.

Neu gegenüber Teil 6 und noch auf keinem echten Mac geprüft. Die sieben PRs sind Entwürfe und bauen in dieser Reihenfolge aufeinander auf, der erste auf [#546 feat(local): Open… lists the models of every notation as a folder tree](https://github.com/Miragon/design-iq/pull/546) (Entwurf), den Teil 6 testet:
- **Open… sagt vorher, was ein Klick tut** ([#561 feat(web): Open… says beforehand which models open through Claude and which have no modeler yet](https://github.com/Miragon/design-iq/pull/561), Entwurf). Im Baum von Open… trägt ein Modell, das in seinem eigenen Modeler aufgeht, das Schild "Opens through Claude", ein Markdown-Dokument oder ein Board "No modeler yet" (in Teil 6 "No modeler here"), und unter dem Baum steht, was ein Klick tut. Die Übergabe an Claude wartet jetzt bis zu 10 Minuten auf deine Freigabe statt 60 Sekunden. Abschnitte A, G3 und H.
- **Jeder Modeler hat eine Kennung, und designIQ merkt sich, was er zeigt** ([#562 feat(local): each open names its modeler, and designIQ keeps on disk what that modeler shows](https://github.com/Miragon/design-iq/pull/562), Entwurf). Das Ergebnis von open_modeler und den anderen open_*-Tools endet mit einer Zeile "Modeler id: mdl-…". Unter dieser Kennung legt designIQ in ~/Library/Application Support/designIQ/modelers eine kleine Datei ab: welches Modell Claude geöffnet hat und welches der Modeler gerade zeigt, nur Pfade und Zeiten, nie den Inhalt eines Modells. Abschnitte B und C.
- **Nach dem Neuladen zeigt ein Modeler, was er zuletzt zeigte** ([#563 feat(web): after a chat reload a modeler shows the model it showed last](https://github.com/Miragon/design-iq/pull/563), Entwurf). Zeigt er ein anderes Modell als das, das Claude geöffnet hat, steht unter dem Menüknopf eine Zeile "Claude opened … here", und ein Klick darauf führt zurück. Weiß er nicht, was er zuletzt zeigte, öffnet er wieder das Modell, das Claude geöffnet hat, aus dem Ordner, den das Ergebnis von open_modeler nennt. Abschnitt C.
- **modeler_state** ([#564 feat(local): modeler_state tells Claude which model each modeler shows](https://github.com/Miragon/design-iq/pull/564), Entwurf): ein neues Tool, mit dem Claude fragt, welches Modell ein Modeler gerade zeigt. Abschnitte B und C.
- **Back im Menü** ([#565 feat(web): Back in the modeler's menu returns to the model it showed before](https://github.com/Miragon/design-iq/pull/565), Entwurf): zurück zu dem Modell, das der Modeler davor zeigte. Abschnitt D.
- **Recent oben in Open…** ([#566 feat(local, web): the models shown recently head Open…](https://github.com/Miragon/design-iq/pull/566), Entwurf): die Modelle, die Modeler in diesem Ordner zuletzt gezeigt haben, das neueste zuerst. Abschnitt F und G2.
- **Die Ordner im Pfad des Menüs** ([#567 feat(web): the folders of the menu's model path open Open… at that folder](https://github.com/Miragon/design-iq/pull/567), Entwurf): Ein Klick auf einen Ordner im Pfad oben im Menü öffnet Open… an diesem Ordner. Abschnitt E.

Was Claude Desktop dabei tut, kennen wir nur aus Berichten und aus Versuchen ohne deinen Mac. Diese Anleitung prüft es:
- Lädt der Chat neu, gibt Desktop dem Modeler laut Berichten das gespeicherte Ergebnis von open_modeler noch einmal, ohne das Tool erneut aufzurufen, verlässlich aber nur dessen Text. Darum steht die Kennung im Text. Ob das beim Neuladen, beim Wechsel des Chats und nach einem Neustart so ist, prüfen C1 bis C3. Ruft Desktop das Tool stattdessen neu auf, bekommt der Modeler eine neue Kennung und zeigt wieder das Modell, das Claude geöffnet hat, wie bisher.
- Desktop startet laut Berichten zwei Server-Prozesse der Erweiterung: Über den einen (er meldet sich als local-agent-mode-…) laufen Claudes Aufrufe, über den anderen (claude-ai) die des Modelers. Was der Modeler meldet, legt designIQ darum in einer Datei ab, und jeder Prozess liest sie jedes Mal frisch. Ob der Weg über die Datei trägt, zeigen B2 und C3; wie viele Prozesse Desktop startet, zeigt ein Terminal-Block in C3.
- Notizen, die ein Modeler an Claude schickt, kommen laut einem offenen Fehlerbericht nicht bei Claude an ([claude-ai-mcp#826 ui/update-model-context is accepted but never reaches the model (Claude Desktop 1.26832.0)](https://github.com/anthropics/claude-ai-mcp/issues/826)). Darum fragt Claude jetzt modeler_state.
- Ein Modell einer anderen Notation übergibt der Modeler an Claude, mit einer Nachricht in deinem Namen (seit #546), und Desktop fragt dich vielleicht, ob sie gesendet werden darf. Ob Desktop bei jeder Übergabe fragt, ist eine offene Frage: Davon hängt ab, ob später ein gemeinsamer Modeler für alle Notationen gebaut wird. Abschnitt G zählt die Fragen.

Nicht in diesem Teil: das Plugin und Claude Code, der Live Host, Windows, ChatGPT Desktop, und was Teil 6 schon prüft (der Baum selbst, der Filter, New…, eine abgelehnte Nachricht, die Tasten, die schmale Ansicht).

## So liest du die Schritte

- Ein Block mit der Überschrift **Prompt (wörtlich in Claude)** kommt genau so in das Eingabefeld von Claude.
- Ein Block mit der Überschrift **Terminal** führst du selbst im Programm Terminal aus, nie in Claude. Alle Blöcke gehören in dasselbe Terminal-Fenster.
- Vor ls und cat steht in den Blöcken das Wort command: Es sorgt dafür, dass eigene Abkürzungen (Aliase) deiner Shell die Ausgabe nicht verändern.
- Wo /Users/deinname steht, setz deinen Pfad ein.
- Mach die Schritte in dieser Reihenfolge, I2 bis H1 in Claude Desktop in einem Chat. C3 beendet Claude Desktop; danach öffnest du genau diesen Chat wieder, über die Liste der Chats links. Starte keinen neuen Chat für den Rest: Nur dieser Chat kennt die Kennung deines Modelers.
- Jeder Schritt hat eine Kennung (I1, C3 und so weiter). Nenn sie, wenn du mir etwas schickst.
- Fragt Claude, ob es ein Tool benutzen darf: Erlaube nur Tools von "Miragon Design". Lehne alles andere ab und notiere, dass Claude es versucht hat. Nach dem Update fragt Desktop vielleicht wieder.
- Fragt Desktop, ob eine Nachricht gesendet werden darf, die ein Modeler in deinem Namen schickt: Das kommt erst in Abschnitt G vor. Erlaube sie dort jedes Mal nur dieses eine Mal, bis G4 etwas anderes sagt, und notiere jede Frage.
- "Erwartet" nennt, was Terminal, Tools oder Modeler zeigen. Antworten der Tools stehen im aufgeklappten Tool-Verlauf. Claudes Antwort im Chat formuliert Claude selbst, sie weicht jedes Mal ab.
- Was unter "Erwartet" eingerückt steht, kam aus einem Lauf genau dieses Builds in der VM: die Terminal-Blöcke dieser Anleitung unter zsh, mit den Downloads von GitHub, die Prompts als die Tool-Aufrufe, die Claude daraus macht, an den Server aus der .mcpb, die Modeler in einem Browser ohne Fenster. Die open_*-Tools rief der Lauf ohne root auf, so dass der Ordner aus use_folder galt, und designIQ kannte zu Beginn ~/designiq-p3 als zuletzt benutzten Ordner, wie auf deinem Mac nach Teil 6 (dort vielleicht noch weitere), ab I3 dazu ~/designiq-p5. Wie Desktop es laut Berichten tut, liefen zwei Server-Prozesse: einer für Claudes Aufrufe (er meldete sich als local-agent-mode-test) und einer für die der Modeler (claude-ai), mit dem Ordner der Modeler-Dateien am selben Ort wie auf dem Mac. Jeder Modeler lief in einem abgeschotteten Rahmen ohne eigenen Speicher und ohne Verbindung zu den anderen Modelern, so wie wir es für Claude annehmen (ungeprüft). Für das Neuladen bekam ein neuer Modeler nur den Text des Ergebnisses von open_modeler, für den Neustart liefen danach zwei neue Server-Prozesse. Wie dein Desktop es tatsächlich macht, prüft Abschnitt C. Der Pfad des Testordners ist darin zu /Users/deinname umgeschrieben. Bei dir weichen Datum, Uhrzeit, Zeitangaben wie "just now", Besitzer, Prozessnummern, Version und Protokoll der Verbindung in I2, die Kennung des Commits "start" im letzten Terminal-Block (nicht die Zeile "build: commit" in I2) und die Kennungen der Modeler ab, alles andere sollte genau so dastehen.
- Jedes Öffnen bekommt eine neue Kennung, mdl- und zehn Zeichen aus A bis Z und 2 bis 7. Statt der Kennungen aus dem Lauf steht hier mdl-XXXXXXXXXX für den BPMN-Modeler aus A1, mdl-YYYYYYYYYY für den Wardley-Modeler aus G1, mdl-ZZZZZZZZZZ für den Value-Chain-Modeler aus G2 und, nur in einem Fall, den C3 nachstellt, mdl-WWWWWWWWWW für einen Modeler, den Desktop beim Neuladen neu öffnen würde. Das ist das Einzige, was ich in den Ausgaben unter "Erwartet" ersetzt habe. Deine Kennungen sind andere: Notiere die aus A1, sie kommt in B und C wieder.
- **Entscheidend:** markiert die Stellen, auf die es in diesem Test ankommt. Dort genau hinschauen und notieren. Welche davon einen der PRs aufhalten, steht am Ende unter "#561 bis #567 mergen oder nicht".
- Ein Hinweis des Modelers erscheint unten in der Mitte des Modelers und bleibt nur knapp 3 Sekunden stehen, ein roter 5. Zeigst du mit der Maus darauf, bleibt er, bis du wegzeigst. Mach gleich einen Screenshot.
- Es gibt keinen Prüfstein. Screenshots kannst du ohne Vorsicht machen und an die VM-Sitzung schicken.

## 1. Dateien holen

Nur die Erweiterung und ihre Prüfsumme, vom Branch spike/local-plugin, Ordner p5: miragon-design.mcpb, 5.404.688 Bytes, SHA-256 38e6e69ba1eab752676d41b0a6675a69e2147d3c48786024a86f2a75f2d14255. Lade die Datei mit dem Terminal, nicht mit Safari, in einen eigenen Ordner.

**Terminal**

    mkdir -p ~/Downloads/designiq-teil-7 && cd ~/Downloads/designiq-teil-7
    u=https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/p5
    curl -fsSL -o miragon-design.mcpb $u/miragon-design.mcpb
    curl -fsSL -o miragon-design.mcpb.sha256 $u/miragon-design.mcpb.sha256
    shasum -a 256 -c miragon-design.mcpb.sha256
    shasum -a 256 miragon-design.mcpb
    command ls -l miragon-design.mcpb

Erwartet:

    miragon-design.mcpb: OK
    38e6e69ba1eab752676d41b0a6675a69e2147d3c48786024a86f2a75f2d14255  miragon-design.mcpb
    -rw-r--r-- 1 dev dev 5404688 Dec 12 13:03 miragon-design.mcpb

Die Prüfsumme in der zweiten Zeile muss genau die von oben sein. Steht dort etwas anderes, installiere nichts und sag mir Bescheid.

## 2. Installieren

### 2.1 Über Miragon Design aus Teil 6

Du öffnest die neue Datei, während Miragon Design 5.20.0 aus Teil 6 installiert ist. Deinstalliere vorher nichts.

I1. Installieren.
1. Öffne Einstellungen > Erweiterungen (Settings > Extensions) und notiere, was bei "Miragon Design" steht: Version, an oder aus. Filesystem, Desktop Commander und alles andere, was lokale Dateien lesen kann, bleiben aus.
2. Terminal: `open ~/Downloads/designiq-teil-7` öffnet den Ordner im Finder. Doppelklicke dort miragon-design.mcpb.
3. Notiere den Dialog: welcher Name und welche Version dort stehen und was Desktop mit der vorhandenen Erweiterung macht (Update, ersetzen, eine zweite daneben oder "schon installiert"). Listet der Dialog die Tools auf, steht dort jetzt auch modeler_state: 23 Tools statt 22 in Teil 6. Bestätige.
4. Notiere, was danach in der Liste steht.
5. Beende Claude Desktop ganz (Cmd+Q) und starte es neu.

Erwartet: genau ein Eintrag "Miragon Design", eingeschaltet, Version 5.21.0. Desktop hat 5.20.0 auf 5.21.0 aktualisiert.

**Entscheidend:** Stehen danach zwei Einträge "Miragon Design" da, laufen zwei Server derselben Kennung nebeneinander. Mach dann einen Screenshot der Liste, schalte den mit Version 5.20.0 aus und notiere es.

Meldet Desktop "schon installiert" oder steht danach noch 5.20.0 in der Liste: "Miragon Design" deinstallieren, miragon-design.mcpb erneut öffnen, Desktop mit Cmd+Q beenden und neu starten, und notieren, dass das nötig war.

### 2.2 Welcher Build läuft

Starte einen neuen Chat, ohne Ordner anzuhängen. Die Prompts von I2 bis C3 und die Übergaben in G und H gehören alle in diesen Chat.

I2. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami von Miragon Design auf und zeig mir die ersten drei Zeilen der Ausgabe und die Zeile, die mit modeler records beginnt, unverändert.

Erwartet:

    Miragon Design 5.21.0, kind mcpb (--kind mcpb), pid 1297201, node v26.14.0, linux x64, started 2026-12-12T13:03:01.782Z
    build: commit 6ba0c55
    client: local-agent-mode-test 1.0.0, protocol 2025-06-18
    modeler records: /Users/deinname/Library/Application Support/designIQ/modelers (0)

In der ersten Zeile stehen bei dir deine Prozessnummer, deine Node-Version, "darwin arm64" (auf einem Intel-Mac "darwin x64") und deine Startzeit. Die Zeile mit "build: commit" muss genau so lauten. Die dritte nennt die Verbindung, über die Claudes Aufrufe laufen, mit ihrer Versionsnummer und dem Protokoll: In der VM hieß sie local-agent-mode-test, und Version und Protokoll kamen vom Testprogramm der VM. Bei dir heißt sie vermutlich local-agent-mode- mit etwas dahinter, vielleicht auch claude-ai oder ganz anders, und Version und Protokoll sind die deines Desktop. Notiere die Zeile wörtlich: Vom Namen hängt der Wortlaut in A1 ab. Die letzte Zeile nennt den Ordner, in dem designIQ die Dateien der Modeler ablegt, und in Klammern, wie viele dort liegen.

Beginnt die erste Zeile mit "Miragon Design 5.20.0", läuft noch der Build aus Teil 6: siehe den letzten Absatz von 2.1.

## 3. Vorbereitung

Der erste Block legt den Testordner ~/designiq-p5 an, genau wie Teil 6 seinen Ordner ~/designiq-p3: die Beispielmodelle von main ohne die Skills (.claude), dazu sechs Modelle aus den Testdaten (fünf in den Unterordnern strategie, teams und domaenen, das Board overview.board direkt in processes) und ein kurzes Markdown-Dokument im Unterordner notizen. Dann ein git-Repository mit dem ersten Commit "start". Ein vorhandenes ~/designiq-p5 wird vorher nur umbenannt, nicht gelöscht: in designiq-p5.vor-teil-7- mit Datum und Uhrzeit dahinter.

**Terminal**

    test -e ~/designiq-p5 && mv ~/designiq-p5 ~/designiq-p5.vor-teil-7-$(date +%Y%m%d-%H%M%S)
    mkdir -p ~/designiq-p5 && cd ~/designiq-p5
    v=2bfc3cc12527f35a5047dd129d4652ca82f8061e
    a=~/Downloads/designiq-teil-7/inhalt.tar.gz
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

Der zweite Block sorgt dafür, dass der Test ohne Dateien von Modelern beginnt. Ein vorhandener Ordner modelers in ~/Library/Application Support/designIQ wird genauso nur umbenannt, in modelers.vor-teil-7- mit Datum und Uhrzeit dahinter. Die Datei state.json daneben, die sich die zuletzt benutzten Ordner merkt, bleibt, wie sie ist.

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

## A Open… sagt vorher, was ein Klick tut

A1. **Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.bpmn im Modeler.

Erwartet: open_modeler mit dem Ergebnis

    Opened processes/order-to-cash.bpmn (BPMN 2.0, 210 lines). The modeler shows beside the chat if this app renders MCP Apps. Over this connection (local-agent-mode-test), reports say Claude Desktop shows it in a new chat only after the user's next message, and in some unified Chat or Cowork sessions not at all. If the user sees no modeler, ask them to send any message and call this tool again then; if it still does not show, say so and suggest the Code tab or an incognito chat; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p5
    Modeler id: mdl-XXXXXXXXXX. The user can open other models in this modeler, so before you work on the model they have open, call modeler_state with this id.

Die erste Zeile hängt vom Namen der Verbindung aus I2 ab. Beginnt er mit local-agent-mode-, steht dein ganzer Name in der Klammer. Heißt die Verbindung anders (etwa claude-ai), fehlt der Satz über diese Verbindung, und die erste Zeile lautet:

    Opened processes/order-to-cash.bpmn (BPMN 2.0, 210 lines). The modeler shows beside the chat if this app renders MCP Apps. If the user sees no modeler, say so; never read or print the file yourself.

Dasselbe gilt für die Ergebnisse in G1 und G2. Neu ist die letzte Zeile, die Kennung dieses Modelers. Deine lautet anders als mdl-XXXXXXXXXX: Notiere sie. Notiere aus dem Tool-Verlauf auch, ob Claude open_modeler neben path einen root mitgab: Davon hängt ab, was der Modeler in C zeigt, wenn Desktop ihm beim Neuladen gar kein Ergebnis wiedergibt. In der VM lief open_modeler ohne root, wie es die Beschreibung des Arguments root nach use_folder nahelegt ("Omit to use the folder use_folder pinned").

Der BPMN-Modeler erscheint im Seitenbereich neben dem Gespräch oder im Gespräch. Notiere, wo. Erscheint kein Modeler, schick "Ich sehe keinen Modeler." Bittet Claude dich, irgendeine Nachricht zu schicken, schick "weiter". Ruft Claude open_modeler daraufhin noch einmal auf, gilt von da an die Kennung aus diesem letzten Ergebnis. Jeder Aufruf legt eine eigene Datei an: Notiere, wie oft Claude open_modeler hier aufrief. Erscheint auch dann keiner, mach einen Screenshot und hör hier auf: Ohne Modeler lässt sich Teil 7 nicht prüfen.

A2. Klick oben links im Modeler auf das Menü, den Knopf mit den drei Strichen neben dem Namen order-to-cash, und dort auf "Open…".

Erwartet: die Tafel "Open a model" wie in Teil 6, mit den neuen Schildern. Hier mit ▸ für einen geschlossenen und ▾ für einen offenen Ordner, der Zahl seiner Modelle in runden Klammern, dem Symbol der Notation als Wort in eckigen Klammern (so nennt es VoiceOver) und dem Schild rechts in der Zeile dahinter:

    ▸ domaenen (2)
    ▸ notizen (1)
    ▸ strategie (2)
    ▸ subprocesses (1)
    ▸ teams (1)
    Credit limit check [decision] Opens through Claude
    Acme Commerce [process] Open now
    Order to Cash [Event Storming board] Opens through Claude
    Order to cash overview [board] No modeler yet

Klick nacheinander auf notizen, strategie und subprocesses. Sie gehen auf, und der Baum zeigt:

    ▸ domaenen (2)
    ▾ notizen (1)
      Kickoff [document] No modeler yet
    ▾ strategie (2)
      Porter Value Chain [Value Chain] Opens through Claude
      Tea Shop [Wardley Map] Opens through Claude
    ▾ subprocesses (1)
      Invoice Handling [process]
    ▸ teams (1)
    Credit limit check [decision] Opens through Claude
    Acme Commerce [process] Open now
    Order to Cash [Event Storming board] Opens through Claude
    Order to cash overview [board] No modeler yet

**Entscheidend:** "Acme Commerce" trägt "Open now". Jedes Modell, das ein anderer Modeler öffnet, trägt "Opens through Claude", auch "Tea Shop" und "Porter Value Chain". "Kickoff" und "Order to cash overview" tragen "No modeler yet". "Invoice Handling" trägt kein Schild: Es öffnet sich in diesem Modeler. Mach einen Screenshot der Tafel.

A3. Klick auf "Kickoff".

Erwartet: Die Zeile wird hervorgehoben, und unter dem Baum steht:

    No designIQ modeler opens it yet. To work on it, ask Claude in the chat.

Sonst geschieht nichts: kein Wechsel, keine Nachricht im Gespräch, die Tafel bleibt offen. Klick auch auf "Order to cash overview": Unter dem Baum steht derselbe Satz.

A4. Tipp in das Feld "Filter by name or path" das Wort tea.

Erwartet nach einem Augenblick:

    ▾ strategie (1)
      Tea Shop [Wardley Map] Opens through Claude
    ▾ teams (1)
      Online shop — team topology [Team Topology] Opens through Claude

"Tea Shop" ist hervorgehoben, und unter dem Baum steht:

    Choosing it asks Claude in the chat to open it in its own designIQ modeler.

Drück jetzt nicht Enter: Das würde "Tea Shop" an Claude übergeben, das kommt erst in G1. Lösch das Wort wieder (Cmd+A, dann die Löschtaste). Der Baum steht wieder wie zuletzt in A2.

**Entscheidend:** In A3 und A4 kommt keine Nachricht im Gespräch an, und Desktop fragt nichts.

## B Die Kennung des Modelers und modeler_state

B1. In derselben Tafel ist subprocesses offen (ist die Tafel zu, öffne sie über Menü > "Open…" und klick auf subprocesses). Klick auf "Invoice Handling".

Erwartet: Der Modeler wechselt an Ort und Stelle zu invoice-handling, ohne Nachricht im Gespräch und ohne Frage. Oben links steht jetzt invoice-handling, und unter dem Menüknopf erscheint eine neue Zeile mit einem kleinen Pfeil:

    Claude opened order-to-cash.bpmn here

Zeig mit der Maus darauf: Der Tooltip lautet "Open processes/order-to-cash.bpmn". Klick noch nicht darauf, das kommt in C4. Der Modeler meldet Claude den Wechsel außerdem in einer Notiz, die du nicht siehst und die Claude laut #826 nicht erreicht:

    The user opened `processes/subprocesses/invoice-handling.bpmn` in the designIQ modeler, in the folder `/Users/deinname/designiq-p5`.

B2. **Prompt (wörtlich in Claude)**

    Welches Modell zeigt der Modeler gerade?

Erwartet: Claude ruft von selbst modeler_state mit deiner Kennung aus A1 auf (im Tool-Verlauf steht sie unter ids). Der Prompt nennt das Tool absichtlich nicht: Die letzte Zeile des Ergebnisses von open_modeler hält Claude dazu an. Das Ergebnis:

    mdl-XXXXXXXXXX (BPMN 2.0) shows processes/subprocesses/invoice-handling.bpmn; it was opened with processes/order-to-cash.bpmn, and the user opened the other model since. Shown since just now. Folder: /Users/deinname/designiq-p5
    Read a model with get_outline, passing its path and, as root, the folder its line names; never read or print a model file yourself.

Statt "just now" steht bei dir vielleicht "1 min ago" oder mehr. Ruft Claude modeler_state ohne Kennung auf, beginnt das Ergebnis mit einer Kopfzeile:

    The designIQ modelers whose model changed most recently on this computer, newest first, from any conversation (ask about this conversation's own by their ids):
    mdl-XXXXXXXXXX (BPMN 2.0) shows processes/subprocesses/invoice-handling.bpmn; it was opened with processes/order-to-cash.bpmn, and the user opened the other model since. Shown since just now. Folder: /Users/deinname/designiq-p5

Notiere, ob Claude die Kennung mitgab und was Claude dir antwortet. Antwortet Claude, ohne modeler_state aufzurufen, notiere die Antwort und schick: "Frag modeler_state mit der Kennung aus dem Ergebnis von open_modeler."

**Entscheidend:** modeler_state nennt invoice-handling als das Modell, das der Modeler zeigt, und order-to-cash als das, mit dem er geöffnet wurde. Nur so erfährt Claude vom Wechsel: Die Notiz aus B1 kommt nicht an. Das Ergebnis stammt aus der Datei, die der Modeler geschrieben hat (laut Berichten über den anderen Server-Prozess). Nennt modeler_state order-to-cash, hat der Modeler seinen Wechsel nicht dort abgelegt, wo der Prozess für Claudes Aufrufe liest. Kennt es die Kennung nicht ("is not known on this computer"), fehlt dort die Datei aus A1, oder sie ist nicht lesbar: Der Prozess für Claudes Aufrufe hat sie in A1 selbst geschrieben, sonst hätte das Ergebnis keine Kennung genannt. Führ dann im Terminal `command ls -la ~/Library/"Application Support"/designIQ/modelers` aus und schick mir die Ausgabe.

## C Nach dem Neuladen

Die Kernfrage an Desktop: Bekommt ein Modeler nach dem Neuladen das alte Ergebnis von open_modeler mit seiner Kennung, und zeigt er dann wieder invoice-handling? Drei Wege, jeder mit demselben Erwarteten. Schau jedes Mal: Welches Modell zeigt der Modeler oben links? Steht die Zeile "Claude opened … here" darunter? Wie lange stand "Starting the modeler…"? Steht im Tool-Verlauf ein neuer Aufruf von open_modeler, den Claude nicht selbst gemacht hat? Wo erscheint der Modeler jetzt (Seitenbereich oder Gespräch)? Klick in C1 bis C3 nicht auf die Zeile.

Vorher zeigt der Block, welche Dateien von Modelern jetzt da sind. In C3 vergleichst du damit.

**Terminal**

    command ls -1 ~/Library/"Application Support"/designIQ/modelers

Erwartet:

    mdl-XXXXXXXXXX.json

Eine Datei je Aufruf von open_modeler, hier eine mit deiner Kennung aus A1. Rief Claude open_modeler in A1 mehrmals auf, stehen hier mehrere; dann gilt die mit deiner zuletzt notierten Kennung.

C1. Neu laden. Öffne zuerst im Modeler Menü > "Open…" und lass die Tafel offen, ohne darin etwas anzuklicken: Ein Modeler, den Desktop neu lädt, beginnt mit geschlossener Tafel. Schau dann in den Menüs von Claude Desktop (View oder Ansicht, auch Developer, falls es das gibt), welcher Eintrag das Kürzel ⌘R trägt, und notiere seinen Namen. Heißt er Reload (Neu laden) oder ähnlich, klick einmal ins Gespräch und drück Cmd+R. Trägt ein anderer Eintrag das Kürzel, nimm stattdessen den Menüeintrag Reload, falls es einen gibt. Gibt es keinen, notiere das, lass C1 weg und mach mit C2 weiter. Warte, bis der Chat wieder steht, und such den Modeler. Ist sein Platz leer, warte 10 Sekunden.

Erwartet: Der Modeler zeigt vielleicht einen Augenblick "Starting the modeler…", dann wieder invoice-handling, mit der Zeile darunter:

"Claude opened order-to-cash.bpmn here"

Die Tafel "Open a model" ist zu.

**Entscheidend:** invoice-handling mit dieser Zeile, bei geschlossener Tafel, heißt: Desktop hat den Modeler neu geladen und ihm das Ergebnis mit der Kennung wiedergegeben, und der Modeler hat aus seiner Datei geholt, was er zuletzt zeigte. Ist die Tafel noch offen, hat Desktop den Modeler gar nicht neu geladen: Notiere das, dann sagt C1 nichts über das Wiedergeben. Zeigt der Modeler etwas anderes, mach einen Screenshot. Was das andere heißt, laut Code und in der VM nachgestellt:
- order-to-cash ohne die Zeile: Desktop hat das Tool neu aufgerufen (dann kommt in C3 eine Datei dazu). Oder Desktop hat dem Modeler das Ergebnis ohne die Kennung wiedergegeben, oder der Modeler bekam auf seine Kennung binnen 5 Sekunden keine Antwort (dann stand "Starting the modeler…" etwa so lange) oder einen Fehler. In diesen Fällen liest der Modeler das Modell genau aus dem Ordner, den das Ergebnis in seiner Zeile "Folder:" nennt, ob Claudes Aufruf in A1 einen root mitgab oder nicht (in der VM beides nachgestellt). Oder Desktop hat dem Modeler gar kein Ergebnis wiedergegeben, und Claudes Aufruf in A1 hatte einen root: Dann stand "Starting the modeler…" ebenfalls etwa 5 Sekunden, der Modeler liest aus dem Ordner dieses root, und deine Datei nennt in C3 weiter invoice-handling. In der VM nachgestellt, ohne root wie in A1: Ohne die Kennung zeigte der Modeler gleich order-to-cash; kam die Antwort auf die Kennung erst nach 6 Sekunden, stand 5 Sekunden lang "Starting the modeler…" und danach order-to-cash; kam statt der Antwort ein Fehler, zeigte er gleich order-to-cash. Mit root und ganz ohne Ergebnis stand 5 Sekunden lang "Starting the modeler…" und danach order-to-cash. Jedes Mal stand keine Zeile darunter, und jedes Mal las der Modeler das Modell aus /Users/deinname/designiq-p5.
- Eine Karte "Could not load order-to-cash" mit der Zeile "designIQ did not return the model. Its reason is below; try again, or ask the assistant to open it again.", darunter ein Grund, der mit "No designIQ content repository found (no folder with a designiq.yml)." beginnt und danach die Suche und deine zuletzt benutzten Ordner aufzählt, und darunter der Knopf "Try again": Desktop hat dem Modeler kein Ergebnis wiedergegeben oder eines ohne Text, und Claudes Aufruf in A1 gab keinen root mit. Dann nennt dem Modeler nichts den Ordner, und sein Prozess weiß nicht, welcher deiner zuletzt benutzten Ordner gemeint ist (etwa ~/designiq-p3 aus Teil 6 oder ~/designiq-p5). In der VM nachgestellt: Ganz ohne Ergebnis stand vorher 5 Sekunden lang "Starting the modeler…", mit einem Ergebnis ohne Inhalt kam die Karte gleich. Kommt das Ergebnis doch noch, aber erst mehr als 5 Sekunden nach der Eingabe des Tools, steht die Karte nur bis dahin: Danach zeigt der Modeler, was er gezeigt hätte, wäre das Ergebnis gleich gekommen. In der VM nachgestellt mit dem Ergebnis nach 7 Sekunden und einem Fehler statt der Antwort auf die Kennung: 5 Sekunden lang "Starting the modeler…", dann diese Karte, danach order-to-cash ohne die Zeile, gelesen aus /Users/deinname/designiq-p5.
- Dieselbe Karte "Could not load order-to-cash", aber mit dem Grund "The folder /Users/deinname/designiq-p5 this model was opened in holds no designiq.yml any more; open the model again." (nach einem Umbenennen oder Verschieben steht dort statt "holds no designiq.yml any more" "does not exist any more (renamed, moved or unmounted)"): Der Ordner, den das Ergebnis in seiner Zeile "Folder:" nennt, hat keine designiq.yml mehr oder ist nicht mehr da, und der Modeler liest aus keinem anderen Ordner, auch nicht aus einem darüber mit eigener designiq.yml. Da ~/designiq-p5 in diesem Test bleibt, wo er ist, sollte das bei dir nicht vorkommen. In der VM nachgestellt an einer Kopie von ~/designiq-p5 in einem solchen Ordner, der Pfad hier zu dem deines Testordners umgeschrieben.
- Eine Karte "No model received" mit der Zeile "Your chat client did not tell this widget which model to open. Ask the assistant to open the model again.", nachdem etwa 8 Sekunden lang "Starting the modeler…" stand: Desktop hat dem Modeler weder die Eingabe des Tools noch ein Ergebnis mit der Kennung wiedergegeben. In der VM nachgestellt ohne beides.
- Ein leerer Platz oder ein anderer Fehler: Dafür kenne ich keinen Grund.

Was nach C3 in jedem dieser Fälle zu tun ist, steht vor C4.

C2. Den Chat wechseln. Öffne im Modeler wieder Menü > "Open…" und lass die Tafel offen; ist sie nach C1 noch offen, lass sie so. Ist kein Modeler da, oder zeigt er eine Karte statt eines Modells, mach C2 und C3 trotzdem, ohne die Tafel, und notiere bei jedem, was erscheint; was danach zu tun ist, steht vor C4. Klick dann links auf New chat (Neuer Chat), schick dort nichts und warte 10 Sekunden. Öffne dann den Test-Chat wieder über die Liste der Chats links.

Erwartet: wie in C1, invoice-handling mit der Zeile "Claude opened order-to-cash.bpmn here", die Tafel zu. Ist sie noch offen, hat Desktop den Modeler beim Wechsel behalten: Notiere das, dann sagt C2 nichts über das Wiedergeben.

C3. Neu starten: Beende Claude Desktop mit Cmd+Q, starte es wieder und öffne den Test-Chat über die Liste links.

Erwartet: wie in C1, invoice-handling mit der Zeile "Claude opened order-to-cash.bpmn here". Laufen danach neue Server-Prozesse (der letzte Block in C3 zeigt es), kann, was der Modeler zeigt, nur aus der Datei kommen.

Dann die Datei selbst. Der Block zeigt den Ordner der Modeler und den Inhalt jeder Datei darin.

**Terminal**

    d=~/Library/"Application Support"/designIQ/modelers
    command ls -1 "$d"
    command cat "$d"/mdl-*.json

Erwartet:

    mdl-XXXXXXXXXX.json
    {
      "version": 1,
      "modeler": "mdl-XXXXXXXXXX",
      "root": "/Users/deinname/designiq-p5",
      "notation": "bpmn",
      "opened": "processes/order-to-cash.bpmn",
      "openedAt": "2026-12-12T13:03:04.217Z",
      "shows": "processes/subprocesses/invoice-handling.bpmn",
      "reportedAt": "2026-12-12T13:03:15.964Z",
      "back": [
        "processes/order-to-cash.bpmn"
      ],
      "visits": [
        {
          "path": "processes/subprocesses/invoice-handling.bpmn",
          "at": "2026-12-12T13:03:15.964Z"
        },
        {
          "path": "processes/order-to-cash.bpmn",
          "at": "2026-12-12T13:03:05.250Z"
        }
      ]
    }

opened ist das Modell, das Claude geöffnet hat, shows das, was der Modeler zeigt, back die Modelle, zu denen Back zurückgeht, visits die, die er zeigte, mit Zeiten in UTC. Pfade und Zeiten, kein Inhalt eines Modells: Schick mir die Ausgabe ruhig.

**Entscheidend:** dieselben Dateien wie im Block vor C1, und die mit deiner Kennung nennt unter shows invoice-handling. Jedes Öffnen schreibt eine Datei: Kam eine dazu, hat Desktop open_modeler beim Neuladen, beim Wechsel oder beim Neustart neu aufgerufen. Kam keine dazu, nennt deine Datei aber order-to-cash und ist back leer, bekam der Modeler auf seine Kennung binnen 5 Sekunden keine Antwort oder einen Fehler (siehe C1).

**Prompt (wörtlich in Claude)**

    Welches Modell zeigt der Modeler gerade? Frag modeler_state.

Erwartet: modeler_state mit deiner Kennung, das Ergebnis

    mdl-XXXXXXXXXX (BPMN 2.0) shows processes/subprocesses/invoice-handling.bpmn; it was opened with processes/order-to-cash.bpmn, and the user opened the other model since. Shown since just now. Folder: /Users/deinname/designiq-p5
    Read a model with get_outline, passing its path and, as root, the folder its line names; never read or print a model file yourself.

Antwortet Claude, ohne modeler_state aufzurufen, schick: "Frag modeler_state mit der Kennung aus dem Ergebnis von open_modeler." Die Zeit nach "Shown since" zählt bei dir ab B1: Neuladen, Wechsel und Neustart ändern sie nicht, denn der Modeler zeigt dasselbe Modell wie vorher. Hat Desktop open_modeler beim Neuladen neu aufgerufen, nennt die Zeile vor "Folder:" zusätzlich den neuen Modeler, in der VM nachgestellt so:

    Since then, mdl-WWWWWWWWWW was opened with the same model in the same folder (just now) and shows processes/order-to-cash.bpmn: if a chat reload opened it in this one's place, the user sees that, so ask the user which model they see.

**Entscheidend:** Nach dem Neustart weiß kein Server-Prozess den Modeler mehr aus dem Speicher, sofern Desktop sie neu gestartet hat (der letzte Block in C3 zeigt es). Die Antwort kommt dann aus der Datei.

Nach dem Neustart kennt der Prozess für Claudes Aufrufe auch den Ordner aus I3 nicht mehr, und designIQ kennt mindestens zwei zuletzt benutzte Ordner, ~/designiq-p3 aus Teil 6 und ~/designiq-p5. Öffnet Claude in G ein Modell ohne root, muss es dich dann fragen, welcher gemeint ist (in der VM nachgestellt). Schick darum noch einmal den Prompt aus I3:

**Prompt (wörtlich in Claude)**

    Nutze mit use_folder von Miragon Design den Ordner ~/designiq-p5.

Erwartet: dasselbe Ergebnis wie in I3.

Zum Schluss von C3 listet der Block die Server-Prozesse von Miragon Design auf.

**Terminal**

    ps -axww -o pid,lstart,command | grep '[s]erver/index.js --kind mcpb'

Erwartet: eine Zeile je Server-Prozess, mit Prozessnummer, Startzeit und dem Pfad der Erweiterung, am Ende "--kind mcpb". Das ww sorgt dafür, dass ps die Zeilen nicht auf die Breite des Fensters kürzt; ohne es fände grep auf dem Mac vielleicht keine. Eine Zeile mit designiq-local-p3 im Pfad gehört nicht dazu: Das ist der Server, den ChatGPT Desktop aus Teil 6 startet, wenn es läuft und miragon-design dort noch eingeschaltet ist. Zähl sie nicht mit und notiere sie. Laut Berichten sind es zwei, in der VM waren es zwei. Notiere, wie viele Zeilen es sind. Jede Startzeit muss nach deinem Neustart liegen; liegt eine davor, lief dieser Prozess über den Neustart weiter: Notiere das.

Zeigt der Modeler jetzt, nach C3, nicht invoice-handling mit der Zeile, schreib es auf und mach trotzdem weiter. Damit C4 bis F gehen, öffne im Modeler Menü > "Open…" > subprocesses > "Invoice Handling": Die Zeile erscheint wie in B1. Zeigt er eine Karte statt eines Modells, oder erscheint gar keiner, schick zuerst "Öffne processes/order-to-cash.bpmn im Modeler." und mach es dann im neuen Modeler so. Am Schluss steht dann eine Datei mehr.

C4. Klick jetzt auf die Zeile "Claude opened order-to-cash.bpmn here".

Erwartet: Der Modeler wechselt an Ort und Stelle zu order-to-cash, ohne Nachricht und ohne Frage. Oben links steht order-to-cash, und die Zeile darunter ist weg.

## D Back

D1. Klick auf das Menü.

Erwartet: Unter dem Kopf des Menüs (Name, Notation, Ordner und Pfad des Modells) als erste Einträge:

    Open…
    New process…
    Back to invoice-handling

Neu ist der dritte. Zeig mit der Maus darauf: Der Tooltip nennt den Pfad, "processes/subprocesses/invoice-handling.bpmn". Klick auf "Back to invoice-handling".

Erwartet: Der Modeler wechselt zu invoice-handling, und die Zeile "Claude opened order-to-cash.bpmn here" steht wieder unter dem Menüknopf.

D2. Klick noch einmal auf das Menü.

Erwartet als dritten Eintrag, ausgegraut, "Back" mit dem grauen Zusatz "No earlier model in this modeler".

Back geht zurück wie ein Browser, aber ohne Vorwärts, und jedes Modell steht nur einmal in seiner Liste, nie das gerade offene. Als C4 order-to-cash öffnete, kam invoice-handling in die Liste, und order-to-cash fiel heraus, weil es nun offen war. D1 hat invoice-handling wieder herausgenommen. Darum ist die Liste jetzt leer. Lass das Menü offen für E1.

**Entscheidend:** Back führt in D1 zu invoice-handling, und in D2 gibt es kein Zurück mehr.

## E Die Ordner im Pfad des Menüs

E1. Im Kopf des offenen Menüs steht als letzte Zeile der Pfad "processes/subprocesses/invoice-handling.bpmn". Die Ordner darin sind Links (blau): "processes" und "subprocesses". Zeig mit der Maus auf subprocesses: Der Tooltip lautet "Show the folder processes/subprocesses". Klick darauf.

Erwartet: Das Menü geht zu, und Open… öffnet sich an diesem Ordner: subprocesses offen und hervorgehoben, darüber die Gruppe Recent (dazu F1):

    ▾ Recent (1)
      Acme Commerce [process]
    ▸ domaenen (2)
    ▸ notizen (1)
    ▸ strategie (2)
    ▾ subprocesses (1)
      Invoice Handling [process] Open now
    ▸ teams (1)
    Credit limit check [decision] Opens through Claude
    Acme Commerce [process]
    Order to Cash [Event Storming board] Opens through Claude
    Order to cash overview [board] No modeler yet

Der Cursor steht im Feld "Filter by name or path". Drück Escape: Die Tafel geht zu, der Modeler zeigt weiter invoice-handling.

**Entscheidend:** Der Klick auf den Ordner öffnet die Tafel an diesem Ordner, nicht an der obersten Ebene.

## F Recent

F1. Menü > "Open…".

Erwartet: Ganz oben die Gruppe Recent mit den Modellen, die Modeler in diesem Ordner auf diesem Mac zuletzt gezeigt haben, das neueste zuerst, ohne das Modell, das gerade offen ist. Ihr erstes Modell ist hervorgehoben:

    ▾ Recent (1)
      Acme Commerce [process]
    ▸ domaenen (2)
    ▸ notizen (1)
    ▸ strategie (2)
    ▾ subprocesses (1)
      Invoice Handling [process] Open now
    ▸ teams (1)
    Credit limit check [decision] Opens through Claude
    Acme Commerce [process]
    Order to Cash [Event Storming board] Opens through Claude
    Order to cash overview [board] No modeler yet

Zeig mit der Maus auf "Recent": Der Tooltip lautet "Models shown recently in this folder on this computer". Drück Enter (der Cursor steht im Feld).

Erwartet: Der Modeler wechselt an Ort und Stelle zu order-to-cash, und die Zeile unter dem Menüknopf ist weg.

**Entscheidend:** Recent steht oben, sein erstes Modell ist hervorgehoben, und Enter öffnet es.

## G Übergaben an Claude und wie oft Desktop fragt

Jetzt öffnest du Modelle anderer Notationen. Jedes Mal schickt der Modeler eine Nachricht in deinem Namen, und Claude öffnet daraufhin den passenden Modeler. Zähl, wie oft Desktop fragt, ob die Nachricht gesendet werden darf. Notiere für jeden Schritt von G1 bis G5: ob Desktop fragte, wo die Frage erschien, welche Knöpfe sie anbot (wörtlich), und ob die Nachricht im Gespräch ankam. Erlaube jede Nachricht nur dieses eine Mal, bis G4 etwas anderes sagt. Mach jeden Schritt im Modeler, der zuletzt erschienen ist: Open… zeigt in jedem Modeler dieselben Modelle.

Desktop kann dabei zwei verschiedene Fragen stellen: ob die Nachricht des Modelers gesendet werden darf (die zählst du) und danach vielleicht, ob Claude ein Tool wie open_wardley_modeler benutzen darf (die zählst du nicht mit; erlaube sie wie in "So liest du die Schritte" und notiere sie getrennt).

Kommt etwa 20 Sekunden nach dem Klick weder eine Frage von Desktop noch die Nachricht im Gespräch: Such die Frage, auch hinter dem Seitenbereich, und notiere, was der Modeler zeigt. Er wartet bis zu 10 Minuten auf Desktops Antwort. Schick dann selbst eine Nachricht mit dem Pfad des Modells, etwa "Öffne processes/strategie/tea.owm im Modeler.", und mach im Modeler weiter, den Claude daraufhin öffnet. Die Übergabe zählt dann als nicht angekommen. Erscheint auch kein neuer Modeler, mach im zuletzt erschienenen weiter; Recent sieht dann anders aus als hier.

Fragt Claude, welcher Ordner gemeint ist, nenn ~/designiq-p5, nie ~/designiq-p3, und notiere die Frage.

G1. Im BPMN-Modeler (oben links steht order-to-cash): Menü > "Open…". Recent zeigt jetzt das Modell davor, mit seinem Ordner grau hinter dem Namen:

    ▾ Recent (1)
      Invoice Handling  subprocesses [process]

Öffne strategie und klick auf "Tea Shop".

Erwartet: Die Tafel geht zu, der Modeler schickt die Nachricht, und unten in der Mitte erscheint, sobald Desktop sie angenommen hat (fragt Desktop vorher, vermutlich erst nach deinem Ja):

    Asked Claude to open tea.owm
    It opens in its own designIQ modeler. Your chat client may ask you to approve the message first.

Im Gespräch steht danach eine Nachricht von dir (der Pfad vielleicht in Code-Schrift statt zwischen zwei Backticks, das ist derselbe Text):

    Open `processes/strategie/tea.owm` in its designIQ modeler.

Claude ruft daraufhin open_wardley_modeler auf, mit dem Ergebnis

    Opened processes/strategie/tea.owm (Wardley Map, 20 lines). The modeler shows beside the chat if this app renders MCP Apps. Over this connection (local-agent-mode-test), reports say Claude Desktop shows it in a new chat only after the user's next message, and in some unified Chat or Cowork sessions not at all. If the user sees no modeler, ask them to send any message and call this tool again then; if it still does not show, say so and suggest the Code tab or an incognito chat; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p5
    Modeler id: mdl-YYYYYYYYYY. The user can open other models in this modeler, so before you work on the model they have open, call modeler_state with this id.

Notiere, wo der Wardley-Modeler erscheint: Ersetzt er den BPMN-Modeler im Seitenbereich, oder stehen beide da?

G2. Im Wardley-Modeler (oben links steht tea): Menü > "Open…".

Erwartet: Recent zeigt die beiden Modelle des BPMN-Modelers, jetzt mit "Opens through Claude", weil dieser Modeler sie nicht selbst öffnet:

    ▾ Recent (2)
      Acme Commerce [process] Opens through Claude
      Invoice Handling  subprocesses [process] Opens through Claude
    ▸ domaenen (2)
    ▸ notizen (1)
    ▾ strategie (2)
      Porter Value Chain [Value Chain] Opens through Claude
      Tea Shop [Wardley Map] Open now
    ▸ subprocesses (1)
    ▸ teams (1)
    Credit limit check [decision] Opens through Claude
    Acme Commerce [process] Opens through Claude
    Order to Cash [Event Storming board] Opens through Claude
    Order to cash overview [board] No modeler yet

**Entscheidend:** Recent nennt auch Modelle, die ein anderer Modeler zeigte: Es liest die Dateien aller Modeler dieses Ordners. Mach einen Screenshot der Tafel.

strategie ist hier schon offen, weil tea.owm darin liegt. Klick auf "Porter Value Chain". Erwartet wie in G1 der Hinweis, im Gespräch

    Open `processes/strategie/porter.vc.json` in its designIQ modeler.

und open_value_chain_modeler mit dem Ergebnis

    Opened processes/strategie/porter.vc.json (Value Chain, 219 lines). The modeler shows beside the chat if this app renders MCP Apps. Over this connection (local-agent-mode-test), reports say Claude Desktop shows it in a new chat only after the user's next message, and in some unified Chat or Cowork sessions not at all. If the user sees no modeler, ask them to send any message and call this tool again then; if it still does not show, say so and suggest the Code tab or an incognito chat; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p5
    Modeler id: mdl-ZZZZZZZZZZ. The user can open other models in this modeler, so before you work on the model they have open, call modeler_state with this id.

G3. Eine Frage, die lange wartet (wahlweise, etwa 3 Minuten). Im Value-Chain-Modeler: Menü > "Open…", öffne teams und klick auf "Online shop — team topology". Fragt Desktop, ob die Nachricht gesendet werden darf: Warte mit der Antwort mindestens 75 Sekunden (auf die Uhr schauen) und erlaube sie dann nur dieses eine Mal.

Erwartet, solange Desktop die Frage offen hält: Der Modeler wartet bis zu 10 Minuten auf Desktops Antwort. Anders als in Teil 6 (O7, dort "Could not ask the assistant") erscheint nach 60 Sekunden kein roter Hinweis. Erst nach deinem Ja steht unten in der Mitte:

    Asked Claude to open sample.tt
    It opens in its own designIQ modeler. Your chat client may ask you to approve the message first.

In der VM, wo die Antwort 75 Sekunden zurückgehalten wurde, kam bis Sekunde 62 kein Hinweis, und dieser erschien 75 Sekunden nach dem Klick. Danach kommt die Nachricht im Gespräch an, und Claude ruft open_team_topology_modeler auf. Notiere, ob nach 60 Sekunden doch ein Hinweis kam. Fragt Desktop nicht, entfällt das Warten: Notiere das, die Übergabe zählt trotzdem mit.

G4. Für immer erlauben. Im zuletzt erschienenen Modeler: Menü > "Open…", öffne domaenen und klick auf "Conference event planner — context map". Fragt Desktop, ob die Nachricht gesendet werden darf, und bietet es dabei an, solche Nachrichten immer zu erlauben ("Always allow" oder ähnlich): Wähl das, bei dieser Frage, nicht bei einer Frage nach einem Tool. Bietet es das nicht an, erlaube die Nachricht nur dieses eine Mal und notiere, welche Knöpfe es gab. Claude ruft daraufhin open_context_map_modeler auf.

G5. Im zuletzt erschienenen Modeler (dem Context-Map-Modeler): Menü > "Open…". domaenen ist hier schon offen. Klick auf "Order Checkout". Claude ruft daraufhin open_event_storming_modeler auf.

**Entscheidend:** Fragt Desktop in G5 noch einmal, obwohl du in G4 "immer erlauben" gewählt hast? Und über alles: Bei wie vielen der vier oder fünf Übergaben fragte Desktop? Kam jede Nachricht im Gespräch an, und rief Claude jedes Mal das passende open_*-Tool mit genau diesem Pfad auf, ohne nachzufragen?

Wie du "immer erlauben" wieder zurücknimmst, weiß ich nicht. Such in den Einstellungen danach (etwa unter Erweiterungen > Miragon Design) und notiere, ob und wo du es findest.

Zum Schluss der Ordner: Der Block zeigt, was sich im Testordner geändert hat, und zählt die Dateien der Modeler.

**Terminal**

    cd ~/designiq-p5
    git status --short
    git add -A && git diff --cached --quiet && echo "nichts geändert" || git commit -qm "Teil 7"
    git log --oneline | head -1
    command ls ~/Library/"Application Support"/designIQ/modelers | grep -c '^mdl-'

Erwartet:

    nichts geändert
    99f3c81 start
    6

Keiner der Schritte ändert ein Modell, darum steht dort "nichts geändert" und als letzter Commit "start". Steht dort eine Datei, hat ein Modeler gespeichert, ohne dass du etwas geändert hast: Schick mir dann die Ausgabe von `git show --stat HEAD`. Die Zahl in der letzten Zeile ist die der Dateien von Modelern, eine je Aufruf eines open_*-Tools: in A1 (meist einer) und in G1 bis G5. Hast du G3 weggelassen, ist es eine weniger. Steht dort mehr, lief ein open_*-Tool öfter, als diese Anleitung es verlangt: weil Desktop es beim Neuladen neu aufrief (dann kam schon in C3 eine Datei dazu), weil du nach C3 selbst order-to-cash öffnen ließest, weil eine Übergabe aus G, für die du selbst eine Nachricht geschickt hast, doch noch ankam (der Modeler wartet bis zu 10 Minuten auf sie), oder weil Claude es wiederholte (das steht im Verlauf).

## H Wahlweise: eine Frage, die länger als 10 Minuten wartet

Etwa 12 Minuten. H geht nur, wenn Desktop noch fragt. Fragte Desktop schon in G1 bis G5 nie, lass H weg und notiere das. Hast du in G4 "immer erlauben" gewählt, und Desktop fragte in G5 nicht mehr: Nimm es zuerst zurück, falls du nach G5 gefunden hast, wie (dann prüft H zugleich, ob das Zurücknehmen wirkt). Sonst lass H weg und notiere das. H kommt nach dem Terminal-Block oben, weil es vielleicht noch einen Modeler öffnet.

Damit der Mac in den 11 Minuten nicht einschläft (dann bliebe die Uhr des Modelers stehen, und der Hinweis käme später): Lass das Netzteil angeschlossen und führ im Terminal `caffeinate -di -t 780` aus. Das hält Bildschirm und Mac 13 Minuten wach; Ctrl+C beendet es vorher. Wechsle dann zu Claude Desktop und lass sein Fenster sichtbar.

H1. Im zuletzt erschienenen Modeler: Menü > "Open…", öffne teams, falls es zu ist, und klick auf "Online shop — team topology". Fragt Desktop, ob die Nachricht gesendet werden darf: Antworte nicht, sondern warte 11 Minuten (auf die Uhr schauen) und schau ab Minute 9:50 auf den Modeler. Erlaube die Nachricht danach nur dieses eine Mal.

Erwartet, solange Desktop die Frage offen hält: Nach 10 Minuten gibt der Modeler das Warten auf, und unten in der Mitte erscheint ein roter Hinweis:

    Could not ask Claude
    Request timed out. Ask Claude to open processes/teams/sample.tt in its designIQ modeler.

In der VM, wo die Antwort 630 Sekunden zurückgehalten wurde, kam bis Sekunde 590 kein Hinweis, und dieser erschien 600 Sekunden nach dem Klick. Er bleibt nur 5 Sekunden stehen: Mach gleich einen Screenshot. Was Desktop danach mit deinem Ja macht, weiß niemand: Notiere, ob die Nachricht trotzdem im Gespräch ankommt und Claude den Team-Topology-Modeler öffnet.

**Entscheidend:** Vor Minute 10 erscheint kein Hinweis. Erscheint "Could not ask Claude" früher, hat Desktop die Frage selbst beendet: Notiere, nach wie vielen Sekunden.

Öffnet Claude danach einen Team-Topology-Modeler, zeigt der aus G3 dasselbe Modell. Wir nehmen an, dass die Modeler bei dir einander nicht sehen, wie in der VM (ungeprüft). Zeigt der Modeler aus G3 danach "This model is open in another modeler", stimmt das nicht: Notiere es mit Screenshot.

## Aufräumen

Nichts zu löschen. ~/designiq-p5 kannst du behalten. Die Dateien in ~/Library/Application Support/designIQ/modelers räumt designIQ selbst auf: Was 90 Tage lang unverändert bleibt, fällt beim nächsten Öffnen weg. Hat der zweite Block in Schritt 3 einen Ordner modelers.vor-teil-7-… angelegt, kannst du ihn später in den Papierkorb legen, ebenso ~/Downloads/designiq-teil-7. Miragon Design bleibt in Claude Desktop installiert. Hast du in G4 "immer erlauben" gewählt, bleibt das so, bis du es zurücknimmst.

## Was du mir schickst

An die VM-Sitzung, die dir diese Anleitung gegeben hat:
- Schritt 1: die Ausgabe von shasum und ls;
- I1: was vorher in der Liste stand, den Dialog wörtlich (Screenshot), was danach in der Liste stand, und ob du deinstallieren musstest;
- I2: die vier Zeilen, vor allem die dritte (Name, Version und Protokoll der Verbindung);
- Schritt 3: die Ausgaben beider Blöcke und die Ergebnisse von I3 und I4;
- A1: das Ergebnis von open_modeler, ob Claudes Aufruf einen root mitgab, wie oft Claude open_modeler aufrief, und wo der Modeler erschien;
- A2 bis A4: den Screenshot der Tafel, jede Abweichung bei den Schildern und den Sätzen unter dem Baum;
- B1: ob die Zeile unter dem Menüknopf erschien (Screenshot);
- B2: ob Claude modeler_state von selbst aufrief oder erst nach der Nachfrage, mit oder ohne Kennung, das Ergebnis und Claudes Antwort wörtlich;
- C: die Ausgabe des Blocks vor C1; für C1 bis C3 je, wie du neu geladen hast (Menüeintrag und Kürzel), ob die Tafel danach zu war, welches Modell der Modeler zeigte, ob die Zeile darunter stand, wie lange "Starting the modeler…" stand, ob ein neuer Aufruf von open_modeler im Verlauf stand und wo der Modeler erschien (Screenshot); in C3 die Ausgaben beider Terminal-Blöcke und die Ergebnisse von modeler_state und use_folder; ob du vor C4 Invoice Handling von Hand öffnen oder order-to-cash neu öffnen lassen musstest;
- C4, D1, D2: ob der Wechsel klappte, die Einträge des Menüs wörtlich;
- E1 und F1: was die Tafel zeigte (Screenshot) und ob Enter das Modell öffnete;
- G1 bis G5: für jeden Schritt, ob Desktop fragte, wo, mit welchen Knöpfen, ob die Nachricht ankam und welches Tool Claude mit welchem Pfad aufrief; ob Desktop außerdem nach einem Tool fragte (getrennt gezählt); ob Claude nach dem Ordner fragte; welche Übergabe nicht ankam und was du dann selbst geschickt hast; in G2 den Screenshot der Tafel mit Recent; in G3 nach wie vielen Sekunden welcher Hinweis kam; wo die neuen Modeler erschienen; ob G4 "immer erlauben" anbot und ob G5 trotzdem fragte; ob und wo du in den Einstellungen gefunden hast, wie man "immer erlauben" zurücknimmt (Screenshot);
- die Ausgabe des letzten Terminal-Blocks;
- H: ob du es machen konntest (und ob dafür "immer erlauben" zurückzunehmen war), ob caffeinate lief, nach wie vielen Sekunden welcher Hinweis kam (Screenshot), ob die Nachricht danach im Gespräch ankam, und ob der Modeler aus G3 danach "This model is open in another modeler" zeigte;
- jede Abweichung von "Erwartet", jede Fehlermeldung wörtlich und jeden Versuch von Claude, eigene Datei-Werkzeuge zu benutzen;
- die Versionen von Claude Desktop (Menü Claude > Über Claude) und macOS;
- falls etwas nicht klappt: das Log der Erweiterung aus ~/Library/Logs/Claude, die neueste Datei mit "Miragon Design" im Namen. Es enthält den Datenverkehr mit dem Server, auch Dateitext; schick es nur an die VM-Sitzung, nie in Claude.

### #561 bis #567 mergen oder nicht

Gemergt wird nach deinem Test, in dieser Reihenfolge: zuerst #546 (nach Teil 6), dann #561, #562, #563, #564, #565, #566 und #567, jeder nach dem davor. Einen PR hält auf, solange eines davon zutrifft:
- #561 (A): Ein Schild fehlt oder steht an der falschen Zeile, ein Satz unter dem Baum lautet anders, ein Klick auf "Kickoff" oder "Order to cash overview" wechselt das Modell oder schickt eine Nachricht, oder das Tippen in A4 schickt eine Nachricht oder lässt Desktop fragen.
- #562 (A1, C3): Das Ergebnis von open_modeler endet ohne die Zeile "Modeler id: …", oder es liegt keine Datei im Ordner modelers.
- #563 (B1, C): Die Zeile "Claude opened … here" fehlt nach dem Wechsel in B1 oder steht, während der Modeler order-to-cash zeigt; ein Klick darauf führt nicht zurück; oder der Modeler zeigt nach dem Neuladen einen Fehler oder ein drittes Modell. Die Karte "Could not load order-to-cash" mit dem Grund, der mit "No designIQ content repository found (no folder with a designiq.yml)." beginnt, und die Karte "No model received" aus C1 stehen unten unter "Offen zur Entscheidung". Die Karte "Could not load order-to-cash" mit dem Grund aus dem dritten Fall in C1 (der Ordner hat keine designiq.yml mehr oder ist nicht mehr da) hält #563 auf, solange ~/designiq-p5 da ist und seine designiq.yml hat.
- #564 (B2, C3): modeler_state nennt ein anderes Modell als der Modeler zeigt (in B2, und in C3, wenn der Modeler dort invoice-handling mit der Zeile zeigte), oder kennt die Kennung aus A1 nicht.
- #565 (D): Back fehlt im Menü, führt woandershin, oder ist in D2 nicht ausgegraut.
- #566 (F1, G2): Recent fehlt, nennt das offene Modell, zeigt in G2 die Modelle des BPMN-Modelers nicht, oder Enter öffnet in F1 ein anderes Modell.
- #567 (E1): Der Klick auf subprocesses öffnet die Tafel nicht an diesem Ordner.
- Alle (Schluss): git status zeigt eine Datei, die ein Modeler ohne dein Zutun gespeichert hat.

Offen zur Entscheidung, je nach deinem Befund:
- C1 bis C3: Zeigt der Modeler nach dem Neuladen order-to-cash ohne die Zeile, obwohl in C3 keine Datei dazukam und deine noch invoice-handling nennt, hat Desktop dem Modeler das Ergebnis ohne die Kennung wiedergegeben (oder gar keins, wenn Claudes Aufruf in A1 einen root mitgab). Ob das so war, zeigt erst das Log der Erweiterung: Schick es mir dann (siehe "Was du mir schickst"). Erst danach entscheiden wir, ob #563 so kommt.
- C1 bis C3: Zeigt der Modeler nach dem Neuladen die Karte "Could not load order-to-cash" mit dem Grund, der mit "No designIQ content repository found (no folder with a designiq.yml)." beginnt, und bleibt sie stehen, hat Desktop ihm kein Ergebnis wiedergegeben oder eines ohne Text, und Claudes Aufruf in A1 gab keinen root mit. Schick mir dann einen Screenshot der Karte und das Log. Dann entscheiden wir, ob #563 so kommt oder ob ein Modeler seinen Ordner auch ohne Ergebnis finden muss.
- C1 bis C3: Zeigt der Modeler nach dem Neuladen die Karte "No model received", hat Desktop ihm weder die Eingabe des Tools noch ein Ergebnis mit der Kennung wiedergegeben. Dann weiß kein Modeler, was er öffnen soll, auch einer ohne #563 nicht. Schick mir dann einen Screenshot der Karte und das Log. Dann entscheiden wir, ob #563 so kommt, obwohl er bei dir nichts wiederherstellen kann.
- C1 bis C3: Kam in C3 keine Datei dazu, nennt deine aber order-to-cash und ist back leer, bekam der Modeler auf seine Kennung binnen 5 Sekunden keine Antwort oder einen Fehler. Schick mir dann, wie lange "Starting the modeler…" stand, und das Log. Dann prüfe ich, ob die 5 Sekunden für Desktop reichen oder was den Fehler auslöste, bevor #563 kommt.
- C1 bis C3: Ruft Desktop open_modeler beim Neuladen neu auf (in C3 eine Datei mehr als vor C1, der Modeler zeigt order-to-cash ohne die Zeile, modeler_state nennt den neuen Modeler), merkt sich der Modeler nichts über ein Neuladen hinaus, und Back fängt nach dem Neuladen leer an. Das ist der vorgesehene Rückfall und kein Fehler der PRs. Dann entscheidest du, ob #562 bis #566 trotzdem kommen (modeler_state, Back und Recent helfen auch innerhalb eines Modelers), oder ob erst eine Kennung kommt, die ein neuer Aufruf wiederverwendet.
- B2: Ruft Claude modeler_state nicht von selbst auf, wenn du nach dem Modell im Modeler fragst, sondern erst nach der Nachfrage, ändere ich den Text, der Claude dazu anhält, bevor #564 kommt.
- G: Fragt Desktop bei jeder Übergabe, auch nach "immer erlauben", spricht das für einen gemeinsamen Modeler für alle Notationen, der ohne Nachricht wechselt. Fragt es nur einmal oder gar nicht, bleibt es bei einem Modeler je Notation.
- H: Erscheint "Could not ask Claude" vor Minute 10, beendet Desktop die Frage früher, als der Modeler wartet. Dann setze ich die Wartezeit auf Desktops Grenze, bevor #561 kommt. Kommt die Nachricht nach dem Hinweis trotzdem im Gespräch an, ändere ich den Hinweis so, dass er das sagt.
- G3: Erscheint nach 60 Sekunden doch "Could not ask Claude", hält Desktop die Frage nicht so lange offen, wie der Modeler wartet. Dann ändere ich den Hinweis, bevor #561 kommt.

Kein Grund zum Aufhalten, aber bitte notieren: der Wortlaut des Installationsdialogs; Desktop aktualisiert nicht von selbst; Cmd+R lädt den Chat nicht neu; die Karte "Could not load order-to-cash" steht nach dem Neuladen nur kurz, bevor ein Modell erscheint; ein Modeler erscheint nach dem Neuladen an einer anderen Stelle als vorher; ein neuer Modeler stapelt sich, statt den alten im Seitenbereich zu ersetzen.
