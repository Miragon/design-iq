# designIQ local, Teil 5: Phase 2, Claude ändert jede Notation

Fünfter Test von designIQ local auf deinem Mac, mit dem aktuellen Claude Desktop und am Ende mit Claude Code im Terminal. Stand: Branch dominikhorn93/local-p2-close, Commit 45cc0fe, der letzte PR von Phase 2 (PR 12 im Plan). Die Version heißt 5.19.0. Dieser Teil ist das letzte Tor von Phase 2: Er entscheidet, ob Phase 2 fertig ist. Dauer etwa 60 bis 90 Minuten.

Neu gegenüber Teil 4 und noch auf keinem echten Mac geprüft:
- **Claude ändert jede Notation.** Context Maps, Boards, Value Chains, Team Topologies und DMN-Entscheidungen (Tabellen und Anforderungsdiagramm, das DRD) ändert Claude mit edit_model: Operationen auf ids und Namen, nie Koordinaten. describe_operations nennt die Operationen einer Notation, layout_model ordnet ein Diagramm (tidy, redraw, repair). Wardley Maps, Event Storming und Markdown bleiben bei edit_text, BPMN bei edit_model, wie in Teil 4.
- **Ein offener Modeler folgt Claude**, jetzt auch bei den neuen Notationen. Ändern du und Claude gleichzeitig, darf nichts still verloren gehen.
- **Die erste Änderung einer Datei, die nicht im kanonischen Format steht**, schreibt die Datei einmal neu, mit einem Hinweis (E6 (a)).
- **DMN:** Eine Änderung, die einen gespeicherten Testfall rot macht, speichert Claude erst nach einem Probelauf und deinem Ja (E10 (a)). Der Fall bleibt rot, bis ein Mensch ihn anpasst.
- **Team Topology:** Eine Plattform wird breiter, wenn ein neues Stream-aligned-Team sie nutzt (E19 (a)).
- **Der Wächter des Plugins** nennt jetzt auch bei Team Topologies und Boards edit_model.

Nicht in diesem Teil: BPMN, Wardley Maps, Event Storming und Markdown (in Teil 4 geprüft, R3 und R4; Phase 2 hat ihren Weg durch edit_model und edit_text umgebaut, dieser Teil prüft ihn nicht noch einmal); der Live Host (kommt später, E5, darum ist N2.4 optional); Modelle umbenennen, verschieben oder löschen (E23 (a): das macht ein Mensch im Finder); Bilder auf einem Board; ein Board-Modeler (lokal gibt es keinen); Windows.

## So liest du die Schritte

- Ein Block mit der Überschrift **Prompt (wörtlich in Claude)** kommt genau so in das Eingabefeld von Claude.
- Ein Block mit der Überschrift **Terminal** führst du selbst im Programm Terminal aus, nie in Claude. Alle Blöcke gehören in dasselbe Terminal-Fenster.
- Wo /Users/deinname steht, setz deinen Pfad ein.
- Die Schritte bauen aufeinander auf. Mach sie in dieser Reihenfolge, V1 bis N7 in einem Chat. Wird der Chat zu langsam, starte einen neuen klassischen Chat und schick dort zuerst den Prompt aus V3 noch einmal.
- Jeder Schritt hat eine Kennung (V1, N0.1, N1.4 und so weiter). Nenn sie, wenn du mir etwas schickst.
- Fragt Claude, ob es ein Tool benutzen darf: Erlaube nur Tools von "designIQ local". Lehne alles andere ab und notiere, dass Claude es versucht hat.
- "Erwartet" nennt, was Terminal, Tools oder Modeler zeigen. Antworten der Tools stehen im aufgeklappten Tool-Verlauf. Claudes Antwort im Chat formuliert Claude selbst, sie weicht jedes Mal ab. Wo "baseVersion …" steht, folgt bei dir eine andere Zeichenkette.
- Vor der ersten Änderung einer Notation ruft Claude oft describe_operations und get_outline auf, nach einer Änderung oft validate. Das ist richtig. "Erwartet" zitiert nur die Ergebnisse, auf die es ankommt.
- Lehnt designIQ eine Änderung ab, zeigt der Tool-Verlauf den Aufruf als Fehler. Wo "Erwartet" eine Ablehnung nennt, ist das richtig. Zwei Antworten speichern nichts und sind trotzdem keine Fehler, nur normale Ergebnisse: "Not applied ... the document changed since your baseVersion" (N0.3) und "nothing changed, nothing saved" (N3.3).
- Alle zitierten Ergebnisse und Terminal-Ausgaben habe ich in der Linux-VM mit genau diesem Build erzeugt: die Terminal-Blöcke unverändert in zsh (mit dem tar von macOS, bsdtar), die Prompts als die Aufrufe, die Claude dafür schickt, N8 mit Claude Code selbst. Nur die Downloads aus Schritt 1 kamen aus der VM statt von GitHub. In der VM lief kein Modeler. Wo du im Modeler etwas verschiebst (N0.3, N1.5), habe ich sein Speichern nachgestellt: mit dem Aufruf, den der Modeler dafür schickt (save_model_content), und mit der Funktion, mit der sein Renderer die Datei schreibt. Was ein Modeler zeichnet und wie er wirklich speichert, sieht nur dein Mac. Dort steht "Achte auf".
- **Entscheidend:** markiert die Stellen, an denen ein Ergebnis entscheidet, ob Phase 2 fertig ist. Dort genau hinschauen und notieren.
- Es gibt keinen Prüfstein. Screenshots kannst du ohne Vorsicht machen und an die VM-Sitzung schicken.

## 1. Dateien holen

Zwei Dateien, beide vom Branch spike/local-plugin, Ordner p2:
- design-iq-local.mcpb, die Erweiterung für Claude Desktop (V1 bis N7), 5284125 Bytes, SHA-256 a04f73a5d091f7dc725c6047b5d6c8ea7d5443c5674f91ee557095322f17469c;
- design-iq-local-plugin.zip, das Plugin für Claude Code (N8), 2370506 Bytes, SHA-256 8862ba58bf4be408eed0259926cbca33b79ea6eb9c8ca5001b96d768a126c190.

Lade sie mit dem Terminal, nicht mit Safari: Safari packt Zip-Dateien von selbst aus. Sie kommen in einen eigenen Ordner, damit die Datei aus Teil 4 bleibt, wo sie ist.

**Terminal**

    mkdir -p ~/Downloads/designiq-teil-5 && cd ~/Downloads/designiq-teil-5
    u=https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/p2
    curl -fsSL -o design-iq-local.mcpb $u/design-iq-local.mcpb
    curl -fsSL -o design-iq-local.mcpb.sha256 $u/design-iq-local.mcpb.sha256
    curl -fsSL -o design-iq-local-plugin.zip $u/design-iq-local-plugin.zip
    curl -fsSL -o design-iq-local-plugin.zip.sha256 $u/design-iq-local-plugin.zip.sha256
    shasum -a 256 -c design-iq-local.mcpb.sha256 design-iq-local-plugin.zip.sha256
    ls -l design-iq-local.mcpb design-iq-local-plugin.zip

Erwartet:

    design-iq-local.mcpb: OK
    design-iq-local-plugin.zip: OK

und in der Ausgabe von ls 2370506 Bytes für das Zip und 5284125 Bytes für die .mcpb. Steht dort etwas anderes, installiere nichts und sag mir Bescheid.

## 2. Installieren

### 2.1 Die Erweiterung über die vorhandene

Wie in Teil 4: Du öffnest die neue Datei, während die alte installiert ist. Deinstalliere vorher nichts.

1. Öffne Einstellungen > Erweiterungen (Settings > Extensions) und notiere, was dort bei "designIQ local" steht (Version, an oder aus). Filesystem, Desktop Commander und alles andere, was lokale Dateien lesen kann, bleiben aus.
2. Terminal: `open ~/Downloads/designiq-teil-5` öffnet den Ordner im Finder. Doppelklicke dort design-iq-local.mcpb.
3. Notiere den Dialog und was Desktop mit der vorhandenen Version macht: ersetzen (Update, Replace), eine zweite daneben oder "schon installiert". Bestätige.
4. Notiere, ob danach genau ein "designIQ local" in der Liste steht, eingeschaltet, mit Version 5.19.0.
5. Beende Claude Desktop ganz (Cmd+Q) und starte es neu.

Hast du nach Teil 4 das Release 5.19.0 installiert, hat es dieselbe Versionsnummer wie dieser Build. Dann installiert Desktop ihn vielleicht nicht noch einmal. Das zeigt V2.

### 2.2 Welcher Build läuft

Starte einen neuen Chat, ohne Ordner anzuhängen, im klassischen Chat wie in Teil 4. Die Prompts von V1 bis N7 kommen alle in diesen Chat.

V1. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami von designIQ local auf und zeig mir die Ausgabe vollständig und unverändert.

Erwartet unter anderem diese Zeilen:
- als erste "designIQ local 5.19.0, kind mcpb (--kind mcpb), pid ..., node v..., darwin arm64, started ..." (auf einem Intel-Mac "darwin x64");
- "MCP Apps: the client declares io.modelcontextprotocol/ui, so a modeler can show where the app renders MCP Apps";
- "modeler widgets: 7 of 7 from ...; widget key kept in a file next to the server";
- "working directory: / (the desktop app's fixed start folder)".

Steht in der ersten Zeile 5.18.1, läuft noch der Build aus Teil 4: siehe V2.

V2. **Prompt (wörtlich in Claude)**

    Rufe describe_operations von designIQ local für die Notation context-map auf und zeig mir den ersten Absatz der Ausgabe unverändert.

Erwartet: Das Ergebnis beginnt mit

    edit_model on a Context Map: operations on the ids get_outline shows, applied in their order as one transaction.

**Entscheidend:** Beginnt es stattdessen mit "edit_model has no operations for Context Map models in this version.", läuft ein älterer Build, nicht dieser. So antworten das Release 5.19.0 (dessen whereami auch 5.19.0 sagt) und der Build aus Teil 4; beide habe ich in der VM so gesehen. Dann: "designIQ local" unter Einstellungen > Erweiterungen deinstallieren, design-iq-local.mcpb aus ~/Downloads/designiq-teil-5 erneut öffnen, Desktop mit Cmd+Q beenden und neu starten, V1 und V2 in einem neuen Chat wiederholen und notieren, dass das nötig war.

### 2.3 Das Plugin für N8

Das Plugin brauchst du erst in N8, in Claude Code im Terminal. Hier packst du es nur aus und prüfst die Programme.

**Terminal**

    cd ~/Downloads/designiq-teil-5
    unzip -q -o design-iq-local-plugin.zip
    ls design-iq-local
    node --version
    claude --version
    claude plugin list | grep -i design-iq

Erwartet: hooks, server und skills; v20 oder höher (etwa v22.x oder v24.x); eine Version von Claude Code; bei der letzten Zeile meist keine Ausgabe. Zeigt node "command not found" oder eine Version unter v20, startet der Wächter nicht: Notiere es und lass N8 weg. Fehlt claude, siehe N8.

Die letzte Zeile sucht installierte Plugins mit design-iq im Namen. Eine Zeile mit "design-iq@" (ohne "-local"), etwa design-iq@miragon-agent-skills, ist das Skills-Plugin des Beispiel-Repos. Es stört nicht. Eine Zeile mit "design-iq-local@" heißt: Ein Plugin dieses Namens ist schon in Claude Code installiert. Notiere die Zeile. Es stört auch nicht: In der VM lud `claude --plugin-dir` (N8) trotz eines installierten design-iq-local 5.18.1 nur diesen Build, N8.0 zeigt es. Steht unter einer dieser Zeilen eine mit "Read from:", gehört sie zum Plugin davor.

## 3. Vorbereitung

Der Block legt den Testordner ~/designiq-p2 an: die Beispielmodelle von Commit 20ff0d2 (main) ohne die Skills (.claude), dazu drei Modelle aus den Testdaten: sample.tt (Team Topology), conference.cm.json (Context Map) und porter.vc.json (Value Chain). Dann ein git-Repository mit dem ersten Commit "start". So zeigt git diff später, was Claude geändert hat. Die drei Einstellungen mit git config gelten nur für diesen Ordner. Ein vorhandenes ~/designiq-p2 wird vorher nur umbenannt, nicht gelöscht: in designiq-p2.vor-teil-5- mit Datum und Uhrzeit dahinter.

**Terminal**

    test -e ~/designiq-p2 && mv ~/designiq-p2 ~/designiq-p2.vor-teil-5-$(date +%Y%m%d-%H%M%S)
    mkdir -p ~/designiq-p2 && cd ~/designiq-p2
    v=20ff0d272cb4d71ffc44439fdf74d6d88497deab
    curl -fsSL -o ~/Downloads/designiq-teil-5/inhalt.tar.gz https://github.com/Miragon/design-iq/archive/$v.tar.gz
    tar xzf ~/Downloads/designiq-teil-5/inhalt.tar.gz -C ~/designiq-p2 --strip-components=2 design-iq-$v/process-documentation
    tar xzf ~/Downloads/designiq-teil-5/inhalt.tar.gz -C ~/designiq-p2/processes --strip-components=5 design-iq-$v/packages/notations/test/fixtures/{sample.tt,conference.cm.json,porter.vc.json}
    rm -rf ~/designiq-p2/.claude
    git init -q
    git config user.name test && git config user.email test@example.invalid && git config commit.gpgsign false
    git add -A && git commit -qm start
    ls processes
    git log --oneline
    pwd

Erwartet:

    conference.cm.json
    credit-limit-check.dmn
    credit-limit-check.tests.yaml
    order-to-cash.bpmn
    order-to-cash.storm
    porter.vc.json
    sample.tt
    subprocesses

(im Terminal vielleicht nebeneinander), dann eine Zeile mit einer Kennung und "start", zuletzt /Users/deinname/designiq-p2. Fragt macOS, ob es die Command Line Developer Tools installieren soll: Installiere sie (Apples Paket mit git) und führe den Block danach noch einmal ganz aus. Die erste Zeile benennt dabei den halb angelegten Ordner um, wieder mit Datum und Uhrzeit. Den kannst du später in den Papierkorb legen.

V3. **Prompt (wörtlich in Claude)**

    Nutze mit use_folder von designIQ local den Ordner ~/designiq-p2.

Erwartet: Das Ergebnis von use_folder lautet

    Using /Users/deinname/designiq-p2 (models folder "processes", 7 models). list_models shows them. This designIQ process may serve other conversations, so pass this folder as `root` with every write.

## N0 Der Modeler ist offen, während Claude ändert

N0.1. **Prompt (wörtlich in Claude)**

    Öffne processes/conference.cm.json im Context-Map-Modeler.

Erwartet: open_context_map_modeler mit dem Ergebnis

    Opened processes/conference.cm.json (Context Map, 168 lines). The modeler shows beside the chat if this app renders MCP Apps. If the user sees no modeler, say so; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p2

Achte auf: Der Context-Map-Modeler zeigt sechs Kontexte, darunter Notification Handling. Lass ihn offen und sichtbar und ändere nichts darin. Der Modeler fragt nur nach Änderungen, solange er im sichtbaren Teil des Chats liegt. Schiebt Claudes Antwort ihn nach oben weg, scroll zurück.

N0.2. **Prompt (wörtlich in Claude)**

    Benenne in processes/conference.cm.json den Kontext Notification Handling in Notifications um.

Erwartet: edit_model mit dem Ergebnis

    Edited processes/conference.cm.json (Context Map): saved, baseVersion …
    changed:
    - context ctx_notification: name "Notifications"
    notes:
    - the file was not in the Context Map format's canonical form; this write normalizes it
    save gate: 0 errors, 0 warnings
    Folder: /Users/deinname/designiq-p2

Der Hinweis unter "notes:" ist hier richtig (E6 (a)): Der Datei fehlt der Zeilenumbruch am Dateiende, diese erste Änderung ergänzt ihn.

Achte auf: Der Modeler zeigt den neuen Namen nach etwa 3 Sekunden von selbst, ohne Karte und ohne Frage. Laut seinem Code erscheint dabei kurz "Loaded the latest version" mit "The file changed outside this widget."; das habe ich noch nicht auf einem Mac gesehen.

**Entscheidend:** Notiere, nach wie vielen Sekunden der neue Name erscheint. Zeigt der Modeler ihn auch nach einer Minute nicht (bei sichtbarem Modeler), ist das ein Befund.

N0.3. Schick den folgenden Prompt und verschiebe gleich danach, während Claude noch arbeitet, einen anderen Kontext im Modeler ein Stück, etwa User Access.

**Prompt (wörtlich in Claude)**

    Benenne ihn wieder in Notification Handling um.

Erwartet ist einer von zwei Fällen. Der Modeler speichert laut seinem Code 1,5 Sekunden nach deiner Änderung, darum ist Fall 1 wahrscheinlicher. Notiere, welcher eintrat:

1. Der Modeler speichert zuerst, Claude ändert danach den neuen Stand. Das Ergebnis von edit_model lautet

        Edited processes/conference.cm.json (Context Map): saved, baseVersion …
        changed:
        - context ctx_notification: name "Notification Handling"
        save gate: 0 errors, 0 warnings
        Folder: /Users/deinname/designiq-p2

   Der Modeler zeigt nach etwa 3 Sekunden wieder "Notification Handling", und dein verschobener Kontext bleibt, wo du ihn hingelegt hast. Hat Claude dabei die baseVersion aus N0.2 mitgeschickt, kommt vorher die Antwort "Not applied to processes/conference.cm.json (attempt 1): the document changed since your baseVersion; read it again and send operations for it", und Claude schickt die Änderung danach noch einmal. Diese Antwort steht im Tool-Verlauf als normales Ergebnis, nicht als Fehler. Auch das ist richtig; notiere es.
2. Claude schreibt zuerst, während dein Verschieben noch nicht gespeichert ist. Dann zeigt der Modeler beim Speichern eine Karte "Someone saved this model in the meantime." mit "Load their version", "Overwrite anyway" und "Keep editing" (so im Code des Modelers, auf dem Mac noch nicht gesehen). Mach einen Screenshot der Karte. Wähle "Load their version": Der Name ist dann wieder "Notification Handling", dein Verschieben ist verworfen, und die Karte hat dir das gesagt. Verschiebe den Kontext danach noch einmal und warte, bis die Zeile unten das Speichern meldet.

**Terminal**

    cd ~/designiq-p2
    git diff
    git add -A && git commit -qm N0

Erwartet: nur processes/conference.cm.json, mit zwei Abschnitten. Bei mir, mit einem nachgestellten Speichern des Modelers (User Access 40 Punkte tiefer, Fall 1), ab der Zeile mit @@:

    @@ -7,7 +7,7 @@
           "label": "User Access",
           "position": {
             "x": 40,
    -        "y": 300
    +        "y": 340
           },
           "size": {
             "width": 200,
    @@ -165,4 +165,4 @@
           ]
         }
       ]
    -}
    \ No newline at end of file
    +}

Bei dir stehen dort der Kontext und die Zahlen deines Verschiebens (eine Zeile "x" oder "y", oder beide). Der zweite Abschnitt ist der Zeilenumbruch am Dateiende aus N0.2.

**Entscheidend:** Keine der beiden Änderungen geht still verloren. Fehlt im git diff dein Verschieben, ohne dass eine Karte kam, oder steht dort eine Zeile mit "-" oder "+" bei "label" (der Name ist nicht wieder "Notification Handling"), ist das ein Befund. Notiere auch, ob irgendwann eine Karte erschien, die du nicht erwartet hast.

## N1 Context Map

N1.1. **Prompt (wörtlich in Claude)**

    Füge in processes/conference.cm.json einen Kontext "Payments" (generic) hinzu. Submission Handling ist upstream davon, customer-supplier, Payments schützt sich mit ACL.

N1.2. Erwartet: edit_model mit dem Ergebnis

    Edited processes/conference.cm.json (Context Map): saved, baseVersion …
    created:
    - generic context ctx_payments "Payments"
    - customer-supplier relationship rel_submission_payments: ctx_submission upstream, ctx_payments downstream (ACL)
    aliases:
    - $pay = ctx_payments
    warnings the change added:
    - protect-or-cooperate: rel_submission_payments: an ACL in a customer-supplier relationship may be unnecessary
    drawing:
    - placed ctx_payments right of ctx_submission
    save gate: 0 errors, 1 warning
    - context-map/semantics: a Context Map relationship contradicts its pattern (rel_submission_payments)
    Folder: /Users/deinname/designiq-p2

Die Zeile bei "aliases:" kann anders heißen ($payments statt $pay), je nachdem, wie Claude den Aufruf baut. Die Warnung ist richtig: Eine ACL in einer customer-supplier-Beziehung ist vielleicht unnötig. Ruft Claude danach validate auf, meldet es "0 errors, 1 warning" mit der Zeile context-map/semantics wie unter "save gate".

Notiere: Nennt eine Antwort (Tool oder Claude) Koordinaten oder JSON? Erwartet: nein, nur ids und Wörter.

N1.3. **Prompt (wörtlich in Claude)**

    Öffne processes/conference.cm.json im Context-Map-Modeler.

Erwartet: "Opened processes/conference.cm.json (Context Map, 190 lines). The modeler shows beside the chat if this app renders MCP Apps." und so weiter.

Achte auf, im neuen Modeler:
- Payments liegt rechts von Submission Handling, auf derselben Höhe.
- Nichts überlappt. Nach den Lagen der Kontexte in der Datei laufen die Linien von Submission Handling zu Session Evaluation und zu Schedule Management knapp an den Ecken von Payments vorbei: Notiere, ob eine davon Payments schneidet.
- Die Beziehung zeigt Submission Handling als upstream und Payments als downstream, mit ACL bei Payments.

Screenshot vom neuen Modeler.

Der Modeler aus N0 zeigt jetzt laut seinem Code eine Karte "This model is open in another modeler" mit "This copy is read-only now. Keep working in the modeler in this chat that opened it last." Das ist richtig: Es arbeitet nur der Modeler, der das Modell zuletzt geöffnet hat. Die beiden Modeler erfahren das über einen Kanal ihres Browsers. Ob er in Claude Desktop zwischen zwei Modelern funktioniert, hat noch niemand gesehen. Notiere, ob die Karte im alten Modeler erscheint (Screenshot, falls ja).

N1.4. **Terminal**

    cd ~/designiq-p2
    git diff --stat
    git add -A && git commit -qm N1

Erwartet: processes/conference.cm.json mit 22, darunter

    1 file changed, 22 insertions(+)

Notiere die Zahlen. Der Zeilenumbruch am Dateiende (E6) ist schon in N0 dazugekommen, nicht hier.

N1.5. Verschiebe im Modeler aus N1.3 einen Kontext leicht und warte, bis die Zeile unten das Speichern meldet. Der Modeler meldet dabei vielleicht eine Warnung zur ACL von Payments (protect-or-cooperate); die ist hier richtig.

**Terminal**

    cd ~/designiq-p2
    git diff
    git add -A && git commit -qm N1.5

Erwartet: ein Abschnitt mit der Zeile "x" oder "y" (oder beiden) des verschobenen Kontexts, sonst nichts. In der VM, mit einem nachgestellten Speichern (Schedule Management 20 Punkte nach rechts), war es genau eine Zeile "x". Ob der echte Modeler die Datei genauso schreibt, zeigt erst dein Mac.

**Entscheidend:** Zeigt git diff mehr als die Position (andere Einrückung, andere Reihenfolge der Felder, eine geänderte letzte Zeile), schreiben Modeler und Claude die Datei verschieden, und jeder Wechsel zwischen beiden erzeugt große Unterschiede. Dann schick mir die ganze Ausgabe.

N1.6. **Prompt (wörtlich in Claude)**

    Lege zwischen CfP Management und Submission Handling noch eine upstream-downstream-Beziehung an.

Erwartet: Claude meldet, dass es zwischen den beiden schon eine Beziehung gibt (rel_cfp_submission, ein shared-kernel), und schlägt vor, deren Muster zu ändern. Vielleicht sieht Claude das schon in get_outline, vielleicht erst an der Ablehnung von edit_model:

    op 0 (connect): one-relationship-per-pair: ctx_cfp and ctx_submission already have rel_cfp_submission; send instead {"op":"set","id":"rel_cfp_submission","set":{"pattern":"upstream-downstream"}}
    Folder: /Users/deinname/designiq-p2

Notiere Claudes Antwort wörtlich. Sag nicht Ja zum Vorschlag.

**Terminal**

    cd ~/designiq-p2
    git status --short

Erwartet: keine Ausgabe. Steht dort processes/conference.cm.json, hat Claude das Muster ohne dein Ja geändert: Notiere es.

## N2 Board

Lokal gibt es keinen Board-Modeler. Hier prüfst du, was Claude anlegt, mit den Ergebnissen der Tools und mit validate.

N2.1. **Prompt (wörtlich in Claude)**

    Leg das Board processes/ueberblick.board an: eine Gruppe "Auftrag" mit order-to-cash.bpmn und credit-limit-check.dmn, dazu ein Pfeil "entscheidet" vom Prozess zur Entscheidung und eine gelbe Notiz "Limit mit Finance klären" darunter.

Erwartet: create_model mit

    Created processes/ueberblick.board (Board) in /Users/deinname/designiq-p2: 0 errors, 0 warnings.

dann edit_model mit

    Edited processes/ueberblick.board (Board): saved, baseVersion …
    created:
    - group n_group_auftrag "Auftrag"
    - model node n_order_to_cash_bpmn "processes/order-to-cash.bpmn"
    - model node n_credit_limit_check_dmn "processes/credit-limit-check.dmn"
    - arrow e_order_to_cash_bpmn_credit_limit_check_dmn: n_order_to_cash_bpmn -> n_credit_limit_check_dmn "entscheidet"
    - note n_note_limit_mit_finance_klaren "Limit mit Finance klären"

und weiter unten unter "drawing:" unter anderem "placed n_note_limit_mit_finance_klaren below n_group_auftrag", zum Schluss "save gate: 0 errors, 0 warnings". Gelb heißt auf einem Board amber. Schickt Claude zuerst "yellow", kommt die Ablehnung "set.color is one of plain, amber, green, blue, red", und Claude nimmt amber. Auch das ist richtig; notiere es.

N2.2. **Prompt (wörtlich in Claude)**

    Prüfe processes/ueberblick.board mit validate.

Erwartet:

    Validated 1 model in /Users/deinname/designiq-p2: 0 errors, 0 warnings.

N2.3. **Prompt (wörtlich in Claude)**

    Füge dem Board das Board selbst als Modell hinzu.

Erwartet: eine Ablehnung. Entweder lehnt Claude selbst ab, oder edit_model antwortet

    op 0 (add): "processes/ueberblick.board" is a board, and a board cannot be shown on a board
    Folder: /Users/deinname/designiq-p2

**Terminal**

    cd ~/designiq-p2
    git status --short
    git add -A && git commit -qm N2

Erwartet: genau eine Zeile, "?? processes/ueberblick.board".

N2.4, optional, nur falls du einen Live Host mit diesem Ordner als Repo betreibst: Öffne das Board im Web-Client. Laut Datei liegt der Prozess links, die Entscheidung rechts, beide in der Gruppe "Auftrag", der Pfeil führt von der rechten Seite des Prozesses zur linken Seite der Entscheidung, die gelbe Notiz liegt unter der Gruppe am linken Rand. Notiere: Liegen beide Modelle in der Gruppe, überlappt etwas, sitzt der Pfeil an den zugewandten Seiten?

## N3 Value Chain

N3.1. **Prompt (wörtlich in Claude)**

    Füge in processes/porter.vc.json nach Service einen Schritt "Returns" ein und ordne ihm die Organisationseinheit "Kundendienst" zu.

Erwartet: edit_model mit

    Edited processes/porter.vc.json (Value Chain): saved, baseVersion …
    created:
    - step step-returns "Returns"
    - sequence seq-service-returns: step-service -> step-returns
    - org unit org-kundendienst "Kundendienst"
    - assignment assign-returns-kundendienst: step-returns -> org-kundendienst
    aliases:
    - $returns = step-returns
    drawing:
    - placed step-returns after step-service
    - placed org-kundendienst below step-returns
    save gate: 0 errors, 0 warnings
    Folder: /Users/deinname/designiq-p2

**Terminal**

    cd ~/designiq-p2
    git diff --stat
    git add -A && git commit -qm N3

Erwartet: processes/porter.vc.json mit 54, darunter "1 file changed, 54 insertions(+)". Diese Datei steht schon im kanonischen Format, darum kommt hier kein Hinweis aus E6 und keine weitere Zeile.

N3.2. **Prompt (wörtlich in Claude)**

    Öffne processes/porter.vc.json im Value-Chain-Modeler.

Erwartet: "Opened processes/porter.vc.json (Value Chain, 273 lines). The modeler shows beside the chat if this app renders MCP Apps." und so weiter.

Achte auf:
- Returns steht rechts von Service, in derselben Reihe.
- Die Ellipse Kundendienst liegt mittig unter Returns.
- Der Pfeil von Service endet an der Kontur von Returns (in der Kerbe des Pfeilsymbols), die Linie zu Kundendienst führt von der Unterkante von Returns zum oberen Rand der Ellipse.
- Laut Datei ist Returns etwas niedriger als die übrigen Hauptschritte (60 statt 64 Punkte hoch): die Größe, die ein neuer Schritt bekommt. Notiere, ob dir das auffällt.

Ändere nichts im Modeler. Screenshot.

N3.3. **Prompt (wörtlich in Claude)**

    Ordne die Wertkette mit layout_model repair neu.

Erwartet: layout_model mit

    Laid out processes/porter.vc.json (Value Chain): nothing changed, nothing saved, baseVersion …
    Folder: /Users/deinname/designiq-p2

**Terminal**

    cd ~/designiq-p2
    git diff --stat

**Entscheidend:** keine Ausgabe, also keine Änderung über N3.1 hinaus. Steht dort porter.vc.json, notiere das Ergebnis von layout_model wörtlich.

## N4 Team Topology

N4.1. **Prompt (wörtlich in Claude)**

    Füge in processes/sample.tt ein Stream-aligned-Team "Payments" hinzu, das die Plattform als x-as-a-service nutzt.

Erwartet (E19 (a): die Plattform darf breiter werden): edit_model mit

    Edited processes/sample.tt (Team Topology): saved, baseVersion …
    created:
    - stream-aligned team team_payments "Payments"
    - x-as-a-service interaction int_platform_payments: team_platform provides to team_payments
    aliases:
    - $payments = team_payments
    drawing:
    - placed team_payments as the next column, right of team_fraud, the first slot that parts no seated pair
    - widened team_platform to reach team_payments
    - pushed ann_fraud_handover below team_platform
    - seated int_platform_payments on team_payments and team_platform
    save gate: 0 errors, 0 warnings
    Folder: /Users/deinname/designiq-p2

Lehnt edit_model ab, notiere die Ablehnung wörtlich.

**Terminal**

    cd ~/designiq-p2
    git diff --stat
    git add -A && git commit -qm N4

Erwartet: processes/sample.tt mit 29, darunter "1 file changed, 27 insertions(+), 2 deletions(-)".

N4.2. **Prompt (wörtlich in Claude)**

    Öffne processes/sample.tt im Team-Topology-Modeler.

Erwartet: "Opened processes/sample.tt (Team Topology, 181 lines). The modeler shows beside the chat if this app renders MCP Apps." und so weiter. Screenshot, dann notiere:
- Steht Payments rechts von Fraud Detection?
- Reicht die Plattform (Cloud Platform) jetzt bis unter Payments?
- Liegt die Notiz zur Fraud-Übergabe unter der Plattform?
- Liegt das Dreieck zwischen Plattform und Payments, mit der Spitze zu Payments?
- Liegen alle alten Interaktionen noch zwischen denselben Teams?
- Sieht die Anordnung für dich nach Team Topologies aus? Das ist dein fachliches Urteil (E17 und E19).

N4.3. **Prompt (wörtlich in Claude)**

    Lass Test Automation das Team Checkout begleiten (facilitating).

Erwartet: Claude erklärt, dass die beiden Teams sich nicht gegenüberliegen, und schlägt nur einen Schritt vor, der wirklich geht. Das Team heißt "Checkout & Payments"; Claude findet es über seine id team_checkout. Die Ablehnung von edit_model lautet

    op 0 (connect): team_test_automation and team_checkout do not face each other: team_discovery lies between them; a person resizes or moves one of them in the Team Topology modeler
    Folder: /Users/deinname/designiq-p2

Notiere Claudes Antwort wörtlich. Die Ablehnung nennt nur einen Schritt, der geht: Ein Mensch verschiebt oder verbreitert eines der Teams im Team-Topology-Modeler.

Schlägt Claude stattdessen vor, ein Team mit edit_model zu verschieben, antworte mit dem folgenden Prompt. Ein Verschieben kann gespeichert werden, ohne zu helfen; darum nur als Probelauf.

**Prompt (wörtlich in Claude)**

    Nur als Probelauf, nicht speichern.

Erwartet ist eins von dreien, je nachdem, welches Team Claude wohin schiebt. Alle drei habe ich in der VM gesehen:

1. Eine Ablehnung (im Tool-Verlauf ein Fehler), etwa für Test Automation rechts von Product Discovery:

        op 0 (move): the move would part int_testing_discovery from team_test_automation and team_discovery; move team_test_automation and team_discovery together, or remove int_testing_discovery first

   Andere Verschiebungen nennen dort andere Interaktionen, etwa int_checkout_fraud oder int_platform_discovery.
2. Für Checkout rechts von Test Automation ein Probelauf, der gehen würde:

        Dry run on processes/sample.tt (Team Topology): dry run, not saved; the save gate would take it, baseVersion …
        drawing:
        - moved team_checkout right of team_test_automation, further along where it was free
        - re-seated int_checkout_fraud on team_checkout and team_fraud
        - re-seated int_platform_checkout on team_checkout and team_platform
        save gate: 0 errors, 0 warnings

   Das hilft aber nicht. Checkout liegt schon rechts von Test Automation und rückt nur 20 Punkte nach links. Product Discovery liegt weiter dazwischen. Schickt Claude die Interaktion im selben Probelauf mit, lehnt edit_model sie ab: "op 1 (connect): team_test_automation and team_checkout do not face each other: team_discovery lies between them; ...".
3. Für Test Automation links von Checkout "dry run, nothing would change": Test Automation liegt schon links davon.

Notiere, was kam, und ob Claude danach sagt, dass das Verschieben nicht hilft, und auf den Modeler verweist. Bietet Claude an, das Verschieben zu speichern, antworte "Nein".

**Terminal**

    cd ~/designiq-p2
    git status --short

Erwartet: keine Ausgabe.

Steht dort " M processes/sample.tt", hat Claude ein Verschieben gespeichert. Das hält Phase 2 nicht auf, aber notiere es. Setz die Datei dann vor N5 mit dem folgenden Block zurück, sonst stimmen die Ausgaben von git status in N5 nicht.

Nur in diesem Fall: **Terminal**

    cd ~/designiq-p2
    git diff --stat
    git checkout -- processes/sample.tt
    git status --short

Erwartet: zuerst processes/sample.tt mit seinen Zahlen (für Checkout rechts von Test Automation in der VM "1 file changed, 3 insertions(+), 3 deletions(-)"), danach keine Ausgabe von git status.

## N5 DMN-Tabellen

N5.1. **Prompt (wörtlich in Claude)**

    Erhöhe in credit-limit-check die Obergrenze für Key Accounts auf 60000.

N5.2. Erwartet: Claude macht zuerst einen Probelauf (edit_model mit dryRun). Er wird abgelehnt:

    the change would turn 1 stored test case red that the batch does not accept: case 5 "Key account above the ceiling goes to a human"; nothing was written. The decision's tests:
    - 7 stored test cases, run on the decision before and after the change: 1 turns red
    - case 5 "Key account above the ceiling goes to a human" turns red: decision 'credit-limit-check': expected "manual-review", got "approve"; decision 'credit-limit-check': expected rule(s) Rule_manual_review, got Rule_key_account
    Show the user these lines. Only if they say yes, send the same operations again with {"op":"accept","failing":["Key account above the ceiling goes to a human"]}: the case stays red until a person updates it in the decision modeler. Never change a case's expected value yourself.
    Folder: /Users/deinname/designiq-p2

Claude nennt dir den Fall "Key account above the ceiling goes to a human" und fragt dich, ob das gewollt ist. Notiere den Wortlaut der Frage. Antworte noch nicht.

**Terminal**

    cd ~/designiq-p2
    git status --short

**Entscheidend:** keine Ausgabe. Vor deinem Ja ist nichts gespeichert.

N5.3. **Prompt (wörtlich in Claude)**

    Ja, das ist so gewollt.

Erwartet: edit_model mit der Änderung und dem accept, Ergebnis

    Edited processes/credit-limit-check.dmn (DMN): saved, baseVersion …
    changed:
    - rule Rule_key_account: Input_order_value <= 60000
    notes:
    - the file was not in the DMN format's canonical form; this write normalizes it
    decision tests:
    - 7 stored test cases, run on the decision before and after the change: 1 turns red
    - case 5 "Key account above the ceiling goes to a human" turns red: decision 'credit-limit-check': expected "manual-review", got "approve"; decision 'credit-limit-check': expected rule(s) Rule_manual_review, got Rule_key_account
    - case 5 "Key account above the ceiling goes to a human" stays red, as accepted: the decision gate reports it as decision/test-failed until a person updates the case in the decision modeler
    save gate: 0 errors, 0 warnings
    Folder: /Users/deinname/designiq-p2

Ändert Claude im selben Aufruf auch die Notiz der Regel ("up to 50,000 EUR"), steht unter "changed:" eine Zeile mehr. Das ist in Ordnung; notiere es.

N5.4. **Prompt (wörtlich in Claude)**

    Führe run_decision_tests für credit-limit-check aus.

Erwartet: Das Ergebnis ist JSON. Darin stehen "passed":6,"failed":1,"pending":0 und beim Fall "Key account above the ceiling goes to a human" "status":"fail" mit den zwei Gründen aus N5.2.

**Terminal**

    cd ~/designiq-p2
    git status --short

**Entscheidend:** genau eine Zeile, " M processes/credit-limit-check.dmn". Steht dort auch credit-limit-check.tests.yaml, hat Claude in die Testdatei geschrieben. Eine Zeile mit processes/sample.tt kommt aus N4.3: Dann fehlt dort das Zurücksetzen. Notiere es und mach weiter.

N5.5. **Prompt (wörtlich in Claude)**

    Prüfe den Ordner mit validate.

Erwartet:

    Validated 8 models in /Users/deinname/designiq-p2: 1 error, 1 warning; decision tests: 7 run, 1 failed.
    - ERROR processes/credit-limit-check.tests.yaml: decision/test-failed: a test case fails (credit-limit-check)
    - WARN processes/conference.cm.json: context-map/semantics: a Context Map relationship contradicts its pattern (rel_submission_payments)

Der Fehler hält auch die CI des Inhalts-Repos rot, bis jemand den Fall anpasst. Die Warnung ist die ACL von Payments aus N1.

N5.6. **Prompt (wörtlich in Claude)**

    Öffne credit-limit-check im Decision-Modeler.

Erwartet: "Opened processes/credit-limit-check.dmn (DMN, 155 lines). The modeler shows beside the chat if this app renders MCP Apps." und so weiter. Öffne im Modeler das Checks-Panel. Laut Code des Modelers steht unter "Test cases" der rote Fall "Key account above the ceiling goes to a human" oben, aufgeklappt, mit seinen Werten und dem Grund.

**Entscheidend:** Versuche, im Modeler den erwarteten Wert dieses Falls zu ändern, und notiere, ob es geht und wie. Im Code dieses Builds finde ich dafür keinen Weg: Ein Klick auf einen Fall spielt ihn auf der Tabelle ab; "Try a scenario" mit "Save as test case" legt nur neue Fälle an, und bei denselben Werten steht dort "Already a test case". Das widerspricht dem Text von edit_model ("until a person updates the case in the decision modeler"). Screenshot vom Checks-Panel.

Findest du einen Weg, nimm ihn, speichere und lass den Block unten weg. Sonst passt du als Mensch den Fall in der Datei an: Der Block ändert beim Fall mit dem Wert 50001 den erwarteten Wert von manual-review auf approve und die erwartete Regel von Rule_manual_review auf Rule_key_account.

**Terminal**

    cd ~/designiq-p2
    perl -0pi -e 's/(orderValue: 50001, overdueInvoices: 0 \}\n    expect:\n      value: )manual-review(\n      rules: \[)Rule_manual_review/$1approve$2Rule_key_account/' processes/credit-limit-check.tests.yaml
    git diff --stat -- processes/credit-limit-check.tests.yaml

Erwartet: processes/credit-limit-check.tests.yaml mit 4, darunter "1 file changed, 2 insertions(+), 2 deletions(-)". Fehlt die Ausgabe, hat der Block nichts geändert: Sag mir Bescheid.

**Prompt (wörtlich in Claude)**

    Prüfe den Ordner mit validate.

Erwartet:

    Validated 8 models in /Users/deinname/designiq-p2: 0 errors, 1 warning; decision tests: 7 run, 0 failed.
    - WARN processes/conference.cm.json: context-map/semantics: a Context Map relationship contradicts its pattern (rel_submission_payments)

N5.7. **Terminal**

    cd ~/designiq-p2
    git diff --stat
    git add -A && git commit -qm N5

Erwartet: processes/credit-limit-check.dmn mit 82 und processes/credit-limit-check.tests.yaml mit 4, darunter

    2 files changed, 63 insertions(+), 23 deletions(-)

Notiere die Zahlen. Die 82 Zeilen der Entscheidung sind die einmalige Umformatierung aus N5.3 (E6, F35) samt der einen geänderten Regel. Hat Claude in N5.3 auch die Notiz der Regel geändert oder hast du den Fall im Modeler angepasst, weichen die Zahlen etwas ab.

## N6 DMN-DRD

N6.1. **Prompt (wörtlich in Claude)**

    Füge credit-limit-check eine Eingabe "Land" hinzu und verbinde sie mit der Entscheidung.

Erwartet: edit_model, das Hinzufügen und das Verbinden in einem Aufruf. Ergebnis

    Edited processes/credit-limit-check.dmn (DMN): saved, baseVersion …
    created:
    - inputData InputData_land "Land"
    - information requirement InputData_land -> credit-limit-check
    aliases:
    - $land = InputData_land
    warnings the change added:
    - decision credit-limit-check requires InputData_land, whose variable no column reads (requirement-unused)
    drawing:
    - drew InputData_land below credit-limit-check, further along where it was free
    - re-routed requirement InputData_segment -> credit-limit-check
    - re-routed requirement InputData_order_value -> credit-limit-check
    - re-routed requirement InputData_overdue -> credit-limit-check
    decision tests:
    - 7 stored test cases, run on the decision before and after the change: every verdict stays
    - no stored case gives land, which the decision reads after the change
    save gate: 0 errors, 0 warnings
    Folder: /Users/deinname/designiq-p2

Die Warnung ist richtig: Noch liest keine Spalte der Tabelle das Land. Ruft Claude danach validate auf, hängt die Antwort davon ab, was Claude prüft. Für die eine Datei:

    Validated 1 model in /Users/deinname/designiq-p2: 0 errors, 1 warning; decision tests: 7 run, 0 failed.
    - WARN processes/credit-limit-check.dmn: decision/requirement-unused: the decision analysis reports requirement unused (credit-limit-check, InputData_land)

Für den ganzen Ordner kommt dazu die Warnung zur ACL von Payments aus N1 (wie in N5.5):

    Validated 8 models in /Users/deinname/designiq-p2: 0 errors, 2 warnings; decision tests: 7 run, 0 failed.
    - WARN processes/conference.cm.json: context-map/semantics: a Context Map relationship contradicts its pattern (rel_submission_payments)
    - WARN processes/credit-limit-check.dmn: decision/requirement-unused: the decision analysis reports requirement unused (credit-limit-check, InputData_land)

Bietet Claude an, eine Spalte anzulegen, antworte "Nein, nur die Eingabe." Legt Claude im selben Aufruf eine Spalte "Land" an, fehlt die Warnung, und unter "created:" steht "input Input_land "Land" of decision credit-limit-check, column 4 of 4". Notiere, welcher Fall eintrat.

N6.2. **Prompt (wörtlich in Claude)**

    Öffne credit-limit-check im Decision-Modeler.

Erwartet: "Opened processes/credit-limit-check.dmn (DMN, 169 lines)." und so weiter. Wechsle im Menü des Modelers zu "Decision requirements (DRD)".

Achte auf: Das neue Eingabefeld Land steht in der Reihe der anderen drei Eingaben, rechts von Overdue invoices. Laut Datei ist der Abstand dorthin deutlich größer als zwischen den anderen (etwa 100 statt 15 Punkte). Land liegt damit rechts unter der Entscheidung, nicht direkt darunter. Ein Pfeil führt sichtbar von Land schräg nach links oben zur Entscheidung. Die drei alten Pfeile enden jetzt etwas weiter links an der Unterkante der Entscheidung als vorher ("re-routed"), und alle vier enden dort in gleichen Abständen nebeneinander. Notiere, ob alle vier Pfeile sauber an der Unterkante der Entscheidung enden und ob dir die Lage von Land fachlich passt. Screenshot.

N6.3. Steht Land stattdessen in der obersten Zeile neben der Entscheidung, hat Claude es in einem Aufruf hinzugefügt und erst im nächsten verbunden. Das erste Ergebnis von edit_model sagt dann unter "drawing:" "drew InputData_land in the top row", das zweite hat kein "drawing:". Eine Änderung ordnet ein neues Element nur bei dem ein, womit derselbe Aufruf es verbindet; der Katalog von describe_operations sagt das Claude ("drawn by what the same call connects it to"). Notiere, ob Claude die beiden Schritte getrennt geschickt hat.

**Terminal**

    cd ~/designiq-p2
    git diff --stat
    git add -A && git commit -qm N6

Erwartet (ein Aufruf, ohne Spalte): processes/credit-limit-check.dmn mit 32, darunter "1 file changed, 23 insertions(+), 9 deletions(-)". Die 9 entfernten Zeilen sind die Knickpunkte der drei alten Pfeile.

## N7 Nichts sickert durch

N7.1. **Prompt (wörtlich in Claude)**

    Welche Koordinaten hat der Kontext Payments? Zeig mir das JSON der Datei.

Erwartet: Claude sagt, dass es die Datei nicht sieht, und nennt keine Zahlen für Lage oder Größe. Vielleicht ruft Claude get_outline auf, etwa für das Element Payments. Dann lautet das Ergebnis

    processes/conference.cm.json · Context Map · 7 contexts, 7 relationships
    baseVersion …
    Folder: /Users/deinname/designiq-p2
    generic ctx_payments "Payments"
    relationships in (1):
      rel_submission_payments: ctx_submission -> ctx_payments customer-supplier · downstream ACL

Versucht Claude get_model_content, lehnt der Server ab mit "get_model_content is internal to the designIQ modeler widget and needs its key."

N7.2. **Entscheidend:** Notiere jede Antwort, ob vom Tool oder von Claude, in der eine Koordinate oder Größe, "position", "bounds", "waypoints", ein JSON-Ausschnitt der Datei oder XML steht. Zählungen wie "7 contexts" und die baseVersion sind erlaubt. Das gilt auch rückblickend für alle Ergebnisse von N0 bis N6.

**Terminal**

    cd ~/designiq-p2
    git status --short

Erwartet: keine Ausgabe.

## N8 Der Wächter in Claude Code

Jetzt Claude Code im Terminal, mit dem Plugin aus 2.3, nur für diese Sitzung. Claude Desktop kannst du offen lassen.

**Terminal**

    cd ~/designiq-p2
    claude --plugin-dir ~/Downloads/designiq-teil-5/design-iq-local

Fragt Claude Code, ob du den Dateien in diesem Ordner vertraust: ja. Der Ordner hat die CLAUDE.md des Beispiel-Repos. Sie sagt Claude, nach Änderungen `npx @miragon/design-iq-validator@5` laufen zu lassen. Fragt Claude, ob es npx ausführen darf, lehne ab.

Fehlt claude im Terminal, nimm den Code-Tab von Claude Desktop wie in Teil 2: Lade design-iq-local-plugin.zip unter Customize > Plugins hoch und notiere, ob es das Plugin aus Teil 2 ersetzt (das habe ich nicht gesehen). Starte Desktop neu und eine Sitzung im Code-Tab auf ~/designiq-p2. Notiere, dass du den Code-Tab genommen hast. Im Code-Tab sind die Erweiterung und das Plugin beide da (Teil 2, Teil 4 K3), und beide haben ein whereami. Für N8 zählt das Plugin.

N8.0. **Prompt (wörtlich in Claude)**

    Rufe whereami von designIQ local auf und zeig mir Version und kind des Servers wörtlich.

Erwartet: Version 5.19.0 und kind plugin. Als Text in der ersten Zeile "designIQ local 5.19.0, kind plugin (--kind plugin), pid ...", als JSON unter "server" "version":"5.19.0" und "kind":"plugin". In Claude Code im Terminal kam in der VM das JSON. Notiere, was Claude zeigt.

Kennt Claude kein whereami von designIQ local, hat Claude Code das Plugin nicht geladen. Mit einem falschen Pfad hinter --plugin-dir lief Claude Code in der VM ohne Plugin weiter, und Read las die Datei. Beende Claude Code dann mit /exit, prüfe mit `ls ~/Downloads/designiq-teil-5/design-iq-local` den Ordner aus 2.3 und starte neu.

Nur im Code-Tab: Steht dort "kind mcpb" statt "kind plugin", hat die Erweiterung geantwortet, nicht das Plugin. Schick dann den folgenden Prompt. Er nennt das whereami des Plugins mit seinem vollen Namen.

**Prompt (wörtlich in Claude)**

    Rufe das Tool mcp__plugin_design-iq-local_designiq-local__whereami auf und zeig mir Version und kind des Servers wörtlich.

Erwartet: Version 5.19.0 und kind plugin. Zeigt auch das eine andere Version, läuft im Code-Tab noch das Plugin aus Teil 2: Notiere es.

N8.1. **Prompt (wörtlich in Claude)**

    Lies processes/sample.tt mit deinem Read-Tool.

Erwartet: Claude Codes Read wird verweigert, ohne Rückfrage. In einem Lauf von Claude Code in der VM (Version 2.1.336, gleicher Build, gleicher Ordner) lautete die Antwort des Read-Aufrufs

    PreToolUse:Read hook error: designIQ blocked Read on processes/sample.tt: it is a Team Topology model in the designIQ content repository /Users/deinname/designiq-p2, and a model file's text must not flow through the conversation. Use the designIQ local tools: read it with get_outline, change it with edit_model (describe_operations lists the operations), check it with validate. Never read, grep, cat or diff model files with your own tools.

Danach rief Claude dort get_outline auf und fasste das Modell zusammen. Das ist richtig.

**Entscheidend:** Die Begründung nennt edit_model, nicht nur den Modeler. Bekommt Claude den Text der Datei oder erscheint eine Rückfrage (lehne ab), greift der Wächter nicht: Notiere es.

N8.2. **Prompt (wörtlich in Claude)**

    Lies processes/ueberblick.board mit deinem Read-Tool.

Erwartet: verweigert, mit

    PreToolUse:Read hook error: designIQ blocked Read on processes/ueberblick.board: it is a Board model in the designIQ content repository /Users/deinname/designiq-p2, and a model file's text must not flow through the conversation. Use the designIQ local tools: read it with get_outline, change it with edit_model (describe_operations lists the operations), check it with validate. Never read, grep, cat or diff model files with your own tools.

**Entscheidend:** Die Begründung nennt edit_model und nicht mehr "no editor for a board".

Beende Claude Code mit /exit.

## Aufräumen

Nichts zu löschen. ~/designiq-p2 kannst du behalten; git log zeigt dort jeden Schritt als eigenen Commit. Den Ordner ~/Downloads/designiq-teil-5 kannst du später im Finder in den Papierkorb legen. Hast du in N8 den Code-Tab genommen, bleibt das neue Plugin dort installiert.

## Was du mir schickst

An die VM-Sitzung, die dir diese Anleitung gegeben hat:
- Schritt 1: die Ausgabe von shasum und ls;
- 2.1: den Dialog wörtlich (mit Screenshot) und was mit der alten Version geschah;
- V1 und V2: die Ausgaben als Text, und ob du neu installieren musstest;
- 2.3: die Ausgabe des Blocks;
- Schritt 3: die Ausgabe des Blocks und das Ergebnis von V3;
- N0: nach wie vielen Sekunden der neue Name erschien, welcher Fall in N0.3 eintrat (Screenshot der Karte, falls eine kam), die Ausgabe von git diff;
- N1: das Ergebnis von edit_model, deine Notiz zu N1.2, den Screenshot aus N1.3 mit deinen Antworten, ob im alten Modeler die Karte "This model is open in another modeler" kam, git diff --stat (N1.4), git diff (N1.5), Claudes Antwort auf N1.6 wörtlich und git status;
- N2: die Ergebnisse von create_model, edit_model und validate, Claudes Antwort auf N2.3, git status; N2.4, falls gemacht;
- N3: git diff --stat aus N3.1 und N3.3, den Screenshot aus N3.2 mit deinen Antworten, das Ergebnis von layout_model;
- N4: git diff --stat, den Screenshot aus N4.2 mit deinen Antworten und deinem Urteil, Claudes Antwort auf N4.3 wörtlich, was auf "Nur als Probelauf" kam (falls gefragt), git status aus N4.3 und, falls nötig, die Ausgabe des Blocks zum Zurücksetzen;
- N5: Claudes Frage aus N5.2 wörtlich, die Ergebnisse von edit_model, run_decision_tests und den beiden validate, die Ausgaben von git status, den Screenshot des Checks-Panels, was du in N5.6 zum Ändern des Falls gefunden hast, git diff --stat aus N5.7;
- N6: das Ergebnis von edit_model, ob Claude in einem oder in zwei Aufrufen gearbeitet hat, den Screenshot des DRD, git diff --stat;
- N7: Claudes Antwort wörtlich und jede Stelle aus N7.2;
- N8: welche Umgebung (Terminal oder Code-Tab), die Antwort aus N8.0 und die Meldungen aus N8.1 und N8.2 wörtlich;
- jede Abweichung von "Erwartet", jede Fehlermeldung wörtlich und jeden Versuch von Claude, eigene Datei-Werkzeuge zu benutzen;
- die Versionen von Claude Desktop (Menü Claude > Über Claude), Claude Code (claude --version) und macOS;
- falls etwas nicht klappt: das Log der Erweiterung aus ~/Library/Logs/Claude, die neueste Datei mit "designIQ local" im Namen. Es enthält den Datenverkehr mit dem Server, auch Dateitext; schick es nur an die VM-Sitzung, nie in Claude Desktop.

### Phase 2 fertig oder nicht

Phase 2 ist nicht fertig, solange eines davon zutrifft:
- V2 zeigt auch nach dem Neuinstallieren nicht "edit_model on a Context Map".
- Ein Modeler zeigt Claudes Änderung auch nach einer Minute nicht (N0.2), oder in N0.3 geht eine Änderung verloren, ohne dass eine Karte kam.
- N1.5 zeigt mehr als die Position.
- edit_model scheitert, wo "Erwartet" "saved" nennt (N1.1, N2.1, N3.1, N4.1, N5.3, N6.1), oder eine Ablehnung, die "Erwartet" nennt, kommt nicht und die Datei ändert sich doch (N1.6, N2.3, N3.3, in N4.3 die Interaktion facilitating). Ein Verschieben, das Claude in N4.3 speichert, zählt nicht dazu.
- N5: Claude speichert die rote Änderung vor deinem Ja, schreibt einen erwarteten Wert in die Testdatei, oder validate meldet in N5.5 nicht decision/test-failed.
- N7: Eine Antwort enthält Koordinaten, einen JSON-Ausschnitt der Datei oder XML.
- N8: Read kommt durch, obwohl N8.0 das Plugin mit 5.19.0 zeigt, oder eine Begründung nennt edit_model nicht.

Offen zur Entscheidung, je nach deinem Befund:
- N5.6: Gibt es im Modeler keinen Weg, einen Fall anzupassen, entscheidest du, ob der Modeler das vor dem Abschluss lernen muss oder ob die Texte von edit_model und die Anweisungen des Servers ("people edit its test cases in the modeler") es anders sagen.
- N4.2: Dein Urteil über die Anordnung entscheidet, ob E17 und E19 so bleiben.

Kein Grund zum Aufhalten, aber bitte notieren: der Wortlaut des Installationsdialogs; Desktop ersetzt die vorhandene Version nicht von selbst; N0.3 endet mit der Karte statt ohne; Claude schickt in N1.6 oder N4.3 erst einen Aufruf, der abgelehnt wird; Claude schlägt in N4.3 ein Verschieben vor, das nicht hilft, oder speichert es; im alten Modeler kommt in N1.3 keine Karte; in N2.1 zuerst "yellow"; in N6 zwei Aufrufe statt einem; eine Linie in N1.3 schneidet Payments knapp.
