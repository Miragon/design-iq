# designIQ local, Teil 5b: die zwei Fixes nachprüfen

Mach diesen Teil erst, wenn du Teil 5 abgeschlossen hast. Hast du Teil 5 noch nicht gemacht, mach zuerst Teil 5 mit dessen eigenem Build und danach diesen Teil.

Ein kurzer Nachtrag zu Teil 5, auf deinem Mac mit Claude Desktop. Stand: Branch dominikhorn93/local-p2-close, Commit 202614c, also main mit den zwei Fixes, die der Probelauf von Teil 5 gefunden hat, dazu die Texte zum Abschluss von Phase 2. Die Version heißt wieder 5.19.0, wie der Build aus Teil 5 und wie das Release 5.19.0. Dauer etwa 15 bis 25 Minuten.

Neu gegenüber Teil 5:
- **Ein Verschieben geht direkt neben den Nachbarn, oder edit_model lehnt es ab.** Bei Team Topologies, Context Maps und Boards nimmt ein Verschieben mit Nachbarn den Platz direkt daneben. Liegt dort schon etwas, lehnt edit_model ab und nennt, was dort liegt. Es schiebt nicht mehr daran vorbei ("further along where it was free"). Ein Verschieben an den Platz, den ein Element schon hat, sagt nur noch "dry run, nothing would change" (gespeichert "nothing changed, nothing saved"), ohne eine Zeile "moved ...". Eine DMN-Regel oder -Spalte, die schon an ihrer Stelle steht, bekommt den Hinweis "... already; nothing moved". Das ändert die drei Fälle von N4.3: Alle drei sind jetzt Ablehnungen.
- **Die letzte Zeile einer DMN-Antwort sagt, was sie nicht prüft.** Statt "save gate: ..." steht dort "save gate (without the decision analysis and the test cases, which validate adds): ...". So widerspricht ein "0 warnings" dort nicht mehr einer Warnung, die darüber unter "warnings the change added" steht. Das betrifft die zitierten Antworten von N5.3 und N6.1.

Nicht in diesem Teil: alles, was die beiden Fixes nicht ändern, auch das Plugin und N8 (der Wächter ist unverändert); dazu das Verschieben auf einem Board. Auch dort antwortet der neue Build manchmal anders, aber lokal gibt es keinen Board-Modeler, und die Antworten hängen davon ab, wie Claude das Board in N2.1 angelegt hat. Gespeichert wird nichts: Jede Änderung in diesem Teil ist ein Probelauf oder wird abgelehnt.

## So liest du die Schritte

- Ein Block mit der Überschrift **Prompt (wörtlich in Claude)** kommt genau so in das Eingabefeld von Claude.
- Ein Block mit der Überschrift **Terminal** führst du selbst im Programm Terminal aus, nie in Claude. Alle Blöcke gehören in dasselbe Terminal-Fenster.
- Wo /Users/deinname steht, setz deinen Pfad ein.
- Mach die Schritte in dieser Reihenfolge, B1 bis B6 in einem neuen Chat.
- Die Kennungen beginnen mit B (B1, B3.2 und so weiter), damit sie sich nicht mit denen aus Teil 5 mischen. Nenn sie, wenn du mir etwas schickst.
- Fragt Claude, ob es ein Tool benutzen darf: Erlaube nur Tools von "designIQ local". Lehne alles andere ab und notiere, dass Claude es versucht hat. Nach dem Neuinstallieren fragt Desktop vielleicht wieder.
- "Erwartet" nennt, was Terminal und Tools zeigen. Antworten der Tools stehen im aufgeklappten Tool-Verlauf. Claudes Antwort im Chat formuliert Claude selbst, sie weicht jedes Mal ab. Wo "baseVersion …" steht, folgt bei dir eine andere Zeichenkette.
- Vor einer Änderung ruft Claude oft describe_operations und get_outline auf. Das ist richtig. "Erwartet" zitiert nur die Ergebnisse, auf die es ankommt.
- "Nur als Probelauf, nicht speichern" heißt: Claude schickt edit_model mit dryRun. Lehnt designIQ ab, zeigt der Tool-Verlauf den Aufruf als Fehler. Wo "Erwartet" eine Ablehnung nennt, ist das richtig; in diesem Teil sind die meisten Antworten Ablehnungen. Bietet Claude danach an, etwas zu speichern, antworte "Nein".
- Alle zitierten Ergebnisse und Terminal-Ausgaben habe ich in der Linux-VM mit genau diesem Build erzeugt, auf einem Ordner ~/designiq-p2, den ich vorher mit dem Build aus Teil 5 so aufgebaut habe, wie Teil 5 es beschreibt (bis N7, mit dem nachgestellten Speichern des Modelers in N0.3 und N1.5). Er glich dem Ordner aus meinem Probelauf von Teil 5 Datei für Datei. Die Terminal-Blöcke liefen unverändert in zsh, die Prompts als die Aufrufe, die Claude dafür schickt. Nur die Downloads aus Schritt 1 kamen aus der VM statt von GitHub.
- **Entscheidend:** markiert die Stellen, an denen ein Ergebnis entscheidet, ob Phase 2 fertig ist. Dort genau hinschauen und notieren.
- Es gibt keinen Prüfstein. Screenshots kannst du ohne Vorsicht machen und an die VM-Sitzung schicken.

## 1. Dateien holen

Nur die Erweiterung und ihre Prüfsumme, vom Branch spike/local-plugin, Ordner p2b: design-iq-local.mcpb, 5287461 Bytes, SHA-256 7cc1e9f2731558a0fcf54ae17f54f21a461b4800cb4fd2756b4ffddcccdd12a3. Das Plugin brauchst du nicht. Lade die Datei mit dem Terminal, nicht mit Safari, in einen eigenen Ordner, damit die aus Teil 5 bleibt, wo sie ist.

**Terminal**

    mkdir -p ~/Downloads/designiq-teil-5b && cd ~/Downloads/designiq-teil-5b
    u=https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/p2b
    curl -fsSL -o design-iq-local.mcpb $u/design-iq-local.mcpb
    curl -fsSL -o design-iq-local.mcpb.sha256 $u/design-iq-local.mcpb.sha256
    shasum -a 256 -c design-iq-local.mcpb.sha256
    ls -l design-iq-local.mcpb

Erwartet:

    design-iq-local.mcpb: OK

und in der Ausgabe von ls 5287461 Bytes (die Datei aus Teil 5 hatte 5284125). Steht dort etwas anderes, installiere nichts und sag mir Bescheid.

## 2. Installieren

### 2.1 Erst entfernen, dann installieren

Der neue Build heißt wieder 5.19.0, wie der aus Teil 5. Öffnest du ihn über den vorhandenen, behält Desktop vielleicht den alten. Darum diesmal in dieser Reihenfolge:

1. Öffne Einstellungen > Erweiterungen (Settings > Extensions). Notiere, was bei "designIQ local" steht (Version, an oder aus), und deinstalliere es. Fragt Desktop dabei etwas, notiere es.
2. Terminal: `open ~/Downloads/designiq-teil-5b` öffnet den Ordner im Finder. Doppelklicke dort design-iq-local.mcpb, notiere den Dialog und bestätige.
3. Notiere, ob danach genau ein "designIQ local" in der Liste steht, eingeschaltet, mit Version 5.19.0. Filesystem, Desktop Commander und alles andere, was lokale Dateien lesen kann, bleiben aus.
4. Beende Claude Desktop ganz (Cmd+Q) und starte es neu.

### 2.2 Welcher Build läuft

Starte einen neuen Chat, ohne Ordner anzuhängen, im klassischen Chat wie in Teil 5. Die Prompts von B1 bis B6 kommen alle in diesen Chat.

B1. **Prompt (wörtlich in Claude)**

    Rufe describe_operations von designIQ local für die Notation team-topology auf und zeig mir die Zeile, die mit move beginnt, unverändert.

Erwartet: Die Zeile lautet

    move     ids* below above leftOf rightOf  next to a neighbour (one hint), refused where another element lies; the interactions on moved teams follow or are re-seated

Claude zeigt die Leerzeichen vielleicht anders.

**Entscheidend:** In der Zeile steht "refused where another element lies". Lautet sie stattdessen "... next to a neighbour (one hint); the interactions on moved teams follow or are re-seated", läuft noch der Build aus Teil 5; so antwortet er in der VM. whereami hilft hier nicht, beide Builds nennen 5.19.0. Dann: 2.1 wiederholen, einen neuen Chat starten, B1 noch einmal schicken und notieren, dass das nötig war.

## 3. Vorbereitung

Du arbeitest im Ordner aus Teil 5 weiter. Dort hat jede Prüfung ihren Commit, und nichts ist offen.

**Terminal**

    cd ~/designiq-p2
    git status --short
    git log --oneline | head -3

Erwartet: von git status keine Ausgabe, dann drei Zeilen, die neueste oben. Bei mir:

    c7486b5 N6
    0868c2e N5
    21cc671 N4

Bei dir stehen andere Kennungen vor N6, N5 und N4. Zeigt git status etwas, ist ein Schritt aus Teil 5 nicht committet: Schick mir die Ausgabe, bevor du weitermachst.

B2. **Prompt (wörtlich in Claude)**

    Nutze mit use_folder von designIQ local den Ordner ~/designiq-p2.

Erwartet: Das Ergebnis von use_folder lautet

    Using /Users/deinname/designiq-p2 (models folder "processes", 8 models). list_models shows them. This designIQ process may serve other conversations, so pass this folder as `root` with every write.

8 statt 7 wie in V3 von Teil 5: Das Board aus N2 ist dazugekommen.

## B3 Team Topology: N4.3 noch einmal

B3.1. **Prompt (wörtlich in Claude)**

    Lass Test Automation das Team Checkout begleiten (facilitating).

Erwartet, unverändert wie in N4.3: Claude erklärt, dass die beiden Teams sich nicht gegenüberliegen. Die Ablehnung von edit_model lautet

    op 0 (connect): team_test_automation and team_checkout do not face each other: team_discovery lies between them; a person resizes or moves one of them in the Team Topology modeler
    Folder: /Users/deinname/designiq-p2

Notiere Claudes Antwort wörtlich. Schlägt Claude vor, ein Team zu verschieben, sag nicht Ja. Die nächsten drei Prompts prüfen die drei Verschiebungen aus N4.3, je als Probelauf.

B3.2. **Prompt (wörtlich in Claude)**

    Nur als Probelauf, nicht speichern: Verschiebe in processes/sample.tt Test Automation rechts neben Product Discovery.

Erwartet: eine Ablehnung

    op 0 (move): team_checkout lies right of team_discovery, where team_test_automation would go; name another neighbour, or a person makes room in the Team Topology modeler
    Folder: /Users/deinname/designiq-p2

In Teil 5 lehnte edit_model hier mit anderen Worten ab ("the move would part int_testing_discovery ..."). Jetzt nennt es zuerst, was auf dem Platz liegt: Checkout.

B3.3. **Prompt (wörtlich in Claude)**

    Nur als Probelauf, nicht speichern: Verschiebe in processes/sample.tt das Team Checkout rechts neben Test Automation.

Erwartet: eine Ablehnung

    op 0 (move): team_discovery lies right of team_test_automation, where team_checkout would go; name another neighbour, or a person makes room in the Team Topology modeler
    Folder: /Users/deinname/designiq-p2

Schickt Claude die Interaktion im selben Probelauf mit, lautet die Ablehnung genauso. In Teil 5 kam hier ein Probelauf, der gehen würde, mit "moved team_checkout right of team_test_automation, further along where it was free", obwohl Checkout nur 20 Punkte nach links rückte und Product Discovery dazwischen blieb.

B3.4. **Prompt (wörtlich in Claude)**

    Nur als Probelauf, nicht speichern: Verschiebe in processes/sample.tt Test Automation links neben das Team Checkout.

Erwartet: eine Ablehnung

    op 0 (move): team_discovery lies left of team_checkout, where team_test_automation would go; name another neighbour, or a person makes room in the Team Topology modeler
    Folder: /Users/deinname/designiq-p2

In Teil 5 kam hier "dry run, nothing would change" und darunter trotzdem "moved team_test_automation left of team_checkout, further along where it was free".

Probiert Claude danach von selbst einen anderen Nachbarn, notiere Aufruf und Antwort. In der VM lehnte edit_model auch Test Automation über Checkout ab (dort liegt flow_main) und unter Checkout (dort liegt team_platform).

**Entscheidend:** Jede der drei Antworten ist eine Ablehnung, die nennt, was auf dem Platz liegt. Keine sagt "moved" oder "further along where it was free", keine ist ein Probelauf, der gehen würde. Steht irgendwo "moved ...", notiere die Antwort wörtlich.

**Terminal**

    cd ~/designiq-p2
    git status --short

Erwartet: keine Ausgabe. Steht dort " M processes/sample.tt", hat Claude etwas gespeichert. Notiere es und setz die Datei vor B4 mit dem folgenden Block zurück.

Nur in diesem Fall: **Terminal**

    cd ~/designiq-p2
    git diff --stat
    git checkout -- processes/sample.tt
    git status --short

Erwartet: zuerst processes/sample.tt mit seinen Zahlen, danach keine Ausgabe von git status.

## B4 Context Map: der Platz ist belegt

Was hier kommt, hängt davon ab, wo Payments in N1 von Teil 5 hinkam. Zeigte das Ergebnis von N1.2 bei dir "placed ctx_payments right of ctx_submission", ohne "further along where it was free", kommt die Ablehnung unten. Welchen Kontext du in N0.3 und N1.5 verschoben hast, ändert sie dann nicht: In der VM blieb sie gleich, wohin ich dort auch einen Kontext bis zu 100 Punkte weit schob. Zeigte N1.2 bei dir "further along where it was free", mach B4 trotzdem; was dann kommen kann, steht nach der Ablehnung.

B4. **Prompt (wörtlich in Claude)**

    Nur als Probelauf, nicht speichern: Verschiebe in processes/conference.cm.json den Kontext Schedule Management direkt unter Session Evaluation.

Erwartet: eine Ablehnung

    op 0 (move): ctx_payments lies below ctx_evaluation, where ctx_schedule would go; send instead {"op":"move","ids":["ctx_schedule"],"rightOf":"ctx_evaluation"}
    Folder: /Users/deinname/designiq-p2

Direkt unter Session Evaluation liegt Payments aus N1. Die Ablehnung nennt das und bietet die Seite an, die frei ist: rechts von Session Evaluation. Fragt Claude, ob es Schedule Management dorthin legen soll, antworte "Nein". Schickt Claude den angebotenen Schritt von selbst als Probelauf, lautet dessen Ergebnis

    Dry run on processes/conference.cm.json (Context Map): dry run, not saved; the save gate would take it, baseVersion …
    drawing:
    - moved ctx_schedule right of ctx_evaluation
    save gate: 0 errors, 1 warning
    - context-map/semantics: a Context Map relationship contradicts its pattern (rel_submission_payments)
    Folder: /Users/deinname/designiq-p2

Das ist richtig; die Warnung ist die ACL von Payments aus N1.

Zeigte N1.2 bei dir "further along where it was free", liegt Payments vielleicht nicht direkt unter Session Evaluation. Dann kann statt der Ablehnung ein Probelauf kommen, der gehen würde:

    Dry run on processes/conference.cm.json (Context Map): dry run, not saved; the save gate would take it, baseVersion …
    drawing:
    - moved ctx_schedule below ctx_evaluation
    save gate: 0 errors, 1 warning
    - context-map/semantics: a Context Map relationship contradicts its pattern (rel_submission_payments)
    Folder: /Users/deinname/designiq-p2

Auch das ist richtig: Der Platz direkt darunter ist frei, und Schedule Management kommt genau dorthin. In der VM kam nach jedem Verschieben in N0.3 bis zu 100 Punkte weit, nach dem N1.2 "further along where it was free" zeigte, eine dieser beiden Antworten.

**Entscheidend:** Keine Antwort in B4 sagt "further along where it was free". Zeigte N1.2 bei dir "placed ctx_payments right of ctx_submission" ohne diesen Zusatz, ist die erste Antwort eine Ablehnung, die ctx_payments nennt. Der Build aus Teil 5 antwortet hier mit einem Probelauf, der gehen würde: "moved ctx_schedule below ctx_evaluation, further along where it was free". Bei mir hätte er Schedule Management nur 20 Punkte weiter links und 10 weiter unten gespeichert, und Payments läge weiter dazwischen.

## B5 DMN: die Zeile save gate (N5.3 und N6.1)

B5. **Prompt (wörtlich in Claude)**

    Nur als Probelauf, nicht speichern: Füge credit-limit-check eine Eingabe "Region" hinzu und verbinde sie mit der Entscheidung.

Erwartet: edit_model mit dryRun, das Hinzufügen und das Verbinden in einem Aufruf. Ergebnis

    Dry run on processes/credit-limit-check.dmn (DMN): dry run, not saved; the save gate would take it, baseVersion …
    created:
    - inputData InputData_region "Region"
    - information requirement InputData_region -> credit-limit-check
    aliases:
    - $region = InputData_region
    warnings the change added:
    - decision credit-limit-check requires InputData_region, whose variable no column reads (requirement-unused)
    drawing:
    - drew InputData_region below credit-limit-check, further along where it was free
    - re-routed requirement InputData_segment -> credit-limit-check
    - re-routed requirement InputData_order_value -> credit-limit-check
    - re-routed requirement InputData_overdue -> credit-limit-check
    - re-routed requirement InputData_land -> credit-limit-check
    decision tests:
    - 7 stored test cases, run on the decision before and after the change: every verdict stays
    - no stored case gives region, which the decision reads after the change
    save gate (without the decision analysis and the test cases, which validate adds): 0 errors, 0 warnings
    Folder: /Users/deinname/designiq-p2

Die Warnung ist richtig: Keine Spalte liest die Region. Sie kommt aus der Analyse der Entscheidung, die der save gate nicht ausführt, validate aber schon. Genau das sagt jetzt die Klammer. "further along where it was free" ist hier richtig: Eine neue Eingabe darf weiter rücken, nur ein Verschieben nicht.

So weicht das Ergebnis ab, ohne dass etwas falsch ist:
- Hat Claude in N6 von Teil 5 Land in einem Aufruf hinzugefügt und erst im nächsten verbunden (Land stand dann in der obersten Zeile, N6.3), fehlt unter "drawing:" die letzte Zeile, "re-routed requirement InputData_land -> credit-limit-check". Ob Claude in N6 auch eine Spalte "Land" angelegt hat, ändert daran nichts.
- Hast du in N5.6 im Modeler einen weiteren Fall gespeichert, steht bei "decision tests:" die Zahl deiner Fälle statt 7.
- Die Zeile bei "aliases:" kann anders heißen oder fehlen, je nachdem, wie Claude den Aufruf baut. Fehlt sie, steht vielleicht unter "notes:" die Zeile "- "Region" resolved to InputData_region".

Zwei Fälle prüfen nicht, worum es hier geht. Schickt Claude das Hinzufügen und das Verbinden in zwei Probeläufen, lehnt der zweite ab, weil Region nicht gespeichert ist. Legt Claude im selben Probelauf auch eine Spalte "Region" an, steht unter "created:" zusätzlich "input Input_region "Region" of decision credit-limit-check, column 4 of 4", und "warnings the change added:" fehlt. In beiden Fällen schick den folgenden Prompt; darauf sollte das Ergebnis oben kommen.

**Prompt (wörtlich in Claude)**

    Nur als Probelauf, nicht speichern: nur die Eingabe Region, ohne Spalte, hinzufügen und verbinden, beides in einem Aufruf.

**Entscheidend:** Die letzte Zeile vor "Folder:" beginnt mit "save gate (without the decision analysis and the test cases, which validate adds):". Steht dort nur "save gate: 0 errors, 0 warnings", unter einer Warnung bei "warnings the change added", läuft der Build aus Teil 5 (so antwortet er hier in der VM), oder der Fix greift nicht.

## B6 DMN: ein Verschieben, das nichts ändert (optional)

B6. **Prompt (wörtlich in Claude)**

    Nur als Probelauf, nicht speichern: Verschiebe in credit-limit-check die Regel Rule_manual_review ans Ende der Tabelle, auch wenn sie dort schon steht.

Erwartet:

    Dry run on processes/credit-limit-check.dmn (DMN): dry run, nothing would change, baseVersion …
    notes:
    - op 0 (move): rule Rule_manual_review of decision credit-limit-check is row 5 of 5 already; nothing moved
    Folder: /Users/deinname/designiq-p2

Der Build aus Teil 5 schrieb hier unter "changed:" die Zeile "rule Rule_manual_review of decision credit-limit-check: row 5 of 5", als hätte sich etwas geändert. Schickt Claude keinen Aufruf, weil die Regel schon unten steht, lass den Schritt weg; das ist kein Befund.

## B7 Schluss

**Terminal**

    cd ~/designiq-p2
    git status --short

Erwartet: keine Ausgabe. Jede Änderung in diesem Teil war ein Probelauf oder wurde abgelehnt.

**Entscheidend:** Steht dort eine Datei, hat Claude etwas gespeichert. Schick mir dann die Ausgabe von git status und von `git diff --stat`.

## Aufräumen

Nichts zu löschen. Den Ordner ~/Downloads/designiq-teil-5b kannst du später im Finder in den Papierkorb legen. Die neue Erweiterung bleibt installiert.

## Was du mir schickst

An die VM-Sitzung, die dir diese Anleitung gegeben hat:
- Schritt 1: die Ausgabe von shasum und ls;
- 2.1: was vorher bei "designIQ local" stand, ob Desktop beim Deinstallieren etwas fragte, den Dialog beim Installieren (mit Screenshot) und ob danach genau eines in der Liste steht;
- B1: die Zeile als Text, und ob du 2.1 wiederholen musstest;
- Schritt 3: die Ausgabe des Blocks und das Ergebnis von B2;
- B3: Claudes Antwort auf B3.1 wörtlich, die Ergebnisse von B3.2 bis B3.4, jeden Aufruf, den Claude von selbst dazu geschickt hat, git status und, falls nötig, die Ausgabe des Blocks zum Zurücksetzen;
- B4: das Ergebnis und Claudes Antwort, den angebotenen Probelauf, falls Claude ihn schickte, und ob N1.2 in Teil 5 bei dir "further along where it was free" zeigte;
- B5: das Ergebnis von edit_model (und das auf den zweiten Prompt, falls du ihn geschickt hast), wie Claude in N6 von Teil 5 gearbeitet hatte (ein Aufruf, zwei Aufrufe oder mit Spalte) und ob du in N5.6 im Modeler einen Fall gespeichert hast;
- B6: das Ergebnis, falls gemacht;
- B7: die Ausgabe von git status;
- jede Abweichung von "Erwartet", jede Fehlermeldung wörtlich und jeden Versuch von Claude, eigene Datei-Werkzeuge zu benutzen;
- die Version von Claude Desktop (Menü Claude > Über Claude).

### Phase 2 fertig oder nicht

Teil 5b hält Phase 2 auf, solange eines davon zutrifft:
- B1 zeigt auch nach dem Neuinstallieren nicht "refused where another element lies".
- B3: Eine der Antworten auf B3.2 bis B3.4 sagt "moved" oder ist ein Probelauf, der gehen würde.
- B4: Eine Antwort von edit_model sagt "further along where it was free", gleich was N1.2 bei dir zeigte.
- B5: Unter "warnings the change added" steht die Warnung zu Region, und die letzte Zeile lautet "save gate: 0 errors, 0 warnings", ohne die Klammer.
- B7: git status zeigt eine Datei, die Claude ohne dein Ja gespeichert hat.

Was in Teil 5 offen blieb, entscheidest du dort; dieser Teil ändert daran nichts.

Kein Grund zum Aufhalten, aber bitte notieren: Desktop fragt beim Deinstallieren etwas oder ersetzt die Version auch so nicht; Claude probiert in B3 oder B4 von selbst einen anderen Nachbarn; Claude schickt in B5 zwei Probeläufe oder legt eine Spalte an; Claude lässt B6 weg.
