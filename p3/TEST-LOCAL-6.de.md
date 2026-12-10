# designIQ local, Teil 6: Open… über alle Notationen, der neue Name und ChatGPT Desktop

Sechster Test von designIQ local auf deinem Mac, mit dem aktuellen Claude Desktop und am Ende mit ChatGPT Desktop. Stand: 10. Dezember 2026, Build 8aa6c5e: main mit allen Änderungen unten. Die Version heißt 5.20.0, wie das Release. Dauer etwa 60 bis 90 Minuten, davon etwa 20 für ChatGPT Desktop.

Neu gegenüber dem Release 5.20.0 und noch auf keinem echten Mac geprüft:
- **Die Erweiterung heißt Miragon Design** ([#545 feat(local): the desktop extension is called Miragon Design](https://github.com/Miragon/design-iq/pull/545), gemergt), ihre Datei miragon-design.mcpb ([#552 feat(local): the desktop extension's file is miragon-design.mcpb](https://github.com/Miragon/design-iq/pull/552), gemergt). So steht sie in Einstellungen > Erweiterungen, so nennt Claude ihre Tools. Die Kennung bleibt design-iq-local, darum sollte die neue Datei die alte Erweiterung "designIQ local" ersetzen und nicht neben sie treten (I1).
- **Open… zeigt die Modelle aller Notationen** ([#546 feat(local): Open… lists the models of every notation as a folder tree](https://github.com/Miragon/design-iq/pull/546), Entwurf). Bisher listete "Open…" im Menü eines Modelers nur die Modelle seiner eigenen Notation. Jetzt zeigt es alle Modelle des Ordners als Baum: Ordner mit der Zahl ihrer Modelle, jedes Modell mit dem Symbol seiner Notation und seinem Namen. Ein Modell derselben Notation öffnet sich an Ort und Stelle wie bisher. Bei einer anderen Notation speichert der Modeler und bittet dann Claude mit einer Nachricht in deinem Namen, das Modell in seinem eigenen Modeler zu öffnen. Ob Claude Desktop eine solche Nachricht von einer lokalen Erweiterung annimmt, hat noch niemand gesehen. Das prüfen O4 bis O7.
- **Die Prüfung einer UNIQUE-Tabelle nennt Regeln, die zusammen greifen** ([#547 feat(decisions): the analysis names rules a UNIQUE table lets match together](https://github.com/Miragon/design-iq/pull/547), gemergt). Nach einer Änderung nennt die Antwort jedes Paar solcher Regeln mit einer Eingabe, bei der beide greifen (U1); validate warnt einmal je Paar, ohne Regeln und Eingabe (U2).
- **ChatGPT Desktop** (Abschnitt G): ein erster Versuch, dieselbe Erweiterung als lokalen Server in ChatGPT Desktop einzutragen. Dafür gibt es keinen eigenen Code. Der Abschnitt klärt, was dort heute schon geht.

Nicht in diesem Teil: das Plugin und Claude Code; was dieser Build gegenüber Teil 5 und 5c nicht ändert; der Live Host; Windows. Ob die Modeler im Seitenbereich erscheinen, prüft Teil 5c (C3). Hier zählt der Seitenbereich nur, wo Open… ihn betrifft (O4).

## So liest du die Schritte

- Ein Block mit der Überschrift **Prompt (wörtlich in Claude)** kommt genau so in das Eingabefeld von Claude, einer mit **Prompt (wörtlich in ChatGPT)** genau so in ChatGPT.
- Ein Block mit der Überschrift **Terminal** führst du selbst im Programm Terminal aus, nie in Claude oder ChatGPT. Alle Blöcke gehören in dasselbe Terminal-Fenster.
- Wo /Users/deinname steht, setz deinen Pfad ein.
- Mach die Schritte in dieser Reihenfolge, I1 bis U3 in Claude Desktop in einem Chat. Wird der Chat zu langsam, starte einen neuen Chat ohne Ordner und schick dort zuerst den Prompt aus I3 noch einmal. Abschnitt G kommt zuletzt, in ChatGPT Desktop.
- Jeder Schritt hat eine Kennung (I1, O4 und so weiter). Nenn sie, wenn du mir etwas schickst.
- Fragt Claude, ob es ein Tool benutzen darf: Erlaube nur Tools von "Miragon Design". Lehne alles andere ab und notiere, dass Claude es versucht hat. Nach dem Neuinstallieren fragt Desktop vielleicht wieder.
- "Erwartet" nennt, was Terminal, Tools oder Modeler zeigen. Antworten der Tools stehen im aufgeklappten Tool-Verlauf. Claudes Antwort im Chat formuliert Claude selbst, sie weicht jedes Mal ab.
- Was unter "Erwartet" eingerückt steht, kam aus einem Lauf genau dieses Builds in der VM: die Terminal-Blöcke dieser Anleitung unter zsh, mit den Downloads von GitHub, die Prompts als die Tool-Aufrufe, die Claude daraus macht, an den Server aus der .mcpb, die Modeler in einem Browser ohne Fenster. Der Pfad des Testordners ist darin zu /Users/deinname umgeschrieben. Bei dir weichen Datum, Uhrzeit, Besitzer, Prozessnummern und die Kennungen der Commits ab, alles andere sollte genau so dastehen.
- **Entscheidend:** markiert die Stellen, auf die es in diesem Test ankommt. Dort genau hinschauen und notieren. Welche davon #546 aufhalten, steht am Ende unter "#546 mergen oder nicht".
- Ein Hinweis des Modelers erscheint unten in der Mitte des Modelers und bleibt nur knapp 3 Sekunden stehen, ein roter 5. Zeigst du mit der Maus darauf, bleibt er, bis du wegzeigst. Mach gleich einen Screenshot.
- Es gibt keinen Prüfstein. Screenshots kannst du ohne Vorsicht machen und an die VM-Sitzung schicken.

## 1. Dateien holen

Nur die Erweiterung und ihre Prüfsumme, vom Branch spike/local-plugin, Ordner p3: miragon-design.mcpb, 5.353.383 Bytes, SHA-256 7be7768b9a781d88b09b36573ba16544cae8c167258121eae0f543341445f1c6. Die Datei heißt jetzt wie die Erweiterung in Claude Desktop, bisher design-iq-local.mcpb. Lade die Datei mit dem Terminal, nicht mit Safari, in einen eigenen Ordner.

**Terminal**

    mkdir -p ~/Downloads/designiq-teil-6 && cd ~/Downloads/designiq-teil-6
    u=https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/p3
    curl -fsSL -o miragon-design.mcpb $u/miragon-design.mcpb
    curl -fsSL -o miragon-design.mcpb.sha256 $u/miragon-design.mcpb.sha256
    shasum -a 256 -c miragon-design.mcpb.sha256
    shasum -a 256 miragon-design.mcpb
    ls -l miragon-design.mcpb

Erwartet:

    miragon-design.mcpb: OK
    7be7768b9a781d88b09b36573ba16544cae8c167258121eae0f543341445f1c6  miragon-design.mcpb
    -rw-r--r-- 1 dev dev 5353383 Dec 10 14:04 miragon-design.mcpb

Die Prüfsumme in der zweiten Zeile muss genau die von oben sein. Steht dort etwas anderes, installiere nichts und sag mir Bescheid.

## 2. Installieren

### 2.1 Über die vorhandene Erweiterung

Du öffnest die neue Datei, während die alte installiert ist. Deinstalliere vorher nichts: Genau das prüft I1.

I1. Installieren.
1. Öffne Einstellungen > Erweiterungen (Settings > Extensions) und notiere, was dort steht: bei "designIQ local" Version und an oder aus, und ob es schon einen Eintrag "Miragon Design" gibt. Filesystem, Desktop Commander und alles andere, was lokale Dateien lesen kann, bleiben aus.
2. Terminal: `open ~/Downloads/designiq-teil-6` öffnet den Ordner im Finder. Doppelklicke dort miragon-design.mcpb.
3. Notiere den Dialog: welcher Name dort steht und was Desktop mit der vorhandenen Erweiterung macht (ersetzen, Update, eine zweite daneben oder "schon installiert"). Bestätige.
4. Notiere, was danach in der Liste steht.
5. Beende Claude Desktop ganz (Cmd+Q) und starte es neu.

Erwartet: genau ein Eintrag, "Miragon Design", eingeschaltet, Version 5.20.0; "designIQ local" steht nicht mehr da.

**Entscheidend:** Stehen danach beide da, "designIQ local" und "Miragon Design", laufen zwei Server derselben Kennung nebeneinander. Mach dann einen Screenshot der Liste, schalte "designIQ local" aus und notiere es.

Meldet Desktop "schon installiert" oder ändert sich nichts, hat es den Build vielleicht wegen der gleichen Versionsnummer 5.20.0 übergangen. Dann: "designIQ local" deinstallieren, miragon-design.mcpb erneut öffnen, Desktop mit Cmd+Q beenden und neu starten, und notieren, dass das nötig war.

### 2.2 Welcher Build läuft

Starte einen neuen Chat, ohne Ordner anzuhängen. Die Prompts von I2 bis U3 kommen alle in diesen Chat.

I2. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami von Miragon Design auf und zeig mir die ersten beiden Zeilen der Ausgabe unverändert.

Erwartet:

    Miragon Design 5.20.0, kind mcpb (--kind mcpb), pid 2595644, node v24.23.0, linux x64, started 2026-12-10T14:04:31.691Z
    build: commit 8aa6c5e

Bei dir stehen dort deine Prozessnummer, deine Node-Version, "darwin arm64" (auf einem Intel-Mac "darwin x64") und deine Startzeit. Die Zeile mit "build: commit" muss genau so lauten.

Beginnt die erste Zeile mit "designIQ local 5.20.0", läuft noch das Release: siehe den letzten Absatz von 2.1. Achte auch darauf, wie der Tool-Verlauf die Erweiterung nennt (Miragon Design oder designIQ local), und notiere es.

## 3. Vorbereitung

Der Block legt den Testordner ~/designiq-p3 an: die Beispielmodelle von main ohne die Skills (.claude), dazu sechs Modelle aus den Testdaten (fünf in den Unterordnern strategie, teams und domaenen, das Board overview.board direkt in processes) und ein kurzes Markdown-Dokument im Unterordner notizen. So stehen im Ordner Modelle aller neun Notationen, zum Teil in Unterordnern. Dann ein git-Repository mit dem ersten Commit "start". Ein vorhandenes ~/designiq-p3 wird vorher nur umbenannt, nicht gelöscht: in designiq-p3.vor-teil-6- mit Datum und Uhrzeit dahinter.

**Terminal**

    test -e ~/designiq-p3 && mv ~/designiq-p3 ~/designiq-p3.vor-teil-6-$(date +%Y%m%d-%H%M%S)
    mkdir -p ~/designiq-p3 && cd ~/designiq-p3
    v=2bfc3cc12527f35a5047dd129d4652ca82f8061e
    a=~/Downloads/designiq-teil-6/inhalt.tar.gz
    curl -fsSL -o $a https://github.com/Miragon/design-iq/archive/$v.tar.gz
    tar xzf $a --strip-components=2 design-iq-$v/process-documentation
    rm -rf ~/designiq-p3/.claude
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
    /Users/deinname/designiq-p3

Fragt macOS, ob es die Command Line Developer Tools installieren soll: Installiere sie (Apples Paket mit git) und führe den Block danach noch einmal ganz aus.

I3. **Prompt (wörtlich in Claude)**

    Nutze mit use_folder von Miragon Design den Ordner ~/designiq-p3.

Erwartet: Das Ergebnis von use_folder lautet

    Using /Users/deinname/designiq-p3 (models folder "processes", 11 models). list_models shows them. This designIQ process may serve other conversations, so pass this folder as `root` with every write.

I4. **Prompt (wörtlich in Claude)**

    Prüfe den Ordner mit validate.

Erwartet:

    Validated 11 models in /Users/deinname/designiq-p3: 0 errors, 0 warnings; decision tests: 7 run, 0 failed.

## O Open… über alle Notationen

O1. **Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.bpmn im Modeler.

Erwartet: open_modeler mit dem Ergebnis

    Opened processes/order-to-cash.bpmn (BPMN 2.0, 210 lines). The modeler shows beside the chat if this app renders MCP Apps. If the user sees no modeler, say so; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p3

Der BPMN-Modeler erscheint im Seitenbereich neben dem Gespräch oder im Gespräch, wie in Teil 5c (C3). Notiere, wo. Erscheint kein Modeler, mach einen Screenshot, lass O2 bis O10 weg und mach mit dem Terminal-Block nach O10 weiter.

O2. Klick oben links im Modeler auf das Menü, den Knopf mit den drei Strichen neben dem Namen order-to-cash. Erwartet als erste Einträge "Open…" und "New process…". Klick auf "Open…".

Erwartet: Über dem Modeler liegt eine Tafel "Open a model" mit dem Feld "Filter by name or path" und darunter dem Baum. In der VM zeigte er, hier mit ▸ für einen geschlossenen und ▾ für einen offenen Ordner, der Zahl seiner Modelle in runden Klammern, dem Symbol der Notation als Wort in eckigen Klammern (so nennt es VoiceOver) und dem Schild rechts in der Zeile dahinter:

    ▸ domaenen (2)
    ▸ notizen (1)
    ▸ strategie (2)
    ▸ subprocesses (1)
    ▸ teams (1)
    Credit limit check [decision]
    Acme Commerce [process] Open now
    Order to Cash [Event Storming board]
    Order to cash overview [board] No modeler here

Ein Ordner steht mit einem Pfeil und der Zahl seiner Modelle rechts, ein Modell mit dem Symbol seiner Notation und seinem Namen. Der Name kommt aus dem Modell, nicht aus dem Dateinamen: order-to-cash.bpmn heißt "Acme Commerce". Zeig mit der Maus auf eine Zeile: Nach einem Moment nennt ein Tooltip den Pfad. Klick nacheinander auf domaenen, notizen, strategie und teams. Sie gehen auf, und der Baum zeigt:

    ▾ domaenen (2)
      Conference event planner — context map [Context Map]
      Order Checkout [Event Storming board]
    ▾ notizen (1)
      Kickoff [document] No modeler here
    ▾ strategie (2)
      Porter Value Chain [Value Chain]
      Tea Shop [Wardley Map]
    ▸ subprocesses (1)
    ▾ teams (1)
      Online shop — team topology [Team Topology]
    Credit limit check [decision]
    Acme Commerce [process] Open now
    Order to Cash [Event Storming board]
    Order to cash overview [board] No modeler here

Klick dann nacheinander auf "Kickoff", "Order to cash overview" und "Acme Commerce". Erwartet: Die Zeile wird höchstens hervorgehoben, sonst geschieht nichts: kein Wechsel, keine Nachricht im Gespräch, die Tafel bleibt offen. Mach einen Screenshot der Tafel.

**Entscheidend:** Alle elf Modelle stehen im Baum, in ihren Ordnern (Invoice Handling im Ordner subprocesses, der zu bleibt). "Acme Commerce" trägt "Open now", "Kickoff" und "Order to cash overview" tragen "No modeler here". Ein Klick auf eine dieser drei Zeilen wechselt nichts und schickt nichts.

O3. Tipp in das Feld "Filter by name or path" das Wort tea.

Erwartet nach einem Augenblick:

    ▾ strategie (1)
      Tea Shop [Wardley Map]
    ▾ teams (1)
      Online shop — team topology [Team Topology]

Online shop steht dabei, weil sein Ordner teams und sein Name (team topology) das Wort enthalten. Unter dem Baum steht dazu:

    Choosing it asks the assistant to open it in its own designIQ modeler.

Tipp statt tea das Wort domaenen. Erwartet:

    ▾ domaenen (2)
      Conference event planner — context map [Context Map]
      Order Checkout [Event Storming board]

Die Namen der beiden enthalten das Wort nicht, nur ihr Pfad: Der Filter sucht in Name und Pfad.

Tipp statt domaenen das Wort zzz. Erwartet statt des Baums der Satz `No models match “zzz”.` Leere das Feld wieder: Der Baum steht wieder wie zuletzt in O2.

O4. Eine andere Notation, mit Claudes Hilfe. Klick im Baum unter strategie auf "Tea Shop".

Erwartet laut Code: Die Tafel geht zu, der Modeler speichert (es gibt nichts zu speichern) und schickt Claude eine Nachricht in deinem Namen. Was dann kommt, hat noch niemand in Claude Desktop gesehen. Laut Berichten fragt Desktop dich, ob die Nachricht gesendet werden darf. Notiere genau, was erscheint (Screenshot), wo es erscheint (im Gespräch, über dem Modeler, verdeckt vom Seitenbereich), nach wie vielen Sekunden und welche Knöpfe es anbietet. Erlaube die Nachricht nur dieses eine Mal, nicht für immer: O6 und O7 brauchen die Frage noch.

Der Hinweis erscheint erst, wenn Desktop auf die Nachricht antwortet; fragt Desktop dich vorher, vermutlich erst nach deinem Ja. Unten in der Mitte des Modelers steht dann:

    Asked the assistant to open tea.owm
    It opens in its own designIQ modeler. Your chat client may ask you to approve the message first.

Notiere, ob er kam und ob vor oder nach der Frage.

Erwartet danach im Gespräch eine Nachricht von dir:

    Open `processes/strategie/tea.owm` in its designIQ modeler.

Der Pfad steht dort vielleicht in Code-Schrift statt zwischen zwei Backticks: Das ist derselbe Text. Claude ruft daraufhin open_wardley_modeler auf, mit dem Ergebnis

    Opened processes/strategie/tea.owm (Wardley Map, 20 lines). The modeler shows beside the chat if this app renders MCP Apps. If the user sees no modeler, say so; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p3

**Entscheidend:**
1. Kommt die Nachricht im Gespräch an, als deine Nachricht, mit genau diesem Text?
2. Ruft Claude open_wardley_modeler mit genau diesem Pfad auf, ohne zu fragen oder andere Tools zu benutzen?
3. Wo erscheint der Wardley-Modeler: Ersetzt er den BPMN-Modeler im Seitenbereich, oder stehen beide da (wo)? Screenshot des ganzen Fensters.

Kommt keine Frage und keine Nachricht: Notiere, welcher Hinweis kam ("Asked the assistant…", "Your client refused the message" oder "Could not ask the assistant"). Kam keiner, warte 70 Sekunden, schau ab Sekunde 55 auf den Modeler und notiere, ob "Could not ask the assistant" erscheint. Mach dann mit O5 weiter: Es zeigt dasselbe noch einmal.

O5. Ein neues Modell einer anderen Notation. Klick im Wardley-Modeler (oben links steht tea) auf das Menü oben links und dort auf "New Wardley Map…". Kam O4 nicht durch, nimm den BPMN-Modeler: Dort heißt der Eintrag "New process…".

Erwartet: eine Tafel "New Wardley Map" mit dem Feld Name, der Auswahl Notation und den Knöpfen Cancel und Create. Die Auswahl bietet:

    BPMN process
    DMN decision
    Wardley Map (ausgewählt)
    Team Topology
    Event Storming
    Context Map
    Value Chain

Wähle bei Notation "Context Map" und tipp bei Name Zahlungen. Erwartet: Die Überschrift heißt jetzt "New Context Map", darunter steht

    Creates processes/strategie/Zahlungen.cm.json

(im BPMN-Modeler "Creates processes/Zahlungen.cm.json": Dann steht in O5 und nach O10 überall processes/Zahlungen.cm.json statt processes/strategie/Zahlungen.cm.json, und das ist kein anderer Text im Sinn von "#546 mergen oder nicht"). Klick auf Create.

Erwartet: Der Modeler legt die Datei an und schickt dann Claude eine Nachricht. Gespeichert wird vorher und nachher nur, was ungespeichert ist, hier also nichts. Wie in O4 fragt Desktop vielleicht, ob die Nachricht gesendet werden darf: Erlaube sie nur dieses eine Mal. Danach erscheint unten in der Mitte:

    Created Zahlungen.cm.json
    Asked the assistant to open it in its own designIQ modeler. Your chat client may ask you to approve the message first.

Erwartet im Gespräch:

    Open `processes/strategie/Zahlungen.cm.json` in its designIQ modeler.

und Claude ruft open_context_map_modeler auf, mit dem Ergebnis

    Opened processes/strategie/Zahlungen.cm.json (Context Map, 6 lines). The modeler shows beside the chat if this app renders MCP Apps. If the user sees no modeler, say so; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p3

Der neue Context-Map-Modeler zeigt eine leere Context Map.

**Entscheidend:** Diese Nachricht geht erst nach dem Anlegen der Datei hinaus: In der VM kam der Hinweis 209 Millisekunden nach dem Klick, in O4 nach 56. Zählt Desktop sie trotzdem als deine Aktion und nimmt sie an? Notiere, ob sie ankam und ob Desktop anders fragte als in O4.

O6. Eine abgelehnte Nachricht. Klick im zuletzt erschienenen Modeler auf das Menü und dort auf "Open…" (welcher es ist, ist egal: Open… zeigt in jedem dieselben Modelle). Öffne teams, falls es zu ist, und klick auf "Online shop — team topology". Fragt Desktop, ob die Nachricht gesendet werden darf: Lehne nur diese eine Nachricht ab, nicht für immer.

Erwartet laut Code, wenn Desktop dem Modeler die Ablehnung meldet, unten in der Mitte:

    Your client refused the message
    Ask the assistant to open processes/teams/sample.tt in its designIQ modeler.

Notiere, was erscheint, mit Screenshot. Fragt Desktop gar nicht, geht die Nachricht ohne Frage hinaus: Notiere das; Claude öffnet dann den Team-Topology-Modeler, das ist kein Fehler. Fang O7 erst an, wenn ein Hinweis kam, spätestens nach 70 Sekunden.

Kam in O4 und O5 keine Nachricht im Gespräch an, gilt für O6 und O7 nur: aufs Modell klicken, bis zu 70 Sekunden warten (ab Sekunde 55 auf den Modeler schauen) und den Hinweis notieren.

O7. Eine Frage, die lange wartet. Menü > "Open…", öffne strategie, falls es zu ist (zeigt der Modeler ein Modell aus strategie, ist es schon offen), und klick auf "Porter Value Chain". Fragt Desktop, ob die Nachricht gesendet werden darf: Warte mit der Antwort mindestens 70 Sekunden (auf die Uhr schauen) und erlaube sie dann.

Erwartet laut Code: Solange Desktop fragt, zeigt der Modeler nichts. Nach 60 Sekunden gibt der Modeler das Warten auf, und unten in der Mitte erscheint:

    Could not ask the assistant
    Request timed out. Ask the assistant to open processes/strategie/porter.vc.json in its designIQ modeler.

In der VM erschien dieser Hinweis nach 60 Sekunden. Schau ab Sekunde 55 auf den Modeler: Er bleibt nur 5 Sekunden stehen. Was Desktop danach mit deinem Ja macht, weiß niemand: Notiere, ob die Nachricht trotzdem im Gespräch ankommt und Claude den Value-Chain-Modeler öffnet. Fragt Desktop nicht, entfällt O7: Notiere das.

O8. Dieselbe Notation, an Ort und Stelle. Dafür brauchst du einen BPMN-Modeler. Liegt keiner mehr sichtbar im Gespräch oder im Seitenbereich, schick:

**Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.bpmn im Modeler.

Klick im BPMN-Modeler auf das Menü, dann auf "Open…", öffne subprocesses und klick auf "Invoice Handling".

Erwartet: Der Modeler wechselt an Ort und Stelle zu invoice-handling, ohne Nachricht im Gespräch und ohne Frage. Oben links steht jetzt invoice-handling. Der Modeler meldet Claude den Wechsel nur in einer Notiz, die du nicht siehst:

    The user opened `processes/subprocesses/invoice-handling.bpmn` in the designIQ modeler, in the folder `/Users/deinname/designiq-p3`.

Claude Desktop gibt solche Notizen Berichten nach nicht an Claude weiter ([claude-ai-mcp#826 ui/update-model-context is accepted but never reaches the model (Claude Desktop 1.26832.0)](https://github.com/anthropics/claude-ai-mcp/issues/826)).

**Prompt (wörtlich in Claude)**

    Welches Modell zeigt der BPMN-Modeler gerade? Antworte ohne Tool, nur aus dem, was du weißt.

Notiere Claudes Antwort wörtlich. Nennt Claude invoice-handling, hat die Notiz Claude erreicht; nennt es order-to-cash oder weiß es nicht, nicht. Beides ist ein Ergebnis.

O9. Schmal und mit Tasten. Liegt ein Modeler im Seitenbereich, zieh den Rand zwischen Gespräch und Seitenbereich vom Gespräch weg, bis der Seitenbereich nicht schmaler wird (laut Claudes Doku etwa 320 Pixel). Liegt er im Gespräch, mach das Fenster von Claude so schmal es geht. Öffne im Modeler Menü > "Open…" und öffne domaenen, strategie und teams, soweit sie zu sind.

Erwartet: Der Baum passt in die Breite, lange Namen enden mit "…", nichts lässt sich seitlich schieben. In der VM bei 320 Pixel: Seite und Inhalt waren je 320 Pixel breit, die Tafel 288 Pixel; mit "…" endeten "Conference event planner — context map" und "Order to cash overview".

Dann die Tasten, in derselben Tafel: Klick in das Feld "Filter by name or path" und drück ↓. Der Rahmen geht in den Baum. ↓ und ↑ wandern durch die Zeilen, → öffnet einen geschlossenen Ordner, ← schließt ihn, ein Buchstabe springt zur nächsten Zeile, die so beginnt, Escape schließt die Tafel. Notiere, was nicht so geht. Screenshot der schmalen Tafel. Zieh den Seitenbereich danach wieder breiter.

O10. VoiceOver (optional). Schalte VoiceOver mit Cmd+F5 ein, öffne Menü > "Open…", tipp tea in das Feld und drück ↓. Erwartet laut Code: VoiceOver nennt die aktive Zeile mit ihrer Notation, etwa "Tea Shop, Wardley Map", und dazu "Choosing it asks the assistant to open it in its own designIQ modeler." Notiere, was VoiceOver sagt. Escape, dann VoiceOver mit Cmd+F5 aus.

**Terminal**

    cd ~/designiq-p3
    git status --short

Erwartet:

    ?? processes/strategie/Zahlungen.cm.json

Das ist die Context Map aus O5. Steht dort mehr, hat ein Modeler etwas gespeichert, ohne dass du etwas geändert hast: Schick mir dann die Ausgabe von `git diff --stat`. Steht dort nichts, kam O5 nicht bis zum Anlegen; dann zeigen U2 und G6 11 statt 12 Modelle.

**Terminal**

    cd ~/designiq-p3
    git add -A && git commit -qm O && git log --oneline | head -1

Erwartet eine Zeile mit einer Kennung und O. Kam O5 nicht bis zum Anlegen, meldet der Block "nothing to commit"; das ist dann richtig.

## U Regeln einer UNIQUE-Tabelle, die zusammen greifen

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

    Validated 12 models in /Users/deinname/designiq-p3: 0 errors, 4 warnings; decision tests: 7 run, 0 failed.
    - WARN processes/credit-limit-check.dmn: decision/rules-overlap: two rules match one input together, which the table's hit policy does not allow (credit-limit-check)
    - WARN processes/credit-limit-check.dmn: decision/rules-overlap: two rules match one input together, which the table's hit policy does not allow (credit-limit-check)
    - WARN processes/credit-limit-check.dmn: decision/rules-overlap: two rules match one input together, which the table's hit policy does not allow (credit-limit-check)
    - WARN processes/credit-limit-check.dmn: decision/rules-overlap: two rules match one input together, which the table's hit policy does not allow (credit-limit-check)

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

Erwartet:

     M processes/credit-limit-check.dmn
    183daf7 U

## G ChatGPT Desktop (ein erster Versuch)

Dieser Abschnitt prüft, ob dieselbe Erweiterung als lokaler Server in ChatGPT Desktop läuft. Dafür gibt es keinen eigenen Code, und OpenAI sagt für ChatGPT Desktop mit lokalen Servern nichts zu MCP Apps (den Modelern). Grundlage ist OpenAIs Doku "MCP" für die Desktop-App (learn.chatgpt.com/docs/extend/mcp, gelesen am 10. Dezember): Settings > MCP servers > Add server, oder die Datei ~/.codex/config.toml, die sich die App mit Codex teilt. Was dort im Einzelnen steht, kann bei dir anders heißen: Notiere den Weg, den du gegangen bist. Jeder Ausgang ist ein Ergebnis. In der VM gibt es kein ChatGPT Desktop: Die Ausgaben unten stammen vom selben Server, aufgerufen wie in Claude, und gelten nur, soweit ChatGPT dieselben Aufrufe schickt.

G0. Öffne ChatGPT Desktop, wähle im Menü ChatGPT > Über ChatGPT (About ChatGPT) und notiere die Version.

G1. Die Erweiterung als Ordner. ChatGPT kann die .mcpb nicht installieren; es startet den Server selbst, mit dem node deines Macs.

**Terminal**

    mkdir -p ~/designiq-local-p3 && cd ~/designiq-local-p3
    unzip -q -o ~/Downloads/designiq-teil-6/miragon-design.mcpb
    ls -1
    node -p process.execPath
    node --version

Erwartet:

    icon-128.png
    icon-256.png
    icon-64.png
    icon.png
    manifest.json
    server

dann der volle Pfad zu node (er endet mit /bin/node, bei Homebrew etwa /opt/homebrew/Cellar/node/…/bin/node, auf einem Intel-Mac /usr/local/Cellar/node/…/bin/node, bei nvm /Users/deinname/.nvm/versions/node/v…/bin/node) und v20 oder höher. Notiere den Pfad. Zeigt der Block "command not found: node" oder eine Version unter v20, lass Abschnitt G weg und notiere es.

G2. Den Server eintragen. Weg A, in der App: Settings > MCP servers > Add server. Als Name miragon-design, als Typ STDIO, als Befehl den Pfad zu node aus G1 (der volle Pfad, nicht nur node: Programme mit Fenster kennen den Suchpfad des Terminals nicht). Als Argumente, wenn es ein eigenes Feld oder eine Liste gibt, nacheinander

    /Users/deinname/designiq-local-p3/server/index.js
    --kind
    mcpb

Gibt es nur ein Feld für den ganzen Befehl, schreib dort den Pfad zu node, ein Leerzeichen und die drei Argumente mit Leerzeichen dazwischen; steht in einem der Pfade ein Leerzeichen, nimm dann Weg B. Speichern, dann Restart.

Weg B, nur wenn Weg A nicht geht: Der Block schreibt in die Datei, die sich die App mit Codex teilt und in die auch Weg A schreibt. Er sichert sie einmal als ~/.codex/config.toml.vor-teil-6 und trägt den Server ein, aber nur, wenn dort noch kein Abschnitt [mcp_servers.miragon-design] steht. Am Ende zeigt er den Abschnitt. Meldet er vorher "schon eingetragen" und ist der Abschnitt genau der von unten mit deinem Pfad zu node, hast du den Block nur zweimal ausgeführt: alles gut. Sonst stammt er von früher, etwa von Weg A: Lösch ihn von Hand und führ den Block noch einmal aus.

**Terminal**

    mkdir -p ~/.codex
    test -e ~/.codex/config.toml.vor-teil-6 || cp ~/.codex/config.toml ~/.codex/config.toml.vor-teil-6 2>/dev/null || touch ~/.codex/config.toml.vor-teil-6
    if grep -qs '^\[mcp_servers\.miragon-design\]' ~/.codex/config.toml; then echo "schon eingetragen"; else printf '\n[mcp_servers.miragon-design]\ncommand = "%s"\nargs = ["%s", "--kind", "mcpb"]\n' "$(node -p process.execPath)" ~/designiq-local-p3/server/index.js >> ~/.codex/config.toml; fi
    grep -A2 '^\[mcp_servers\.miragon-design\]' ~/.codex/config.toml

Erwartet:

    [mcp_servers.miragon-design]
    command = "/usr/bin/node"
    args = ["/Users/deinname/designiq-local-p3/server/index.js", "--kind", "mcpb"]

mit deinem Pfad zu node in der Zeile command. Beende ChatGPT danach ganz (Cmd+Q) und starte es neu.

G3. Starte eine neue Unterhaltung. Tipp /mcp in das Eingabefeld und notiere, was erscheint (Screenshot): Steht miragon-design dort, eingeschaltet? Laut einem offenen Fehlerbericht ([codex#38162 ChatGPT Desktop: local MCP tools are discovered successfully but not exposed to Chat sessions](https://github.com/openai/codex/issues/38162)) sieht ein gewöhnlicher Chat lokale Server manchmal nicht, eine Unterhaltung in einem lokalen Projekt oder ein Codex-Thread schon. Geht es im Chat nicht, probier es dort und notiere, wo es ging. Fragt ChatGPT bei einem Aufruf, ob es das Tool benutzen darf: Erlaube Tools von miragon-design, lehne alles andere ab.

G4. **Prompt (wörtlich in ChatGPT)**

    Rufe das Tool whereami von miragon-design auf und zeig mir die ersten fünf Zeilen der Ausgabe unverändert.

Erwartet: Die erste Zeile beginnt mit "Miragon Design 5.20.0, kind mcpb (--kind mcpb)", die zweite lautet "build: commit 8aa6c5e". Die dritte nennt den Namen und die Version, mit denen sich ChatGPT beim Server meldet: notiere sie. Die fünfte ist eine von zwei:

    MCP Apps: the client declares io.modelcontextprotocol/ui, so a modeler can show where the app renders MCP Apps

oder

    MCP Apps: the client does not declare io.modelcontextprotocol/ui

**Entscheidend:** Notiere die fünf Zeilen wörtlich. Die fünfte sagt, ob ChatGPT Modeler anzeigen will.

G5. **Prompt (wörtlich in ChatGPT)**

    Liste alle Tools von miragon-design auf, die du aufrufen kannst, nur mit ihren Namen.

Erwartet: 22 Tools. Der Server meldet 30; 8 davon sind nur für den Modeler markiert (_meta.ui.visibility "app"), und ein Client, der das beachtet, zeigt sie nicht:

    whereami
    use_folder
    init_content_repo
    list_models
    validate
    create_model
    import_model
    get_outline
    edit_text
    edit_model
    describe_operations
    layout_model
    simulate_decision
    analyze_decision
    run_decision_tests
    open_modeler
    open_decision_modeler
    open_wardley_modeler
    open_team_topology_modeler
    open_event_storming_modeler
    open_context_map_modeler
    open_value_chain_modeler

**Entscheidend:** Keines der Tools, die nur ein Modeler aufrufen darf, steht in der Liste: get_model_content, save_model_content, model_version, get_decision_tests, save_decision_tests, widget_list_models, widget_list_folder, widget_create_model. Sieht ChatGPT eines davon, notiere welches. Aufrufen kann es sie trotzdem nicht: Ohne den Schlüssel des Modelers lehnt der Server ab.

G6. Ordner, Gliederung, Änderung.

**Prompt (wörtlich in ChatGPT)**

    Nutze mit use_folder von miragon-design den Ordner ~/designiq-p3. Fasse dann processes/domaenen/conference.cm.json mit get_outline in drei Sätzen zusammen.

Erwartet: use_folder mit dem Ergebnis

    Using /Users/deinname/designiq-p3 (models folder "processes", 12 models). list_models shows them. This designIQ process may serve other conversations, so pass this folder as `root` with every write.

und danach get_outline. Die Zusammenfassung formuliert ChatGPT selbst; sie nennt Kontexte wie Submission Handling und Notification Handling.

**Prompt (wörtlich in ChatGPT)**

    Benenne in processes/domaenen/conference.cm.json den Kontext Notification Handling in Notifications um.

Erwartet: edit_model mit dem Ergebnis

    Edited processes/domaenen/conference.cm.json (Context Map): saved, baseVersion br09KyJmgL_rBLpi6t2pdpNd5YMwP6QVsHK4bruTi8Y.
    changed:
    - context ctx_notification: name "Notifications"
    notes:
    - the file was not in the Context Map format's canonical form; this write normalizes it
    save gate: 0 errors, 0 warnings
    Folder: /Users/deinname/designiq-p3

**Terminal**

    cd ~/designiq-p3
    git diff --stat

Erwartet:

     processes/domaenen/conference.cm.json | 4 ++--
     1 file changed, 2 insertions(+), 2 deletions(-)

G7. Ein Modeler in ChatGPT.

**Prompt (wörtlich in ChatGPT)**

    Öffne processes/order-to-cash.bpmn im Modeler.

Erwartet: open_modeler mit dem Ergebnis

    Opened processes/order-to-cash.bpmn (BPMN 2.0, 210 lines). The modeler shows beside the chat if this app renders MCP Apps. If the user sees no modeler, say so; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p3

Sagte G4 in der fünften Zeile "does not declare", steht dort statt "The modeler shows beside the chat if this app renders MCP Apps." der Satz "This client did not declare MCP Apps support (io.modelcontextprotocol/ui), so the modeler may not show.". Dann erscheint wohl kein Modeler: Notiere es und mach mit dem Terminal-Block am Ende von G7 weiter.

**Entscheidend:** Notiere, ob ein Modeler erscheint und ob er das Diagramm zeigt (Screenshot). Wenn ja: Verschieb im Modeler eine Aufgabe ein Stück und warte, bis unten links "Saved" steht. Öffne dann das Menü und klick auf "Open…", öffne strategie und klick auf "Tea Shop": Notiere, ob ChatGPT fragt und ob die Nachricht wie in O4 in der Unterhaltung ankommt und den Wardley-Modeler öffnet.

**Terminal**

    cd ~/designiq-p3
    git diff --stat

Erwartet nach dem Verschieben eine zweite Zeile mit processes/order-to-cash.bpmn: dann hat der Modeler in ChatGPT gespeichert. Steht dort nur conference.cm.json, hat er nicht gespeichert (oder es gab keinen Modeler).

**Terminal**

    cd ~/designiq-p3
    git add -A && git commit -qm G && git log --oneline | head -1

G8. Aufräumen in ChatGPT: Schalte miragon-design unter Settings > MCP servers aus oder lösch es; bei Weg B setz in ~/.codex/config.toml unter dem Abschnitt die Zeile enabled = false oder lösch den Abschnitt von Hand. Hat der Block eine Sicherung angelegt, zeigt ~/.codex/config.toml.vor-teil-6, wie die Datei vorher aussah; ist sie leer, gab es die Datei vorher nicht. Den Ordner ~/designiq-local-p3 kannst du danach in den Papierkorb legen.

## Aufräumen

Nichts zu löschen. ~/designiq-p3 kannst du behalten; git log zeigt dort die Schritte als eigene Commits. Den Ordner ~/Downloads/designiq-teil-6 kannst du später im Finder in den Papierkorb legen. Miragon Design bleibt in Claude Desktop installiert. In ChatGPT siehe G8.

## Was du mir schickst

An die VM-Sitzung, die dir diese Anleitung gegeben hat:
- Schritt 1: die Ausgabe von shasum und ls;
- I1: was vorher in der Liste stand, den Dialog wörtlich (Screenshot), was danach in der Liste stand, und ob du deinstallieren musstest;
- I2: die beiden Zeilen und wie der Tool-Verlauf die Erweiterung nennt;
- Schritt 3: die Ausgabe des Blocks und die Ergebnisse von I3 und I4;
- O1: wo der Modeler erschien;
- O2: den Screenshot der Tafel, jede Abweichung im Baum und was der Klick auf die drei Zeilen tat;
- O3: was nach tea, domaenen und zzz stand;
- O4: was Desktop fragte (Screenshot, wo, nach wie vielen Sekunden, mit welchen Knöpfen), welcher Hinweis kam und ob vor oder nach der Frage, ob die Nachricht im Gespräch ankam (wörtlich), welches Tool Claude mit welchem Pfad aufrief, und den Screenshot des ganzen Fensters danach;
- O5: die Zeile "Creates …", den Hinweis, ob die Nachricht ankam und ob Desktop anders fragte, und das Ergebnis von open_context_map_modeler;
- O6: was nach dem Ablehnen erschien (Screenshot);
- O7: nach wie vielen Sekunden welcher Hinweis kam, und ob die Nachricht nach deinem späten Ja noch ankam;
- O8: ob der Modeler an Ort und Stelle wechselte und Claudes Antwort wörtlich;
- O9 und O10: den Screenshot der schmalen Tafel, was mit den Tasten nicht ging, und was VoiceOver sagte (falls gemacht);
- die Ausgaben der Terminal-Blöcke nach O10;
- U1 bis U3: die Ergebnisse von edit_model und validate, die Ausgabe von git status;
- G: die Version von ChatGPT (G0), den Pfad und die Version von node oder dass du G deshalb weggelassen hast (G1), den Weg, auf dem du den Server eingetragen hast (G2), was /mcp zeigte und in welcher Art Unterhaltung es ging (G3), die fünf Zeilen aus G4, die Liste aus G5, die Ergebnisse aus G6 und G7 mit den Ausgaben von git diff --stat, ob ein Modeler erschien, speicherte und ob Open… in ChatGPT ankam (Screenshots);
- jede Abweichung von "Erwartet", jede Fehlermeldung wörtlich und jeden Versuch von Claude oder ChatGPT, eigene Datei-Werkzeuge zu benutzen;
- die Versionen von Claude Desktop (Menü Claude > Über Claude), ChatGPT Desktop und macOS;
- falls etwas nicht klappt: das Log der Erweiterung aus ~/Library/Logs/Claude, die neueste Datei mit "Miragon Design" oder "designIQ local" im Namen. Es enthält den Datenverkehr mit dem Server, auch Dateitext; schick es nur an die VM-Sitzung, nie in Claude oder ChatGPT.

### #546 mergen oder nicht

Gemergt wird #546 nach deinem Test. Es hält den Merge auf, solange eines davon zutrifft:
- O2: Ein Modell fehlt im Baum oder steht im falschen Ordner, oder ein Klick auf "Kickoff", "Order to cash overview" oder "Acme Commerce" wechselt das Modell oder schickt eine Nachricht.
- O3: Der Filter zeigt bei tea oder domaenen andere Modelle als erwartet.
- O4 bis O7: Der Modeler schickt eine Nachricht mit einem anderen Text als dem in "Erwartet", oder eine Nachricht geht hinaus, nachdem du sie in O6 abgelehnt hast.
- O5: New… legt die Context Map nicht an, oder an einer anderen Stelle, als die Zeile "Creates …" sagt.
- O8: Der Modeler wechselt nicht an Ort und Stelle, oder eine Nachricht erscheint im Gespräch.
- O9: Im schmalen Seitenbereich lässt sich der Baum seitlich schieben, oder eine der Tasten geht nicht.
- Schluss von O: git status zeigt mehr als die neue Context Map.

Offen zur Entscheidung, je nach deinem Befund:
- Kommt in O4 und O5 keine Nachricht im Gespräch an, gibt es in Claude Desktop keinen Weg von einem Modeler zum anderen. Dann entscheidest du, ob #546 trotzdem kommt (der Baum und das Öffnen an Ort und Stelle helfen allein auch; bei einer Ablehnung oder Zeitüberschreitung sagt der Modeler, was du Claude schreiben sollst; meldet er dagegen "Asked the assistant…" ohne Nachricht im Gespräch, sagt er es nicht), oder ob die Übergabe erst kommt, wenn Desktop solche Nachrichten annimmt.
- O7: Kommt die Nachricht nach dem Hinweis "Could not ask the assistant" doch noch an, sagt der Hinweis etwas Falsches. Dann ändere ich ihn, bevor #546 kommt.
- G: Was in ChatGPT geht, entscheidet, ob es eigenen Code für ChatGPT geben soll und welchen.

Kein Grund zum Aufhalten, aber bitte notieren: der Wortlaut des Installationsdialogs; Desktop ersetzt designIQ local nicht von selbst; Claude fragt in O4 nach, statt den Modeler zu öffnen; der neue Modeler stapelt sich, statt den alten im Seitenbereich zu ersetzen; eine Zeile im schmalen Baum ist abgeschnitten, ohne mit "…" zu enden; VoiceOver sagt in O10 etwas anderes als erwartet.
