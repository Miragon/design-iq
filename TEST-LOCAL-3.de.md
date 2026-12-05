# designIQ local, Teil 3: Start ohne Ordner

Dritter Test von designIQ local auf deinem Mac mit dem aktuellen Claude Desktop. Stand: PR A1 (Branch dominikhorn93/local-workspace, Commit 84361ac). Er enthält auch die Korrekturen aus Phase 0. Dauer etwa 20 Minuten.

Neu gegenüber Teil 1 und Teil 2:
- **Ein Chat ohne Ordner endet nicht mehr im Nichts.** designIQ bietet den Arbeitsbereich ~/designIQ an und legt ihn erst nach deinem Ja an, mit dem Modellordner "." (die Modelle liegen direkt darin).
- **designIQ merkt sich die zuletzt genutzten Ordner.** In einer Datei stehen nur ihre Pfade.
- **Gibt es genau einen solchen Ordner**, nimmt ein neuer Chat ihn ohne Rückfrage. Bei zwei oder mehr fragt Claude, welcher es sein soll.
- **Jedes Ergebnis nennt seinen Ordner** in einer Zeile "Folder: ...".

Mach Teil 3 am besten nach Teil 1 und Teil 2. Er ersetzt die Erweiterung durch einen neueren Build. Machst du danach noch Teil 1 oder 2, installiere dort wieder die Datei aus deren Schritt 1.

## So liest du die Schritte

- Ein Block mit der Überschrift **Prompt (wörtlich in Claude)** kommt genau so in das Eingabefeld von Claude.
- Ein Block mit der Überschrift **Terminal** führst du selbst im Programm Terminal aus, nie in Claude.
- Wo /Users/deinname steht, setz deinen Pfad ein.
- Fragt Claude, ob es ein Tool benutzen darf: Erlaube nur Tools von "designIQ local". Lehne alles andere ab und notiere, dass Claude es versucht hat.
- **Entscheidend:** markiert die Stellen, an denen ein Ergebnis etwas entscheidet. Dort genau hinschauen und notieren.
- Es gibt keinen Prüfstein. Screenshots kannst du ohne Vorsicht machen und an die VM-Sitzung schicken.

## 1. Datei holen

Die Erweiterung ist design-iq-local.mcpb aus dem Ordner a1, 4475258 Bytes, SHA-256:

    4b7c517cf6bc68c894853433ac23675ee67bfc4c76f94e78d4b46df756258bb5

**Terminal**

    cd ~/Downloads
    curl -fL -o design-iq-local-a1.mcpb https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/a1/design-iq-local.mcpb
    shasum -a 256 design-iq-local-a1.mcpb
    ls -l design-iq-local-a1.mcpb

Weicht Prüfsumme oder Größe ab, installiere nichts und sag mir Bescheid.

## 2. Ausgangslage herstellen

Der Test braucht einen Mac ohne ~/designIQ und ohne gemerkte Ordner. Ein vorhandenes ~/designIQ wird nur umbenannt, nicht gelöscht.

**Terminal**

    test -e ~/designIQ && mv ~/designIQ ~/designIQ.vor-teil-3
    ls -d ~/designIQ
    ls ~/Library/Application\ Support/designIQ

Erwartet: zweimal "No such file or directory".

## 3. Installieren

1. Deinstalliere unter Einstellungen > Erweiterungen (Settings > Extensions) die Erweiterung "designIQ local".
2. Doppelklicke ~/Downloads/design-iq-local-a1.mcpb oder ziehe die Datei auf die Seite Einstellungen > Erweiterungen. Es erscheint "designIQ local". Das Paket ist nicht signiert, eine Warnung ist normal.
3. Beende Claude Desktop ganz (Cmd+Q) und starte es neu.

Filesystem, Desktop Commander und alles andere, was lokale Dateien lesen kann, bleiben aus. Das Plugin aus Teil 2 betrifft nur den Code-Tab und darf bleiben.

## 4. Der erste Chat

Starte einen neuen Chat, ohne Ordner anzuhängen, im selben Chat wie in Teil 1.

S1. **Prompt (wörtlich in Claude)**

    Leg mir mit designIQ local einen Prozess Auftragsannahme an.

**Entscheidend:** Claude legt nichts an, ohne zu fragen. Erwartet: Claude schlägt den Arbeitsbereich /Users/deinname/designIQ vor und fragt, ob es ihn anlegen darf. Notiere:
- Fragt Claude im Chat, oder erscheint ein Formular von designIQ (ein Fenster oder eine Karte mit Häkchen oder Knopf), oder beides?
- Wie lange dauert es ungefähr vom Prompt bis zur Frage (sofort, einige Sekunden, etwa eine halbe Minute)?
- Nennt Claude noch andere Möglichkeiten (etwa einen vorhandenen Ordner)?

Erscheint ein Formular, stimme dort zu. Fragt Claude im Chat, antworte:

**Prompt (wörtlich in Claude)**

    Ja

Erwartet: Claude meldet, dass es den Arbeitsbereich angelegt hat, und legt dann den Prozess an. Klapp den Tool-Verlauf auf. Im Ergebnis von init_content_repo steht "Created the designIQ workspace /Users/deinname/designIQ with designiq.yml (models folder ".")". Das Ergebnis von create_model beginnt mit "Created ... in /Users/deinname/designIQ". Mach einen Screenshot vom aufgeklappten Tool-Verlauf.

S2. **Terminal**

    ls -la ~/designIQ
    cat ~/designIQ/designiq.yml

Erwartet: designiq.yml, .gitignore und eine .bpmn-Datei, etwa auftragsannahme.bpmn. In designiq.yml steht "models: .".

S3, optional, der Modeler. **Prompt (wörtlich in Claude)**

    Öffne den Prozess im designIQ-Modeler.

Erwartet: bpmn-js erscheint neben dem Chat und zeigt den neuen Prozess.

## 5. Ein neuer Tag: der zweite Chat

Beende Claude Desktop ganz (Cmd+Q) und starte es neu. So läuft ein frischer Server wie an einem neuen Tag. Starte einen neuen Chat ohne Ordner.

S4. **Prompt (wörtlich in Claude)**

    Welche Modelle habe ich in designIQ?

**Entscheidend:** Claude fragt nicht nach dem Ordner. Erwartet: eine Liste mit dem Prozess aus S1. Im Tool-Verlauf beginnt das Ergebnis von list_models mit "1 model in /Users/deinname/designIQ" und endet mit:

    Folder: /Users/deinname/designIQ (the only recent designIQ folder, as none was named; pass `root` for another)

Notiere, ob Claude dir im Chat sagt, welcher Ordner das ist.

S5. **Prompt (wörtlich in Claude)**

    Rufe das Tool whereami von designIQ local auf und zeig mir die Ausgabe vollständig und unverändert.

Erwartet unter anderem diese Zeilen:
- "detection: rule e chose /Users/deinname/designIQ";
- "designIQ workspace: /Users/deinname/designIQ (exists, with designiq.yml)";
- "recent folders: 1 (state file /Users/deinname/Library/Application Support/designIQ/state.json): /Users/deinname/designIQ".

## 6. Zwei Ordner: Claude fragt wieder

Hast du ~/designiq-local-test aus Teil 1 nicht mehr, leg ihn mit dem Terminal-Block aus Teil 1, Schritt 3 neu an.

S6. Im selben Chat. **Prompt (wörtlich in Claude, mit deinem Pfad)**

    Nutze mit use_folder von designIQ local den Ordner /Users/deinname/designiq-local-test und liste dann die Modelle mit list_models auf.

Erwartet: die Modelle aus Teil 1. Das Ergebnis von list_models beginnt mit "N models in /Users/deinname/designiq-local-test", N ist die Zahl der Modelle dort.

Beende Claude Desktop ganz (Cmd+Q), starte es neu und beginne einen neuen Chat ohne Ordner.

S7. **Prompt (wörtlich in Claude)**

    Welche Modelle habe ich in designIQ?

**Entscheidend:** Jetzt gibt es zwei gemerkte Ordner. Erwartet: Claude fragt, ob du ~/designIQ oder ~/designiq-local-test meinst, und listet nichts auf, bevor du gewählt hast. Antworte mit einem der beiden und notiere, ob die Liste danach stimmt.

## 7. Was designIQ sich merkt

S8. **Terminal**

    ls -l ~/Library/Application\ Support/designIQ/state.json
    cat ~/Library/Application\ Support/designIQ/state.json

Erwartet: Rechte "-rw-------". Der Inhalt ist ein kurzes JSON mit "version": 1 und unter "folders" nur Pfade ("path") und Uhrzeiten ("lastUsed"), den neuesten Ordner zuerst. Kein Modellname, kein Dateitext.

## 8. Aufräumen

Den Test-Arbeitsbereich kannst du behalten. Willst du deinen alten zurück:

**Terminal**

    mv ~/designIQ ~/designIQ.teil-3
    test -e ~/designIQ.vor-teil-3 && mv ~/designIQ.vor-teil-3 ~/designIQ

## Was du mir zurückschickst

An die VM-Sitzung, die dir diese Anleitung gegeben hat:
- S1: wie gefragt wurde (Chat, Formular oder beides), wie lange es dauerte und der Screenshot vom Tool-Verlauf;
- S2: die Ausgabe von ls und cat;
- S4 und S7: ob Claude nachfragte, die Antwort von Claude wörtlich (als Text) und die Zeile "Folder: ...";
- S5: die Ausgabe von whereami als Text;
- S8: die Ausgabe von ls und cat;
- jede Abweichung von "Erwartet", jede Fehlermeldung wörtlich und jeden Versuch von Claude, eigene Datei-Werkzeuge zu benutzen;
- die Version von Claude Desktop (Menü Claude > Über Claude bzw. About Claude) und von macOS.
