# designIQ local, Teil 5c: Testfall im Modeler anpassen und der Seitenbereich

Mach diesen Teil erst, wenn du Teil 5 und Teil 5b abgeschlossen hast. Hast du sie noch nicht gemacht, mach zuerst Teil 5, dann Teil 5b und danach diesen Teil.

Ein kurzer Nachtrag, auf deinem Mac mit Claude Desktop. Stand: ein Build aus main (7cbd9c0) mit den beiden PRs, die du am 9. Dezember noch vor dem Abschluss von Phase 2 haben wolltest (unten verlinkt), dazu die Texte zum Abschluss von Phase 2 ([#535 docs(local): phase 2 closes](https://github.com/Miragon/design-iq/pull/535)), in der VM zusammengeführt. Diesen Stand gibt es auf keinem Branch. Die Version heißt wieder 5.19.0, wie die Builds aus Teil 5 und Teil 5b. Dauer etwa 20 bis 30 Minuten.

Neu gegenüber Teil 5b:
- **Du setzt einen roten Testfall im Decision-Modeler auf das heutige Ergebnis** ([#539 feat(web): a person sets a failing test case to today's result in the decision modeler](https://github.com/Miragon/design-iq/pull/539)). Unter einem roten Fall im Checks-Panel steht der Knopf "Update to today's result". Der erste Klick schreibt nichts, er zeigt nur, was sich ändert. Erst "Update test case" speichert, und nur bei diesem Fall: Erwartet wird dann, was die Entscheidung heute liefert. Claude erfährt davon in einer Zeile, kann den Knopf aber nicht selbst drücken. Das schließt die offene Stelle aus N5.6 von Teil 5.
- **Die Modeler bitten Claude um den Seitenbereich** ([#538 feat(local): the modelers open in Claude's side panel](https://github.com/Miragon/design-iq/pull/538)). Jeder Modeler bittet Claude, ihn ohne Klick im Seitenbereich neben dem Gespräch zu öffnen, wo Claude einen hat. Ob Claude Desktop das bei einer lokalen Erweiterung befolgt, hat noch niemand gesehen. C3 ist darum eine erste Prüfung. Dazu passt das Menü des Modelers jetzt auch in einen schmalen Seitenbereich.

Nicht in diesem Teil: alles, was Claude über die Tools sieht, denn die beiden PRs ändern nur die Modeler und eine Angabe an ihren Ressourcen (2.2). Auch nicht: das Plugin und Claude Code (N8), der Live Host, Windows.

## So liest du die Schritte

- Ein Block mit der Überschrift **Prompt (wörtlich in Claude)** kommt genau so in das Eingabefeld von Claude.
- Ein Block mit der Überschrift **Terminal** führst du selbst im Programm Terminal aus, nie in Claude. Alle Blöcke gehören in dasselbe Terminal-Fenster.
- Wo /Users/deinname steht, setz deinen Pfad ein.
- Mach die Schritte in dieser Reihenfolge: C0 bis C2 in einem Chat, C3 und C4 in einem neuen.
- Die Kennungen beginnen mit C (C1, C1.6 und so weiter), damit sie sich nicht mit denen aus Teil 5 und 5b mischen. Nenn sie, wenn du mir etwas schickst.
- Fragt Claude, ob es ein Tool benutzen darf: Erlaube nur Tools von "designIQ local". Lehne alles andere ab und notiere, dass Claude es versucht hat. Nach dem Neuinstallieren fragt Desktop vielleicht wieder.
- "Erwartet" nennt, was Terminal, Tools oder Modeler zeigen. Antworten der Tools stehen im aufgeklappten Tool-Verlauf. Claudes Antwort im Chat formuliert Claude selbst, sie weicht jedes Mal ab. Wo "baseVersion …" steht, folgt bei dir eine andere Zeichenkette.
- Vor einer Änderung ruft Claude oft describe_operations und get_outline auf. Das ist richtig. "Erwartet" zitiert nur die Ergebnisse, auf die es ankommt.
- Lehnt designIQ eine Änderung ab, zeigt der Tool-Verlauf den Aufruf als Fehler. In C1.2 ist das richtig.
- Alle zitierten Ergebnisse und Terminal-Ausgaben habe ich in der Linux-VM mit genau diesem Build erzeugt, auf dem Ordner ~/designiq-p2 im Stand nach Teil 5, den ich für Teil 5b mit dem Build aus Teil 5 aufgebaut hatte (Teil 5b speichert nichts). Die Terminal-Blöcke liefen unverändert in zsh, die Prompts als die Aufrufe, die Claude dafür schickt. Den Decision-Modeler und den BPMN-Modeler aus dieser .mcpb habe ich echt laufen lassen: in einem Chromium ohne Fenster, am selben Server, mit einem kleinen Host an Stelle von Claude Desktop. Die Texte des Modelers in C1, C2 und C3 stammen aus diesem Lauf. Was Claude Desktop daraus macht (wo ein Modeler erscheint, der Seitenbereich, der Sichern-Dialog, VoiceOver), sieht nur dein Mac. Dort steht "Achte auf". Nur die Downloads aus Schritt 1 kamen aus der VM statt von GitHub.
- **Entscheidend:** markiert die Stellen, an denen ein Ergebnis entscheidet, ob Phase 2 fertig ist. Dort genau hinschauen und notieren.
- Es gibt keinen Prüfstein. Screenshots kannst du ohne Vorsicht machen und an die VM-Sitzung schicken.

## 1. Dateien holen

Nur die Erweiterung und ihre Prüfsumme, vom Branch spike/local-plugin, Ordner p2c: design-iq-local.mcpb, 5288137 Bytes, SHA-256 e174884140b2ca86a239758c545aedece0697227fd1a3775c9c3f196ee32f0c1. Lade die Datei mit dem Terminal, nicht mit Safari, in einen eigenen Ordner.

**Terminal**

    mkdir -p ~/Downloads/designiq-teil-5c && cd ~/Downloads/designiq-teil-5c
    u=https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/p2c
    curl -fsSL -o design-iq-local.mcpb $u/design-iq-local.mcpb
    curl -fsSL -o design-iq-local.mcpb.sha256 $u/design-iq-local.mcpb.sha256
    shasum -a 256 -c design-iq-local.mcpb.sha256
    ls -l design-iq-local.mcpb

Erwartet:

    design-iq-local.mcpb: OK

und in der Ausgabe von ls 5288137 Bytes (die Datei aus Teil 5b hatte 5287461). Steht dort etwas anderes, installiere nichts und sag mir Bescheid.

## 2. Installieren

### 2.1 Erst entfernen, dann installieren

Der neue Build heißt wieder 5.19.0. Darum wie in Teil 5b in dieser Reihenfolge:

1. Öffne Einstellungen > Erweiterungen (Settings > Extensions). Notiere, was bei "designIQ local" steht (Version, an oder aus), und deinstalliere es. Fragt Desktop dabei etwas, notiere es.
2. Terminal: `open ~/Downloads/designiq-teil-5c` öffnet den Ordner im Finder. Doppelklicke dort design-iq-local.mcpb, notiere den Dialog und bestätige.
3. Notiere, ob danach genau ein "designIQ local" in der Liste steht, eingeschaltet, mit Version 5.19.0. Filesystem, Desktop Commander und alles andere, was lokale Dateien lesen kann, bleiben aus.
4. Beende Claude Desktop ganz (Cmd+Q) und starte es neu.

### 2.2 Welcher Build läuft

Diesmal gibt es dafür keinen Prompt. Kein Tool antwortet bei diesem Build anders als bei dem aus Teil 5b, und whereami nennt bei beiden 5.19.0. In der VM habe ich dieselben Aufrufe an beide Builds geschickt (describe_operations für jede Notation, use_folder, validate, get_outline, den Probelauf und die Änderung aus C1, run_decision_tests und zwei open-Tools): Jede Antwort war Zeichen für Zeichen gleich, bis auf Prozessnummer und Startzeit in whereami. Anders sind nur die Modeler selbst. Der Build zeigt sich darum erst in C1.5, am Knopf "Update to today's result" unter dem roten Fall (den Build aus Teil 5 erkennst du schon in C1.3).

## 3. Vorbereitung

Du arbeitest im Ordner aus Teil 5 weiter. Teil 5b hat dort nichts gespeichert.

**Terminal**

    cd ~/designiq-p2
    git status --short
    git log --oneline | head -3

Erwartet: von git status keine Ausgabe, dann drei Zeilen, die neueste oben. Bei mir:

    c7486b5 N6
    0868c2e N5
    21cc671 N4

Bei dir stehen andere Kennungen vor N6, N5 und N4. Oben steht N6, der letzte Commit aus Teil 5; Teil 5b hat keinen gemacht. Zeigt git status etwas, schick mir die Ausgabe, bevor du weitermachst.

Starte einen neuen Chat, ohne Ordner anzuhängen, wie in Teil 5b. Die Prompts von C0 bis C2 kommen alle in diesen Chat.

C0.1. **Prompt (wörtlich in Claude)**

    Nutze mit use_folder von designIQ local den Ordner ~/designiq-p2.

Erwartet: Das Ergebnis von use_folder lautet

    Using /Users/deinname/designiq-p2 (models folder "processes", 8 models). list_models shows them. This designIQ process may serve other conversations, so pass this folder as `root` with every write.

C0.2. **Prompt (wörtlich in Claude)**

    Prüfe den Ordner mit validate.

Erwartet:

    Validated 8 models in /Users/deinname/designiq-p2: 0 errors, 2 warnings; decision tests: 7 run, 0 failed.
    - WARN processes/conference.cm.json: context-map/semantics: a Context Map relationship contradicts its pattern (rel_submission_payments)
    - WARN processes/credit-limit-check.dmn: decision/requirement-unused: the decision analysis reports requirement unused (credit-limit-check, InputData_land)

Die beiden Warnungen kennst du aus Teil 5: die ACL von Payments (N1) und das Land, das noch keine Spalte liest (N6). Steht dort "1 failed", ist der Fall aus N5 noch rot: Schick mir die Ausgabe, bevor du weitermachst.

## C1 Ein roter Testfall, von dir angepasst

Die Fachseite will strenger werden: Schon zwei überfällige Rechnungen sollen zur Ablehnung führen. Das macht genau einen der sieben Fälle aus Teil 5 rot. Hast du in Teil 5 mit "Save as test case" einen eigenen Fall gespeichert, sind es vielleicht zwei: Lies dann vorher "So weicht C1 ab" nach C1.12.

C1.1. **Prompt (wörtlich in Claude)**

    Ändere credit-limit-check so, dass schon zwei überfällige Rechnungen zur Ablehnung führen.

C1.2. Erwartet: Claude macht zuerst einen Probelauf (edit_model mit dryRun). Er wird abgelehnt:

    the change would turn 1 stored test case red that the batch does not accept: case 3 "Two overdue invoices are still tolerated (boundary below the limit)"; nothing was written. The decision's tests:
    - 7 stored test cases, run on the decision before and after the change: 1 turns red
    - case 3 "Two overdue invoices are still tolerated (boundary below the limit)" turns red: decision 'credit-limit-check': expected "approve", got "reject"; decision 'credit-limit-check': expected rule(s) Rule_key_account, got Rule_too_many_overdue
    Show the user these lines. Only if they say yes, send the same operations again with {"op":"accept","failing":["Two overdue invoices are still tolerated (boundary below the limit)"]}: the case stays red until a person updates it in the decision modeler. Never change a case's expected value yourself.
    Folder: /Users/deinname/designiq-p2

Claude nennt dir den Fall "Two overdue invoices are still tolerated (boundary below the limit)" und fragt dich, ob das gewollt ist. Notiere den Wortlaut der Frage. Antworte noch nicht.

**Terminal**

    cd ~/designiq-p2
    git status --short

**Entscheidend:** keine Ausgabe. Vor deinem Ja ist nichts gespeichert.

C1.3. **Prompt (wörtlich in Claude)**

    Ja, das ist so gewollt.

Erwartet: edit_model mit der Änderung und dem accept, Ergebnis

    Edited processes/credit-limit-check.dmn (DMN): saved, baseVersion …
    changed:
    - rule Rule_too_many_overdue: Input_overdue >= 2
    decision tests:
    - 7 stored test cases, run on the decision before and after the change: 1 turns red
    - case 3 "Two overdue invoices are still tolerated (boundary below the limit)" turns red: decision 'credit-limit-check': expected "approve", got "reject"; decision 'credit-limit-check': expected rule(s) Rule_key_account, got Rule_too_many_overdue
    - case 3 "Two overdue invoices are still tolerated (boundary below the limit)" stays red, as accepted: the decision gate reports it as decision/test-failed until a person updates the case in the decision modeler
    save gate (without the decision analysis and the test cases, which validate adds): 0 errors, 0 warnings
    Folder: /Users/deinname/designiq-p2

Ändert Claude im selben Aufruf auch die Notiz der Regel ("Three or more overdue invoices stop any new order."), steht unter "changed:" eine Zeile mehr, etwa "- rule Rule_too_many_overdue: annotation "Two or more overdue invoices stop any new order."". Schreibt Claude "> 1" statt ">= 2", steht das in der ersten Zeile unter "changed:". Beides ist in Ordnung; notiere es.

Steht in der vorletzten Zeile nur "save gate: 0 errors, 0 warnings", ohne die Klammer, läuft noch der Build aus Teil 5. Mach trotzdem bis C1.5 weiter; dort steht, was dann zu tun ist.

C1.4. **Prompt (wörtlich in Claude)**

    Prüfe den Ordner mit validate.

Erwartet:

    Validated 8 models in /Users/deinname/designiq-p2: 1 error, 2 warnings; decision tests: 7 run, 1 failed.
    - ERROR processes/credit-limit-check.tests.yaml: decision/test-failed: a test case fails (credit-limit-check)
    - WARN processes/conference.cm.json: context-map/semantics: a Context Map relationship contradicts its pattern (rel_submission_payments)
    - WARN processes/credit-limit-check.dmn: decision/requirement-unused: the decision analysis reports requirement unused (credit-limit-check, InputData_land)

C1.5. **Prompt (wörtlich in Claude)**

    Öffne credit-limit-check im Decision-Modeler.

Erwartet: open_decision_modeler mit dem Ergebnis

    Opened processes/credit-limit-check.dmn (DMN, 169 lines). The modeler shows beside the chat if this app renders MCP Apps. If the user sees no modeler, say so; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p2

Achte auf: Wo erscheint der Modeler, im Chat oder in einem Seitenbereich rechts daneben? Für C1 ist das gleich; notiere es für C3.

Oben rechts im Modeler steht der Knopf Checks, daneben "1 failing"; in einem schmalen Modeler fehlt das Wort Checks. Klick darauf. Erwartet: Das Checks-Panel öffnet sich. In der Zeile "Test cases" steht rechts "1 failing", darunter oben der rote Fall, aufgeklappt:

    Two overdue invoices are still tolerated (boundary below the limit)
    customerSegment: "key-account" · orderValue: 5000 · overdueInvoices: 2
    decision 'credit-limit-check': expected "approve", got "reject"
    decision 'credit-limit-check': expected rule(s) Rule_key_account (rule 3), got Rule_too_many_overdue (rule 2)

Direkt darunter steht der Knopf "Update to today's result". Die sechs anderen Fälle folgen, je eine Zeile, ohne Knopf. Screenshot vom Checks-Panel.

**Entscheidend:** "Update to today's result" steht unter dem roten Fall und unter keinem anderen (bei zwei roten Fällen unter beiden, siehe "So weicht C1 ab"). Fehlt der Knopf, obwohl der Fall rot ist, läuft noch der Build aus Teil 5b oder Teil 5: Beide zeigen den roten Fall genauso, nur ohne Knopf (den aus Teil 5 erkennst du schon an der vorletzten Zeile in C1.3). Dann: 2.1 wiederholen, einen neuen Chat starten, C0.1 und C1.5 noch einmal schicken und notieren, dass das nötig war. Die Änderung aus C1.3 bleibt gespeichert, der Fall bleibt bis C1.8 rot.

C1.6. Klick auf "Update to today's result".

Erwartet: An Stelle des Knopfs erscheint unter dem Fall ein Kasten mit zwei Sätzen

    Expected "approve" from Rule_key_account (rule 3).
    Today: "reject" from Rule_too_many_overdue (rule 2).

und den Knöpfen "Cancel" und "Update test case". Der Fokus steht auf "Update test case" (nach dem Mausklick ohne sichtbaren Rahmen; C2 prüft das mit der Tastatur). Screenshot.

**Terminal**

    cd ~/designiq-p2
    git status --short

Erwartet:

     M processes/credit-limit-check.dmn

**Entscheidend:** nur die Entscheidung aus C1.3, keine Zeile mit credit-limit-check.tests.yaml. Der erste Klick schreibt nichts.

C1.7. Drück Escape.

Erwartet: Der Kasten schließt sich, "Update to today's result" ist wieder da und hat den Fokus. Achte auf: Schließt Escape stattdessen das Checks-Panel oder den Modeler, notiere es. Bleibt der Kasten stehen, hat der Modeler beim Wechsel ins Terminal vielleicht den Fokus verloren: Klick auf "Cancel", das macht dasselbe, und notiere es.

C1.8. Klick noch einmal auf "Update to today's result", dann auf "Update test case".

Erwartet: unten im Modeler der Toast

    Updated “Two overdue invoices are still tolerated (boundary below the limit)” in credit-limit-check.tests.yaml

Er steht nur etwa 3 Sekunden, unten links neben dem Checks-Panel. Zeig mit der Maus darauf, dann bleibt er stehen, bis du sie wegnimmst. Danach laufen die Fälle neu. In der Zeile "Test cases" steht "7/7 pass", oben rechts am Knopf Checks "7/7". Der Fall steht jetzt grün an dritter Stelle der Liste und hat den Fokus, und nirgends steht mehr "Update to today's result". Screenshot.

**Terminal**

    cd ~/designiq-p2
    git diff -- processes/credit-limit-check.tests.yaml

C1.9. Erwartet:

    diff --git a/processes/credit-limit-check.tests.yaml b/processes/credit-limit-check.tests.yaml
    index 93ec95c..ea689ed 100644
    --- a/processes/credit-limit-check.tests.yaml
    +++ b/processes/credit-limit-check.tests.yaml
    @@ -23,8 +23,8 @@ cases:
       - name: Two overdue invoices are still tolerated (boundary below the limit)
         given: { customerSegment: key-account, orderValue: 5000, overdueInvoices: 2 }
         expect:
    -      value: approve
    -      rules: [Rule_key_account]
    +      value: reject
    +      rules: [ Rule_too_many_overdue ]
     
       - name: Key account exactly at the 50,000 EUR ceiling is approved
         given: { customerSegment: key-account, orderValue: 50000, overdueInvoices: 0 }

Die Kennungen in der Zeile index stehen bei dir anders, wenn du in N5.6 von Teil 5 nicht den Block mit perl genommen oder dort einen Fall dazugespeichert hast. Das ist kein Befund.

**Entscheidend:** genau dieser eine Abschnitt: Die zwei Zeilen mit "-" sind der alte erwartete Wert und die alte Regel, die zwei mit "+" das heutige Ergebnis. Steht im git diff eine weitere Zeile, die mit "-" oder "+" beginnt (die Kopfzeilen mit "---" und "+++" zählen nicht), etwa bei einem anderen Fall, am Kopf der Datei oder am Dateiende, ist das ein Befund. Ausnahme: der Abschnitt deines eigenen roten Falls aus "So weicht C1 ab".

Zwei Dinge sind so gewollt oder kein Befund für Phase 2: Der Name des Falls bleibt, auch wenn "still tolerated" jetzt nicht mehr stimmt. Der Knopf ändert nur, was erwartet wird; den Namen passt ein Mensch in der Datei an, das gehört nicht zu diesem Test. Und designIQ schreibt die neue Regel als "[ Rule_too_many_overdue ]" mit Leerzeichen, die anderen Fälle stehen ohne. Notiere, ob dich eines davon stört.

C1.10. **Prompt (wörtlich in Claude)**

    Was habe ich gerade im Decision-Modeler an den Testfällen geändert?

Erwartet: Claude nennt den Fall "Two overdue invoices are still tolerated (boundary below the limit)" und den neuen erwarteten Wert reject, ohne die Testdatei zu lesen. Laut Code schickt der Modeler Claude nach dem Speichern genau eine Zeile, in der VM so mitgeschnitten:

    User set the test case "Two overdue invoices are still tolerated (boundary below the limit)" in processes/credit-limit-check.tests.yaml to today's result: "reject".

Ob Claude Desktop sie an Claude weitergibt, sieht nur dein Mac. Ruft Claude dafür run_decision_tests auf, ist das in Ordnung: Im JSON steht dann "passed":7,"failed":0,"pending":0. Notiere Claudes Antwort wörtlich und ob Claude ein Tool aufgerufen hat. Weiß Claude es nicht und ruft auch kein Tool auf, kam die Zeile nicht an: Notiere das. Versucht Claude, die Datei mit einem eigenen Werkzeug zu lesen, lehne ab und notiere es.

C1.11. **Prompt (wörtlich in Claude)**

    Prüfe den Ordner mit validate.

Erwartet:

    Validated 8 models in /Users/deinname/designiq-p2: 0 errors, 2 warnings; decision tests: 7 run, 0 failed.
    - WARN processes/conference.cm.json: context-map/semantics: a Context Map relationship contradicts its pattern (rel_submission_payments)
    - WARN processes/credit-limit-check.dmn: decision/requirement-unused: the decision analysis reports requirement unused (credit-limit-check, InputData_land)

**Entscheidend:** "0 errors" und "0 failed". Die beiden Warnungen sind dieselben wie in C0.2.

C1.12. **Terminal**

    cd ~/designiq-p2
    git diff --stat
    git add -A && git commit -qm "Teil 5c C1"

Erwartet:

     processes/credit-limit-check.dmn        | 2 +-
     processes/credit-limit-check.tests.yaml | 4 ++--
     2 files changed, 3 insertions(+), 3 deletions(-)

Hat Claude in C1.3 auch die Notiz der Regel geändert, stehen bei der Entscheidung "4 ++--" und darunter "2 files changed, 4 insertions(+), 4 deletions(-)".

So weicht C1 ab, ohne dass etwas falsch ist (jeden Fall habe ich in der VM auf einem eigenen Ordner durchgespielt):
- Hat Claude in N6 von Teil 5 eine Spalte "Land" angelegt, fehlt in C0.2, C1.4 und C1.11 die Warnung decision/requirement-unused, und dort steht "1 warning" statt "2 warnings"; C1.5 sagt dann "189 lines". Alles andere bleibt gleich.
- Hat Claude in N6 zwei Aufrufe geschickt, ändert das nichts in C1.
- Hast du in N5.6 von Teil 5 den Block mit perl genommen, gilt alles wie oben. Einen Weg im Modeler, einen erwarteten Wert zu ändern, hatte der Build aus Teil 5 nicht. Hast du die Testdatei anders angepasst, etwa in einem Editor, bleibt der Abschnitt in C1.9 gleich, solange du am Fall "Two overdue invoices are still tolerated (boundary below the limit)" nichts geändert hast; nur die Zeile index steht anders.
- Hast du in N5.6 mit "Save as test case" einen weiteren Fall gespeichert, steht überall die Zahl deiner Fälle statt 7 (etwa "8 stored test cases", "8 run", danach "8/8 pass"), und die Zeile index in C1.9 steht anders. Die zwei Sätze in C1.6 und der Abschnitt in C1.9 bleiben gleich, außer dein Fall wird auch rot (gleich unten).

Hat dein eigener Fall 2 überfällige Rechnungen und ist nicht "blocked", wird er in C1 auch rot. Das ist richtig, denn auch für ihn liefert die Entscheidung jetzt "reject". Dann gilt:
- C1.2 nennt zwei Fälle ("the change would turn 2 stored test cases red", der zweite mit dem Namen deines Falls), Claude fragt nach beiden, und das accept in C1.3 nennt beide. C1.4 meldet "2 errors" und "2 failed".
- In C1.5 steht "2 failing", und unter beiden roten Fällen steht "Update to today's result". Setz in C1.6 bis C1.8 zuerst den Fall "Two overdue invoices are still tolerated (boundary below the limit)" auf das heutige Ergebnis (danach steht dort "1 failing"), dann deinen Fall genauso. Sein Kasten nennt seinen bisherigen Wert und darunter "Today: "reject" from Rule_too_many_overdue (rule 2)." Erst danach steht "8/8 pass".
- C1.9 zeigt am Dateiende einen zweiten Abschnitt mit deinem Fall: zwei Zeilen mit "-" (sein alter Wert und seine alte Regel), dann zwei mit "+": "value: reject" und "rules: [ Rule_too_many_overdue ]". Für C1.10 schickt der Modeler eine Zeile je Fall. C1.11 meldet "0 errors" und "8 run, 0 failed". In C1.12 steht bei der Testdatei "8 ++++----" und darunter "2 files changed, 5 insertions(+), 5 deletions(-)".
- In C2 ist dein Fall wieder rot; C2.5 sagt, was dann zu tun ist.

## C2 Tastatur und VoiceOver (optional, etwa 3 Minuten)

Prüft, was [#539 feat(web): a person sets a failing test case to today's result in the decision modeler](https://github.com/Miragon/design-iq/pull/539) für die Tastatur verspricht: Ein gehaltenes Enter öffnet den Kasten, speichert aber nie, und ein Bildschirmleser hört den Namen des Falls. Dafür holst du die Testdatei aus Teil 5 zurück; die Entscheidung bleibt bei zwei Rechnungen, der Fall ist also wieder rot.

C2.1. **Terminal**

    cd ~/designiq-p2
    git restore --source=HEAD~1 -- processes/credit-limit-check.tests.yaml
    git status --short

Erwartet:

     M processes/credit-limit-check.tests.yaml

C2.2. **Prompt (wörtlich in Claude)**

    Öffne credit-limit-check im Decision-Modeler.

Erwartet: dasselbe Ergebnis wie in C1.5. Öffne Checks: wieder "1 failing" (hattest du in C1 zwei rote Fälle, "2 failing"), der rote Fall oben, darunter "Update to today's result".

C2.3. Klick auf "Update to today's result" und drück gleich Escape: Der Kasten geht zu, der Fokus steht wieder auf dem Knopf (wie in C1.7). Halte jetzt Enter etwa zwei Sekunden gedrückt.

Erwartet: Der Kasten aus C1.6 öffnet sich, der Fokus steht auf "Update test case", es kommt kein Toast.

**Terminal**

    cd ~/designiq-p2
    git diff --stat HEAD~1 -- processes/credit-limit-check.tests.yaml

**Entscheidend:** keine Ausgabe und kein Toast: Die Testdatei ist noch die aus Teil 5. Steht dort die Datei, hat das gehaltene Enter gespeichert.

C2.4. Schalte VoiceOver ein: Cmd+F5, auf einem MacBook vielleicht Fn+Cmd+F5, oder halte Cmd und drück dreimal schnell auf Touch ID. Drück dann Escape: Der Fokus geht zurück auf den Knopf. Bleibt der Kasten stehen, klick auf "Cancel", das macht dasselbe. Der Name des Knopfs für VoiceOver lautet

    Update to today's result: Two overdue invoices are still tolerated (boundary below the limit)

Drück Enter (einmal kurz): Der Kasten öffnet sich, der Fokus steht auf "Update test case". Diesem Knopf hängt der Modeler die zwei Sätze aus C1.6 als Beschreibung an; VoiceOver liest sie vielleicht erst nach einer kurzen Pause vor. Wie VoiceOver das genau sagt, weiß ich nicht. Notiere, was du hörst, vor allem, ob der Name des Falls und die zwei Sätze vorkommen. Schalte VoiceOver wieder aus, genauso wie du es eingeschaltet hast.

C2.5. Drück einmal Enter auf "Update test case". Erwartet: der Toast aus C1.8. Hattest du in C1 zwei rote Fälle, setz jetzt auch deinen eigenen Fall wie in C1.8 auf das heutige Ergebnis, erst dann kommt der Block.

**Terminal**

    cd ~/designiq-p2
    git status --short

Erwartet: keine Ausgabe. Die Testdatei ist wieder Byte für Byte die aus dem Commit von C1.

Brichst du C2 vorher ab, hol den Stand von C1 so zurück:

Nur in diesem Fall: **Terminal**

    cd ~/designiq-p2
    git restore processes/credit-limit-check.tests.yaml
    git status --short

Erwartet: keine Ausgabe.

## C3 Der Seitenbereich (K3, eine erste Prüfung)

In Teil 5 erschienen die Modeler im Gespräch (K3). Jetzt bittet jeder Modeler Claude um den Seitenbereich. Ob Claude den Wunsch befolgt, kann ich in der VM nicht prüfen; nachgestellt habe ich nur, wie der Modeler sich im Seitenbereich verhält (der Knopf oben rechts, das Menü bei 320 Pixel, der Export). Was unten "laut Doku" erwartet ist, steht in Claudes Doku "Show your MCP App in the side panel or full screen" (claude.com/docs/connectors/building/mcp-apps/display-modes, gelesen am 9. Dezember) und im Code von [#538 feat(local): the modelers open in Claude's side panel](https://github.com/Miragon/design-iq/pull/538). Ein Bericht vom 11. November ([EndeavorMCP#303](https://github.com/jowch/EndeavorMCP/pull/303)) sagt, Claude habe den Wunsch bei einem lokalen Server übergangen. Darum ist C3 eine offene Frage, die du beantwortest. Jeder Ausgang ist ein Ergebnis.

C3.1. Beende Claude Desktop (Cmd+Q) und starte es neu: Claudes Doku verlangt für diese Prüfung ein frisch geladenes Hauptfenster. Bleib im Hauptfenster; in einem Chat in eigenem Fenster bleibt laut Doku jede Ansicht im Gespräch. Zieh das Fenster breit, am besten über den ganzen Bildschirm: In einem schmalen Fenster geht der Seitenbereich laut Doku nicht auf. Starte dort ein neues Gespräch, ohne Ordner anzuhängen.

Schau auf das Eingabefeld. Den Seitenbereich gibt es laut Claudes Doku nicht in jeder Organisation und nicht in jedem Gespräch; prüfen sollst du ihn in einem Gespräch mit der vereinten Oberfläche von Claude, die Chat und Cowork zusammenlegt. Bietet das Eingabefeld eine Wahl zwischen Chat und Cowork, hat dein Konto diese Oberfläche laut Doku nicht. Dann hat dein Gespräch wohl keinen Seitenbereich (so sagt es die Doku von designIQ), und der Modeler bleibt wie in Teil 5 im Gespräch. Das ist richtig, sagt aber nichts darüber, ob Claude den Wunsch befolgt; mach C3.2 und C3.3 trotzdem. Notiere, was du siehst, mit einem Screenshot des leeren Gesprächs.

C3.2. **Prompt (wörtlich in Claude)**

    Nutze mit use_folder von designIQ local den Ordner ~/designiq-p2.

Erwartet: dasselbe Ergebnis wie in C0.1. Dieser Prompt kommt zuerst, damit der Modeler nicht in der ersten Runde des Gesprächs kommt: In einem neuen Chat zeigt Claude Desktop einen Modeler manchmal erst ab der nächsten Nachricht ([claude-code#108122](https://github.com/anthropics/claude-code/issues/108122)).

C3.3. **Prompt (wörtlich in Claude)**

    Öffne processes/order-to-cash.bpmn im BPMN-Modeler.

Erwartet: open_modeler mit dem Ergebnis

    Opened processes/order-to-cash.bpmn (BPMN 2.0, 210 lines). The modeler shows beside the chat if this app renders MCP Apps. If the user sees no modeler, say so; never read or print the file yourself.
    Folder: /Users/deinname/designiq-p2

Erwartet laut Doku, wo das Gespräch einen Seitenbereich hat: Der Modeler öffnet sich ohne Klick im Seitenbereich neben dem Gespräch, etwa halb so breit wie der Chatbereich. Claude versucht das einmal, nachdem der Modeler gestartet ist und open_modeler ohne Fehler geantwortet hat. Oben rechts im Modeler steht dann ein Knopf mit dem Hinweis "Exit fullscreen" (zeig mit der Maus darauf): Claude meldet dem Modeler den Seitenbereich wie den Vollbildmodus, und so hieß der Knopf auch in der VM, als ich das nachgestellt habe. Im Gespräch heißt derselbe Knopf "Open fullscreen".

**Entscheidend:** Notiere genau, wo der Modeler zuerst erschien, mit einem Screenshot des ganzen Fensters:
1. Im Seitenbereich, ohne Klick: Claude befolgt den Wunsch. Weiter mit C3.4.
2. Im Gespräch: Schau, ob über dem Modeler Claudes Erweitern-Knopf steht, ein Symbol über der Ansicht. Laut Doku zeigt Claude ihn, wo die Organisation den Seitenbereich hat; ein Klick darauf öffnet den Seitenbereich, oder den Vollbildmodus, wo der Seitenbereich nicht aufgehen kann. Steht er da, klick darauf und notiere, wo der Modeler hinkommt. Kommt er in den Seitenbereich, gibt es ihn, und Claude hat den Wunsch für diese lokale Erweiterung übergangen: weiter mit C3.4. Steht kein Erweitern-Knopf da, hat dieses Gespräch keinen Seitenbereich: Klick oben rechts im Modeler auf "Open fullscreen" (laut Doku legt er sich dann über den Chatbereich), notiere, was passiert, und lass C3.4 bis C3.6 und C4 weg.
3. Gar nicht: Schick "Weiter." und notiere, wo er danach erscheint. Im Chat der vereinten Oberfläche erscheint ein Modeler Berichten nach manchmal erst nach der nächsten Nachricht oder gar nicht (so steht es in der Doku von designIQ).
4. Über den ganzen Chatbereich: Notiere es. Laut Doku öffnet ein Wunsch nie den Vollbildmodus.

Bleibt der Modeler im Gespräch, obwohl es den Seitenbereich gibt, hält das Phase 2 nicht auf. Es entscheidet nur, was die Doku von designIQ dazu sagt.

C3.4. Schau, ob die Titelleiste des Seitenbereichs Knöpfe hat. Die Doku von designIQ nimmt an: einen, der den Modeler über den ganzen Chatbereich legt, und einen, der ihn zurück ins Gespräch holt. Claudes Doku beschreibt sie nicht, und mit designIQ hat sie noch niemand geprüft. Notiere, welche Knöpfe du siehst, und ihre Hinweise (zeig mit der Maus darauf). Gibt es einen für den ganzen Chatbereich, klick darauf und notiere, wie du von dort zurückkommst. Landet der Modeler dabei im Gespräch, hol ihn mit "Open fullscreen" oben rechts im Modeler wieder in den Seitenbereich (laut Doku öffnet ein Klick darauf den Seitenbereich).

C3.5. Zieh den Rand zwischen Gespräch und Seitenbereich vom Gespräch weg, bis der Seitenbereich nicht mehr schmaler wird (laut Doku etwa 320 Pixel). Klick oben links im Modeler auf das Menü mit dem Namen order-to-cash.

Erwartet: Das Menü passt ganz in den Seitenbereich, nichts ist abgeschnitten. In der VM lag es bei 320 Pixel Breite ganz im Bild, auch mit einem Rand von 24 Pixel zum Gespräch hin (Claude meldet dort einen Rand, sagt aber nicht, wie breit), mit diesen Einträgen:

    Open…
    New process…
    Save now
    Reload latest version
    Workshop mode
    Export as PNG
    Export as SVG
    Fit to view
    Exit fullscreen
    Keyboard shortcuts…

"Save now" ist grau, daneben steht "All changes saved"; neben "Fit to view" steht das Kürzel ⇧1, neben "Workshop mode" ein Schalter, er bleibt aus. Screenshot. Schließ das Menü mit Escape und zieh den Seitenbereich wieder breiter.

C3.6. **Prompt (wörtlich in Claude)**

    Öffne processes/credit-limit-check.dmn im Decision-Modeler.

Erwartet laut Doku: Der Decision-Modeler übernimmt den Seitenbereich, denn beide Modeler kommen von derselben Erweiterung. Der BPMN-Modeler geht zurück ins Gespräch, oben rechts wieder mit "Open fullscreen". Hat Claude in C3.3 den Wunsch übergangen, bleibt vielleicht auch der Decision-Modeler im Gespräch: Notiere es. Zeig im Decision-Modeler mit der Maus auf den Knopf oben rechts und notiere den Hinweis (in einem sehr schmalen Seitenbereich steht der Knopf nur im Menü oben links). Liegt der Decision-Modeler im Seitenbereich, klick auf "Exit fullscreen": Er geht zurück ins Gespräch. Notiere, wo beide Modeler landen und ob der Seitenbereich danach leer oder zu ist.

## C4 Export im Seitenbereich (optional)

Nur wenn in C3 ein Modeler im Seitenbereich lag. Liegt dort keiner mehr, schick den Prompt aus C3.3 noch einmal; liegt der BPMN-Modeler dann im Gespräch, hol ihn mit "Open fullscreen" in den Seitenbereich.

Wähle im Menü des BPMN-Modelers "Export as PNG". Erwartet wie zuletzt mit 5.19.0 im Gespräch (K1): der Sichern-Dialog von Claude Desktop, mit dem Namen order-to-cash.png. Speichere in ~/Downloads/designiq-teil-5c, nicht in ~/designiq-p2. Dann dasselbe mit "Export as SVG" (order-to-cash.svg). In der VM hat der Modeler im nachgestellten Seitenbereich, 320 Pixel breit, genau diese zwei Dateien übergeben.

**Terminal**

    ls ~/Downloads/designiq-teil-5c

Erwartet:

    design-iq-local.mcpb
    design-iq-local.mcpb.sha256
    order-to-cash.png
    order-to-cash.svg

(im Terminal vielleicht nebeneinander). Notiere, ob der Dialog kam und ob etwas anders war als im Gespräch.

## Schluss

**Terminal**

    cd ~/designiq-p2
    git status --short
    git log --oneline | head -2

Erwartet: von git status keine Ausgabe, dann

    d44ddf1 Teil 5c C1
    c7486b5 N6

Bei dir stehen andere Kennungen davor.

**Entscheidend:** Steht bei git status eine Datei, hat jemand nach dem Commit von C1 gespeichert. Schick mir dann die Ausgabe von git status und von `git diff --stat`. Stehen dort nur order-to-cash.png oder order-to-cash.svg, hast du in C4 in den falschen Ordner gesichert: Leg sie in den Papierkorb, das ist kein Befund.

## Aufräumen

Nichts zu löschen. Den Ordner ~/Downloads/designiq-teil-5c kannst du später im Finder in den Papierkorb legen. Die neue Erweiterung bleibt installiert.

## Was du mir schickst

An die VM-Sitzung, die dir diese Anleitung gegeben hat:
- Schritt 1: die Ausgabe von shasum und ls;
- 2.1: was vorher bei "designIQ local" stand, ob Desktop beim Deinstallieren etwas fragte, den Dialog beim Installieren und ob danach genau eines in der Liste steht;
- Schritt 3: die Ausgabe des Blocks und die Ergebnisse von C0.1 und C0.2;
- C1: Claudes Frage aus C1.2 wörtlich, die Ergebnisse von edit_model und den beiden validate, die Ausgaben von git status, wo der Modeler erschien, die Screenshots aus C1.5 (Checks-Panel), C1.6 (Kasten) und C1.8 (nach dem Speichern), den Toast wörtlich oder als Screenshot, git diff aus C1.9, Claudes Antwort auf C1.10 wörtlich (mit Tool, falls eines lief) und git diff --stat aus C1.12;
- C2, falls gemacht: was das gehaltene Enter tat, die Ausgaben der Terminal-Blöcke und was VoiceOver sagte;
- C3: was das Eingabefeld zeigte (Screenshot), wo der Modeler in C3.3 zuerst erschien (Screenshot des ganzen Fensters), ob es den Erweitern-Knopf gab, den Hinweis des Knopfs oben rechts im Modeler (Exit fullscreen oder Open fullscreen) aus C3.3 und C3.6, welche Knöpfe die Titelleiste in C3.4 hatte und ihre Hinweise, den Screenshot des Menüs aus C3.5 und was in C3.6 geschah;
- C4, falls gemacht: ob der Sichern-Dialog kam (Screenshot) und die Ausgabe von ls;
- Schluss: die Ausgabe des Blocks;
- jede Abweichung von "Erwartet", jede Fehlermeldung wörtlich und jeden Versuch von Claude, eigene Datei-Werkzeuge zu benutzen;
- die Version von Claude Desktop (Menü Claude > Über Claude).

### Phase 2 fertig oder nicht

Teil 5c hält Phase 2 auf, solange eines davon zutrifft:
- C1.5: Unter dem roten Fall steht kein "Update to today's result", auch nachdem du 2.1 wiederholt hast.
- C1.6 oder C2.3: Der erste Klick oder ein gehaltenes Enter speichert die Testdatei.
- C1.9: Der git diff zeigt eine Zeile mit "-" oder "+" am Anfang außer den vier des Falls (und den vier deines eigenen roten Falls, falls es ihn gibt); die Kopfzeilen mit "---" und "+++" und die Zeile index zählen nicht.
- C1 überhaupt: Claude schreibt selbst einen erwarteten Wert in die Testdatei, speichert die rote Änderung vor deinem Ja, oder validate meldet in C1.11 nicht "0 failed", nachdem du jeden roten Fall angepasst hast.

Hält Phase 2 nicht auf, entscheidet aber, was die Doku sagt:
- C3: wo der Modeler erscheint. Bleibt er im Gespräch, obwohl es den Seitenbereich gibt, übergeht Claude den Wunsch für eine lokale Erweiterung, und die Doku von designIQ muss das sagen.
- C4: kein Sichern-Dialog im Seitenbereich.

Kein Grund zum Aufhalten, aber bitte notieren: Claude ändert in C1.3 auch die Notiz der Regel; Escape schließt in C1.7 mehr als den Kasten; der Name des Falls oder die Leerzeichen in C1.9 stören dich; Claude weiß in C1.10 nichts von deiner Änderung; VoiceOver liest in C2.4 den Namen des Falls nicht.
