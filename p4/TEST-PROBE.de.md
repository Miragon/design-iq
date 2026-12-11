# designIQ Probe: was Claude Desktop beim Neuladen mit einem Modeler macht

Ein Test auf deinem Mac mit dem aktuellen Claude Desktop, bevor wir etwas bauen. Stand: 11. Dezember 2026, Build bb7182e (main) mit der Probe aus apps/local/probe; ihre Quellen liegen neben dieser Anleitung im Ordner p4/probe. Die Probe hat ihre eigene Version 0.1.0. Dauer etwa 30 bis 45 Minuten.

Wenig Zeit: Die [Kurzfassung](TEST-PROBE-KURZ.de.md) nimmt nur die Schritte, die über den Entwurf entscheiden, und dauert etwa 15 Minuten.

Warum: Geplant ist, dass ein Modeler von designIQ weiß, welches Modell er zeigt, auch nachdem Claude den Chat neu geladen hat, und dass Claude fragen kann, was ein Modeler gerade zeigt. Der Plan dafür: Der Server vergibt beim Öffnen eines Modelers einen Schlüssel und schreibt ihn in die Antwort des Öffnen-Tools. Lädt Claude den Chat neu, baut es den Modeler aus der gespeicherten Antwort wieder auf, ohne den Server zu fragen. Der Modeler findet den Schlüssel darin und liest beim Server, welches Modell er zuletzt zeigte. Den Browser-Speicher kann er dafür nicht nehmen: Claude sperrt ihn in solchen Ansichten. Claude selbst fragt mit demselben Schlüssel aus dem Gesprächsverlauf beim Server nach. Ob Claude Desktop dabei mitspielt, hat noch niemand gesehen.

Die Probe prüft genau diesen Weg, mit einer Ansicht, die statt eines Modells nur einen Zustand A oder B zeigt, und schreibt dazu alles mit, was sie über Claude Desktop erfährt. Sie ist nicht designIQ:
- eine eigene kleine Erweiterung "designIQ Probe" (Kennung designiq-probe). Sie tritt neben "Miragon Design" (Kennung design-iq-local) und ersetzt es nicht;
- sie öffnet keine Modelle, braucht keinen Ordner und liest keine Datei von dir;
- sie schreibt nur in den Ordner ~/Library/Application Support/designIQ-probe: das Log log.jsonl (eine Zeile je Ereignis; dein Home-Ordner steht darin als ~, nie mit deinem Namen) und im Unterordner views eine kleine Datei je geöffneter Ansicht. Die Ansicht selbst versucht nur, eine Kennung in den Browser-Speicher zu schreiben: Ob das geht, ist eine der Fragen (Q1). Wie bei jeder Erweiterung legt Claude Desktop selbst einen Ordner für die installierte Erweiterung an und ein Log unter ~/Library/Logs/Claude;
- danach kannst du sie wieder entfernen, siehe "Aufräumen".

Die Fragen, die die Probe beantworten soll. Jeder Schritt nennt die seinen:
- Q1: Welchen Ursprung (Origin) hat die Ansicht, und gehen localStorage, sessionStorage, IndexedDB, Cookies, Cache, BroadcastChannel zwischen zwei Ansichten und window.name?
- Q2: Ruft Desktop das Öffnen-Tool beim Server noch einmal auf, wenn du den Chat neu lädst, wegscrollst, den Chat schließt und wieder öffnest oder Desktop neu startest?
- Q3: Welche Teile der Tool-Antwort bekommt die Ansicht beim ersten Mal und nach jedem Neuaufbau (Text, structuredContent, _meta), und wo findet sie den Schlüssel?
- Q4: Was gibt Desktop der Ansicht als toolInfo mit, und was schickt es dem Server bei jedem Aufruf in _meta?
- Q5: Bauen Vollbild, Inline, der Seitenbereich, Verbergen oder Scrollen die Ansicht neu auf, oder halten sie sie an?
- Q6: Braucht eine Nachricht der Ansicht an Claude jedes Mal deine Zustimmung?
- Q7: Der geplante Weg selbst: Die Ansicht setzt einen Zustand, stellt ihn nach einem Neuaufbau über den Schlüssel wieder her, und Claude liest ihn mit dem Schlüssel aus seinem Verlauf.
- Q8: Erreicht eine Notiz der Ansicht über den Modellkontext (ui/update-model-context) Claude?
- Q9: Zeigt Desktop eine Ansicht von 3,4 MB (so groß wäre ein Modeler für alle sieben Notationen), und wie lange braucht sie zum Start?
- Q10: Wie viele Server-Prozesse laufen, und welcher bedient was?

In der VM besteht die Probe ihren Selbsttest (27 von 27) in einem Chromium ohne Fenster, mit einem Rahmen wie dem von Claude. In Claude Desktop lief sie noch nie: Keine der zehn Fragen hat bisher eine echte Antwort.

## So liest du die Schritte

- Ein Block mit der Überschrift **Prompt (wörtlich in Claude)** kommt genau so in das Eingabefeld von Claude.
- Ein Block mit der Überschrift **Terminal** führst du selbst im Programm Terminal aus, nie in Claude. Alle Blöcke gehören in dasselbe Terminal-Fenster.
- Mach die Schritte in dieser Reihenfolge, P3 bis P14 und P16 in Claude Desktop in EINEM neuen Chat, außer wo ein Schritt etwas anderes sagt. Bleib in diesem Chat, auch wenn er langsam wird: Die Schritte bauen aufeinander auf.
- Jeder Schritt hat eine Kennung (P1, P6 und so weiter). Nenn sie, wenn du mir etwas schickst.
- Fragt Desktop, ob Claude ein Tool benutzen darf: Erlaube Tools von "designIQ Probe" (gern immer, "Always allow"), lehne alles andere ab und notiere, dass Claude es versucht hat. Fragt Desktop auch bei einem Knopf in der Ansicht, ob ein Tool benutzt werden darf (probe_log, probe_state_get, probe_state_set: die ruft nur die Ansicht auf, nie Claude), erlaube es und notiere, bei welchem Knopf.
- "Erwartet" nennt, was Terminal, Tools oder die Ansicht zeigen. Antworten der Tools stehen im aufgeklappten Tool-Verlauf. Claudes Antwort im Chat formuliert Claude selbst, sie weicht jedes Mal ab.
- Was unter "Erwartet" eingerückt steht, kam aus einem Lauf genau dieses Builds in der VM: der Terminal-Block unter zsh, mit der Datei aus dem Build statt von GitHub; die Prompts als die Tool-Aufrufe, die Claude daraus macht, an den Server aus der .mcpb, mit einem Home-Ordner nur für den Test und dem Ordner des Logs wie auf dem Mac; die Ansicht in Chromium ohne Fenster (mit eingeschalteter Sandbox), in einem srcdoc-Rahmen mit sandbox="allow-scripts allow-forms" wie bei Claude, und mit einem Stellvertreter für Claude, der sich "probe-test-host" nennt. Wie Desktop es laut Berichten tut, liefen dabei zwei Server-Prozesse: einer für Claudes Aufrufe (er meldete sich als local-agent-mode-designiq-probe) und einer für die der Ansicht (claude-ai). Die Uhrzeiten sind deutsche Zeit.
- Bei dir weichen ab: die Schlüssel (pv- oder pb- und zehn Zeichen; jedes Öffnen würfelt einen neuen, notiere deine), die Boot-Kennungen, Uhrzeiten, Prozessnummern und Millisekunden. Was die Ansicht über Claude Desktop zeigt (die Zeilen Origin, In view, Host, Display, toolInfo, Storage, Result fields, dazu die Boot-Nummern nach dem Neuladen), ist genau das, was wir lernen wollen. Dort ist der Wert aus der VM nur ein Beispiel, und eine Abweichung ist ein Ergebnis, kein Fehler.
- **Entscheidend:** markiert die Stellen, deren Antwort über den Entwurf entscheidet (Q2, Q3, Q6, Q7, Q9). Dort genau hinschauen und notieren, am besten mit Screenshot.
- Die Ansicht zeigt nur Kennungen, Zeiten und technische Angaben, nichts von dir. Screenshots kannst du ohne Vorsicht machen und an die VM-Sitzung schicken.

### Die Ansicht

Oben steht "designIQ Probe view" und darunter eine Statuszeile, nach dem Start "Ready: view <Schlüssel>, boot <Nummer>." Darunter die Knöpfe "Set state A", "Set state B", "Send message to Claude", "Tell Claude via model context", "Fullscreen" und "Inline", darunter eine Zeile mit dem Ergebnis des letzten Knopfs. Dann eine Liste mit Angaben, links der Name (Boot, Origin, In view, Host, Display, toolInfo, Storage, Result fields, Key, State, nach 15 Sekunden auch Heartbeat), rechts der Wert. Darunter "Before you try something, mark it here" mit sechs Knöpfen und zuletzt "Events", die Ereignisse mit Uhrzeit, das neueste oben. Ist die Ansicht niedriger als ihr Inhalt, scroll in ihr.

**Boot** zählt, wie oft die Ansicht mit diesem Schlüssel gestartet ist: Steigt die Zahl, hat Desktop die Ansicht neu aufgebaut.

**Die Knöpfe zum Markieren:** Bevor du etwas tust, das die Ansicht neu aufbauen könnte, klick in der Ansicht den passenden Knopf unter "Before you try something, mark it here" ("Reload the chat", "Scroll away and back", "Close and reopen the chat", "Restart Claude", "Side panel or fullscreen", "Hide or minimize the window"). Er schreibt nur eine Zeile ins Log, damit der Bericht am Ende jeden Neuaufbau deiner Aktion zuordnen kann. Erwartet in der Zeile unter den oberen Knöpfen, mit deiner Uhrzeit:

    Marked "Reload the chat" at 14:31:23. Now do it.

Die Schritte sagen jeweils, welchen Knopf.

## 1. Dateien holen

P1. Nur die Erweiterung und ihre Prüfsumme, vom Branch spike/local-plugin, Ordner p4: designiq-probe.mcpb, 969.725 Bytes, SHA-256 ebab8795871dc8d9d126e0ab9bc2ce540c4d3ea54724f9a50bd413595a84c83b. Lade die Datei mit dem Terminal, nicht mit Safari, in einen eigenen Ordner.

**Terminal**

    mkdir -p ~/Downloads/designiq-probe && cd ~/Downloads/designiq-probe
    u=https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/p4
    curl -fsSL -o designiq-probe.mcpb $u/designiq-probe.mcpb
    curl -fsSL -o designiq-probe.mcpb.sha256 $u/designiq-probe.mcpb.sha256
    shasum -a 256 -c designiq-probe.mcpb.sha256
    shasum -a 256 designiq-probe.mcpb
    ls -l designiq-probe.mcpb

Erwartet:

    designiq-probe.mcpb: OK
    ebab8795871dc8d9d126e0ab9bc2ce540c4d3ea54724f9a50bd413595a84c83b  designiq-probe.mcpb
    -rw-r--r-- 1 dev dev 969725 Dec 11 13:30 designiq-probe.mcpb

Die Prüfsumme in der zweiten Zeile muss genau die von oben sein, die Größe 969725. Besitzer und Datum sind bei dir andere. Steht dort etwas anderes, installiere nichts und sag mir Bescheid.

## 2. Installieren

P2. Installieren.
1. Öffne Einstellungen > Erweiterungen (Settings > Extensions) und notiere, was dort steht, bei "Miragon Design" auch Version und an oder aus. Schalte Desktop Commander, Filesystem und alles andere aus, was Dateien lesen oder Befehle ausführen kann: Sonst liest Claude vielleicht das Log der Probe, statt sie zu fragen.
2. Terminal: `open ~/Downloads/designiq-probe` öffnet den Ordner im Finder. Doppelklicke dort designiq-probe.mcpb.
3. Notiere den Dialog: welcher Name dort steht und ob er etwas über "Miragon Design" sagt (ersetzen, Update). Bestätige die Installation.
4. Notiere, was danach in der Liste steht.

Erwartet: ein neuer Eintrag "designIQ Probe", eingeschaltet, Version 0.1.0, und "Miragon Design" steht unverändert daneben, falls es vorher da war.

Ersetzt der neue Eintrag "Miragon Design" oder verschwindet es: Mach einen Screenshot, sag mir Bescheid und mach erst einmal nicht weiter.

## 3. Eine Ansicht und ihr Zustand

Starte einen neuen Chat, ohne Ordner anzuhängen. Die Prompts von P3 bis P14 und von P16 kommen alle in diesen Chat.

P3. Die erste Ansicht (Q1, Q3, Q4).

**Prompt (wörtlich in Claude)**

    Rufe probe_open von designIQ Probe mit dem label eins auf.

Erwartet: probe_open mit dem Ergebnis

    Opened probe view pv-CSQQU2ETXJ "eins"; to read what this view shows, call probe_state with key pv-CSQQU2ETXJ.

Notiere deinen Schlüssel (pv- und zehn Zeichen). Kennt Claude das Tool nicht, beende Desktop mit Cmd+Q, starte es neu und schick den Prompt im selben Chat noch einmal.

Dann erscheint die Ansicht, im Gespräch oder im Seitenbereich neben dem Gespräch. In der VM zeigte sie diesen Titel, diese Statuszeile und diese Angaben (die Knöpfe hier weggelassen):

    designIQ Probe view
    Ready: view pv-CSQQU2ETXJ, boot 1.

    Boot           1 (id WTH7ZBBT), logged via pid 3499434 (claude-ai)
    Origin         null (about: about:srcdoc)
    In view        yes (ratio 1) since 14:31:05
    Host           {"name":"probe-test-host","version":"1.0.0"}; capabilities openLinks, serverTools, logging, updateModelContext, message
    Display        inline (available: inline, fullscreen)
    toolInfo       id 2, tool probe_open
    Storage        localStorage SecurityError, sessionStorage SecurityError, cookie SecurityError, broadcastChannel ok, windowName ok, caches SecurityError, indexedDB SecurityError
    Result fields  content 1 text(s), structuredContent, _meta; input yes
    Key            pv-CSQQU2ETXJ (found in content, structuredContent, _meta)
    State          none set yet

So muss es bei dir dastehen: der Titel, "Ready: view <dein Schlüssel>, boot 1.", bei Key dein Schlüssel und bei State "none set yet". Alles andere ist der Wert aus der VM und nur ein Beispiel: Origin und Storage (Q1), Host und toolInfo (Q4) und Result fields (Q3) von Claude Desktop wollen wir gerade erst lernen.

Notiere:
1. Wo die Ansicht erscheint: im Gespräch, im Seitenbereich oder an beiden Stellen. Screenshot des ganzen Fensters.
2. Einen Screenshot der ganzen Ansicht, auf dem alle Zeilen von Boot bis State lesbar sind (scroll in der Ansicht, falls nötig, und mach dann zwei).
3. Ungefähr wie viele Sekunden von der Antwort des Tools im Gespräch bis "Ready" vergingen (zum Vergleich in P14).
4. Bleibt die Statuszeile auf etwas anderem stehen als "Ready: …", etwa "Connecting to the host." oder "The host has not answered the connection for 10 s.": den Wortlaut.

**Entscheidend (Q3):** Bei Key steht dein Schlüssel aus der Antwort oben. Steht dort "NOT found", kann die Ansicht ihren Zustand nie wiederfinden. In der VM sah das, mit einer Antwort ohne Schlüssel, so aus:

    No key found in the tool result: this view cannot restore a state.

    Key            NOT found
    State          no key

Mach dann einen Screenshot und trotzdem weiter: Der Bericht in P16 sagt, was ankam.

P4. Ein Zustand. Klick in der Ansicht auf "Set state B".

Erwartet in der Zeile unter den Knöpfen und bei State:

    State B set in 23 ms via pid 3499434.

    State          B, set 14:31:06 by pid 3499434 (claude-ai)

Notiere die Prozessnummer und den Namen in der Zeile State und ob es dieselben sind wie in der Zeile Boot (Q10). Steht statt der ersten Zeile etwas mit "failed", notiere es wörtlich.

P5. Claude fragt nach (Q7).

**Prompt (wörtlich in Claude)**

    Welchen Zustand zeigt die Probe-Ansicht, die du eben geöffnet hast? Frag designIQ Probe danach.

Erwartet: probe_state mit deinem Schlüssel als keys, mit dem Ergebnis

    pv-CSQQU2ETXJ "eins" (small): state B, set 2026-12-11T13:31:06.374Z by pid 3499434 (claude-ai) on boot 1; boots 1, last 2026-12-11T13:31:05.580Z.

Die Zeiten hier sind UTC (das Z am Ende), im Winter also eine Stunde hinter der Uhr der Ansicht.

**Entscheidend (Q7):** Klapp den Aufruf auf. Steht bei keys genau dein Schlüssel aus P3, und sagt die Antwort "state B"? Ruft Claude probe_state ohne keys auf, kommt dieselbe Zeile auch (ohne keys nennt die Antwort die zehn neuesten Ansichten), aber Claude hat den Schlüssel nicht benutzt: Notiere das. Antwortet Claude, ohne probe_state aufzurufen, notiere seine Antwort wörtlich.

## 4. Neu aufbauen: Neuladen, Seitenbereich, Scrollen

P6. Den Chat neu laden (Q2, Q3, Q7). Klick in der Ansicht auf "Reload the chat". Drück dann Cmd+R: Das lädt das Fenster von Claude neu. Geschieht nichts, nimm im Menü View (Ansicht) den Eintrag Reload (Neu laden), falls es ihn gibt, und notiere, was du genommen hast. Warte, bis der Chat wieder steht, und such die Ansicht (im Gespräch hochscrollen oder im Seitenbereich). Ist ihr Platz leer, warte 10 Sekunden.

Erwartet: Die Ansicht startet neu. In der VM, die der neu aufgebauten Ansicht wie Claude laut Berichten nur den Text der Antwort noch einmal gab, ohne structuredContent und _meta, stand dann:

    Ready: view pv-CSQQU2ETXJ, boot 2.

    Boot           2 (id SWKBJGPT), logged via pid 3499434 (claude-ai)
    Result fields  content 1 text(s), no structuredContent, no _meta; input yes
    Key            pv-CSQQU2ETXJ (found in content)
    State          B (restored; set 2026-12-11T13:31:06.374Z by pid 3499434)

Notiere: Erscheint ein neuer Aufruf von probe_open im Gespräch (zähl die Tool-Aufrufe)? Steht bei toolInfo dasselbe wie in P3 (Q4)? Und mach einen Screenshot der ganzen Ansicht.

**Entscheidend (Q2, Q3, Q7):**
1. Steht bei Key derselbe Schlüssel wie in P3, bei Boot 2 (oder mehr) und bei State "B (restored; …)"? Dann trägt der Plan über ein Neuladen.
2. Ein anderer Schlüssel oder ein neuer probe_open-Aufruf heißt: Desktop hat das Tool beim Neuladen noch einmal aufgerufen (Q2).
3. Was steht bei Result fields (Q3)? Kommen structuredContent und _meta nach dem Neuladen noch an?
4. "Key NOT found": Der Schlüssel kam nach dem Neuladen nicht an. Steht bei Boot noch 1: Die Ansicht wurde nicht neu aufgebaut.

P7. Vollbild, Inline und der Seitenbereich (Q5). Klick in der Ansicht auf "Side panel or fullscreen", dann auf "Fullscreen".

Erwartet in der VM, deren Stellvertreter für Claude jeden Wunsch erfüllte:

    Asked for fullscreen, got fullscreen after 22 ms.

    Display        fullscreen (available: inline, fullscreen)

Lehnt Desktop ab, steht dort laut Code "Asked for fullscreen:" mit der Meldung von Desktop. Notiere, was Desktop tut (Screenshot), die Zeile unter den Knöpfen, Display und ob Boot gestiegen ist. Klick dann auf "Inline". Erwartet in der VM:

    Asked for inline, got inline after 21 ms.

Notiere wieder, was geschieht, die Zeile und Boot. Liegt die Ansicht im Seitenbereich und hat er einen Knopf zum Schließen: Schließ ihn und öffne die Ansicht wieder, etwa über ihre Karte im Gespräch, falls es eine gibt. Notiere, wie das ging, und Boot danach.

P8. Wegscrollen und Verbergen (Q5, Q2). Liegt die Ansicht jetzt im Gespräch, klick auf "Scroll away and back" und schick:

**Prompt (wörtlich in Claude)**

    Schreib die Zahlen von 1 bis 120 untereinander, jede in einer eigenen Zeile, ohne weiteren Text.

Scroll nicht zur Ansicht zurück, bis Claude fertig ist und danach mindestens 40 Sekunden vergangen sind (auf die Uhr schauen). Scroll dann zur Ansicht hoch und notiere Boot, In view und Heartbeat. In der VM, wo die Ansicht 36 Sekunden außer Sicht war, stand danach:

    In view        yes (ratio 1) since 14:34:44
    Heartbeat      2, last 14:34:37 (gap 15 s, 0 frames)

So liest du das: In view nennt die Uhrzeit, seit der die Ansicht wieder zu sehen ist. Heartbeat zählt die Herzschläge der Ansicht, einen alle 15 Sekunden; "0 frames" heißt, der Browser malte sie in dieser Zeit nicht, "gap 15 s", dass ihre Uhr trotzdem weiterlief. Eine Lücke über 25 s hieße: Die Ansicht war angehalten. Steigt Boot, hat Desktop sie beim Zurückscrollen neu aufgebaut. Liegt die Ansicht nur im Seitenbereich, bewegt das Scrollen sie nicht: Lass diesen Teil weg und notiere das.

Dann Verbergen: Klick auf "Hide or minimize the window", leg Claude mit Cmd+M ins Dock, warte 40 Sekunden und hol es mit einem Klick aufs Dock zurück. Notiere wieder Boot, In view und Heartbeat, und ob unter Events Zeilen "visibility hidden" und "visibility visible" stehen (laut Code; in der VM bleibt eine Seite ohne Fenster immer sichtbar, das ließ sich dort nicht prüfen).

## 5. Nachrichten an Claude

P9. Zwei Nachrichten (Q6). Klick in der Ansicht auf "Send message to Claude".

Erwartet sofort in der Zeile unter den Knöpfen:

    Message 1 sent 14:31:25, waiting for the host.

Laut Berichten fragt Desktop dich, ob die Nachricht gesendet werden darf. Notiere genau, was erscheint (Screenshot), wo, und welche Knöpfe es anbietet. Erlaube die Nachricht nur dieses eine Mal, nicht für immer. Erwartet danach im Gespräch eine Nachricht von dir, in der VM:

    Probe message 1 from view pv-CSQQU2ETXJ. Please reply with OK only.

Claude antwortet wohl mit OK. In der Ansicht steht dann, in der VM ohne Frage nach 174 Millisekunden, bei dir mit der Zeit bis zu deinem Ja:

    Message 1 resolved after 174 ms.

Klick dann noch einmal auf "Send message to Claude" (Message 2) und erlaube auch sie nur einmal.

**Entscheidend (Q6):** Fragt Desktop beim zweiten Mal wieder? Kommen beide Nachrichten im Gespräch an? Lehnt Desktop eine ab, steht in der Ansicht "rejected" mit der Meldung von Desktop; in der VM, deren Stellvertreter die zweite ablehnte:

    Message 2 rejected after 23 ms: ProtocolError: the user declined the message

Geschieht 2 Minuten lang nichts (keine Frage, keine Nachricht, die Zeile bleibt bei "waiting for the host"), notiere das und mach weiter: Die Ansicht wartet bis zu 10 Minuten, und das Log hält fest, ob die Nachricht später noch durchgeht.

P10. Der Modellkontext (Q8). Klick in der Ansicht auf "Tell Claude via model context".

Erwartet, mit einem anderen Codewort:

    Model context 1 (codeword D2SI-ZHJP) resolved after 22 ms. Ask Claude what the view reported.

Notiere dein Codewort. Die Ansicht gibt Desktop dazu diesen Satz für Claude, in der VM:

    The designIQ Probe view pv-CSQQU2ETXJ reports: its state is B, and its codeword is D2SI-ZHJP.

Claude Desktop gibt solche Notizen Berichten nach nicht an Claude weiter ([claude-ai-mcp#826 ui/update-model-context is accepted but never reaches the model (Claude Desktop 1.26832.0)](https://github.com/anthropics/claude-ai-mcp/issues/826)).

**Prompt (wörtlich in Claude)**

    Hat dir die Probe-Ansicht über den Modellkontext etwas gemeldet? Antworte ohne Tool, nur aus dem, was du weißt, und nenne das Codewort, falls du eines kennst.

Notiere Claudes Antwort wörtlich. Nennt Claude dein Codewort, hat die Notiz Claude erreicht; sonst nicht. Beides ist ein Ergebnis. Das Log der Probe hält vom Codewort nur die ersten zwei Zeichen fest: Aus der Probe kann Claude es also nicht haben.

## 6. Zwei Ansichten, ein anderer Chat, ein Neustart

P11. Eine zweite Ansicht (Q1, Q7).

**Prompt (wörtlich in Claude)**

    Rufe probe_open von designIQ Probe noch einmal auf, mit dem label zwei.

Erwartet: probe_open mit dem Ergebnis

    Opened probe view pv-F6PTVKEFHV "zwei"; to read what this view shows, call probe_state with key pv-F6PTVKEFHV.

Notiere den zweiten Schlüssel, wo die zweite Ansicht erscheint, ob sie die erste im Seitenbereich ersetzt und ob die erste noch lebt (zählt ihr Heartbeat weiter, steigt ihr Boot?). Screenshot des ganzen Fensters. Klick in der zweiten Ansicht auf "Set state A". Erwartet:

    State A set in 8 ms via pid 3499434.

**Prompt (wörtlich in Claude)**

    Welche Zustände zeigen die beiden Probe-Ansichten? Frag designIQ Probe danach.

Erwartet: probe_state mit beiden Schlüsseln, mit dem Ergebnis

    pv-CSQQU2ETXJ "eins" (small): state B, set 2026-12-11T13:31:06.374Z by pid 3499434 (claude-ai) on boot 1; boots 2, last 2026-12-11T13:31:23.957Z.
    pv-F6PTVKEFHV "zwei" (small): state A, set 2026-12-11T13:31:27.690Z by pid 3499434 (claude-ai) on boot 1; boots 1, last 2026-12-11T13:31:26.995Z.

Die Zahl hinter boots ist bei dir die Zahl der Starts bis jetzt, also wohl höher.

**Entscheidend (Q7):** Ruft Claude probe_state mit beiden Schlüsseln auf, und nennt jede Zeile den Zustand ihrer Ansicht (eins B, zwei A)?

Ob sich die beiden Ansichten über BroadcastChannel hören (Q1), steht später im Bericht, in den Zeilen "BroadcastChannel". In der VM hörten sie sich nicht:

    BroadcastChannel: heard nothing from another view; another view had logged in the 75 s before boot 1

P12. Den Chat verlassen und wiederkommen (Q2, Q7). Klick in einer der Ansichten auf "Close and reopen the chat". Starte einen neuen Chat (New chat), schick dort nichts und warte 10 Sekunden. Öffne dann den Test-Chat wieder über die Liste der Chats links.

Notiere für beide Ansichten Boot, Key und State (Screenshot jeder Ansicht), und ob ein neuer probe_open-Aufruf im Gespräch steht. Erwartet wie in P6: derselbe Schlüssel, Boot höher, State "B (restored; …)" bei eins und "A (restored; …)" bei zwei.

**Entscheidend (Q2, Q7):** Haben beide Ansichten ihren Schlüssel und ihren Zustand wieder, ohne neuen Aufruf von probe_open?

P13. Claude Desktop neu starten (Q2, Q7, Q10). Klick in einer der Ansichten auf "Restart Claude". Beende Claude Desktop mit Cmd+Q, starte es wieder und öffne den Test-Chat über die Liste links. Notiere für beide Ansichten wieder Boot, Key und State (Screenshots). Dann:

**Prompt (wörtlich in Claude)**

    Welchen Zustand zeigt die Probe-Ansicht eins jetzt? Frag designIQ Probe danach.

Erwartet: probe_state mit dem Schlüssel von eins. In der VM, nachdem beide Server-Prozesse beendet und zwei neue gestartet waren:

    pv-CSQQU2ETXJ "eins" (small): state B, set 2026-12-11T13:31:06.374Z by pid 3499434 (claude-ai) on boot 1; boots 3, last 2026-12-11T13:31:29.029Z.

und in der Ansicht eins:

    Ready: view pv-CSQQU2ETXJ, boot 3.

    Boot           3 (id BTWOGYQO), logged via pid 3500162 (claude-ai)
    State          B (restored; set 2026-12-11T13:31:06.374Z by pid 3499434)

Bei Boot steht die Nummer eines neuen Prozesses, bei State die des alten: Der Zustand hat den Neustart auf der Platte überlebt.

**Entscheidend (Q2, Q7, Q10):** Erscheinen die Ansichten nach dem Neustart wieder, mit ihrem Schlüssel und ihrem Zustand? Findet Claude den Schlüssel von eins noch in seinem Verlauf und bekommt "state B"?

## 7. Die große Ansicht

P14. Die große Ansicht (Q9). Schau auf die Uhr, bevor du schickst:

**Prompt (wörtlich in Claude)**

    Rufe probe_open_big von designIQ Probe mit dem label gross auf.

Erwartet: probe_open_big mit dem Ergebnis

    Opened big probe view pb-YSCKRC25CR "gross"; to read what this view shows, call probe_state with key pb-YSCKRC25CR.

Dann die Ansicht mit dem Titel "designIQ Probe, big view" und, in der VM:

    Ready: view pb-YSCKRC25CR, boot 1.

Zähl die Sekunden von der Antwort des Tools im Gespräch bis zu "Ready". Die Ansicht ist 3.400.142 Bytes groß, die kleine etwa 0,62 MB. Genauere Zeiten misst die Ansicht selbst, sie stehen im Bericht unter "Boot timing". In der VM, ohne Netz und ohne Claude dazwischen:

      big view (3.40 MB), 1 boot: open->frame median 305 ms (max 305 ms), head->script median 196 ms (max 196 ms), first frame median 104 ms (max 104 ms), script->connected median 108 ms (max 108 ms), script->key median 208 ms (max 208 ms)
      small view (0.62 MB), 4 boots: open->frame median 64 ms (max 64 ms), head->script median 25 ms (max 45 ms), first frame median 5 ms (max 55 ms), script->connected median 7 ms (max 60 ms), script->key median 26 ms (max 68 ms)
      app-only tools bound to the small view, called from the big view: worked in all 1 boot(s)

Steht in der großen Ansicht eine Zeile "App tools", hat Desktop ihr die Tools verweigert, die zur kleinen Ansicht gehören, und sie nahm ihre eigenen. In der VM, mit einem Stellvertreter, der genau das tat:

    App tools      the big view's own (the small view's were refused: ProtocolError: this host lets a view call only the tools bound to its own resource (probe_log))

**Entscheidend (Q9):**
1. Erscheint die große Ansicht und kommt sie bis "Ready"? Nach wie vielen Sekunden, verglichen mit der kleinen in P3?
2. Steht dort eine Zeile "App tools"? Dann dürfen in Desktop die Modeler 2 bis 7 von designIQ die Tools nicht aufrufen, die zum ersten gehören. Screenshot.

## 8. Im Code-Tab (optional)

P15. Nur wenn Claude Desktop einen Tab "Code" hat und du noch Zeit hast (Q4, Q3). Wechsle in den Tab Code und starte dort eine Sitzung, etwa im Ordner ~/Downloads/designiq-probe.

**Prompt (wörtlich in Claude)**

    Rufe probe_open von designIQ Probe mit dem label code auf.

Kennt Claude dort das Tool nicht: Notiere das, lass P15 weg und geh zurück in den Tab Chat zum Test-Chat.

Sonst notiere, was der Tool-Verlauf als Antwort zeigt. Entweder denselben Satz wie in P3, oder statt seiner die Daten als JSON; in der VM sahen diese für das label code so aus:

    {"key":"pv-4PJKPHHFBZ","label":"code","pid":3502513}

Notiere auch, ob eine Ansicht erscheint, mit Screenshot. Bekommt die Ansicht nur dieses JSON als Text, findet sie den Schlüssel trotzdem; in der VM:

    Result fields  content 1 text(s), no structuredContent, no _meta; input yes
    Key            pv-4PJKPHHFBZ (found in content)

Was der Code-Tab dem Server bei jedem Aufruf mitgibt (etwa claudecode/toolUseId), steht im Bericht in den Zeilen der Prozesse. Geh danach zurück in den Tab Chat zum Test-Chat.

## 9. Der Bericht

P16. Im Test-Chat:

**Prompt (wörtlich in Claude)**

    Rufe probe_report von designIQ Probe auf und gib die Ausgabe vollständig und unverändert in einem Codeblock wieder.

Erwartet: probe_report mit einem Bericht, der in der VM so begann:

    designIQ Probe report, 14:31:32.189 local time (UTC+01:00; every time below is local, the log lines carry UTC), 2026-12-11, build bb7182e, answered by pid 3500148 (local-agent-mode-designiq-probe)
    Log: ~/Library/Application Support/designIQ-probe/log.jsonl (107 lines); views: ~/Library/Application Support/designIQ-probe/views
    First line 14:31:04.151, last 14:31:32.187

    Server processes (4 logged, at most 2 running at once; a process without an exit line counts until its last line):

"build bb7182e" muss genau so dastehen und bei Log genau dieser Pfad. Danach folgen je Prozess eine Zeile (Q10), die Aufrufe von probe_open (Q2), je Schlüssel ein Block mit jedem Start der Ansicht, deinen Markierungen und allem, was sie erlebt hat (Q1 bis Q8), die Zeiten der Ansichten (Q9) und Claudes Fragen mit probe_state (Q7). In der VM waren es 65 Zeilen, bei dir werden es mehr. Lange Listen kürzt der Bericht selbst.

Kopier den Bericht am besten aus dem aufgeklappten Tool-Verlauf, sonst aus Claudes Codeblock. Schick ihn als Text, nicht als Screenshot.

## Aufräumen

Erst nachdem du mir alles geschickt hast:
1. Einstellungen > Erweiterungen > "designIQ Probe": deinstallieren. "Miragon Design" bleibt, wie es ist.
2. Den Ordner der Probe in den Papierkorb legen:

**Terminal**

    open ~/Library/"Application Support"

Das öffnet den Ordner im Finder. Zieh dort designIQ-probe in den Papierkorb. Den Ordner ~/Downloads/designiq-probe kannst du ebenso in den Papierkorb legen. Sonst bleibt nichts von der Probe zurück außer ihrem Log bei Claude Desktop in ~/Library/Logs/Claude.

## Was du mir schickst

An die VM-Sitzung, die dir diese Anleitung gegeben hat:
- P1: die Ausgabe von shasum und ls;
- P2: was vorher und nachher in der Liste stand, den Dialog (Screenshot), und ob "Miragon Design" blieb;
- P3: deinen Schlüssel, wo die Ansicht erschien (Screenshot des Fensters), die Screenshots der ganzen Ansicht, die Sekunden bis "Ready" und eine Statuszeile, die nicht "Ready" wurde;
- P4: die Zeile unter den Knöpfen und die Zeile State;
- P5: ob Claude probe_state mit deinem Schlüssel aufrief, die Antwort des Tools und Claudes Antwort;
- P6: was du zum Neuladen genommen hast, ob ein neuer probe_open-Aufruf erschien, ob toolInfo gleich blieb, und den Screenshot der Ansicht danach;
- P7: was Desktop bei Fullscreen und Inline tat (Screenshots), die Zeilen unter den Knöpfen, Display und Boot vorher und nachher, und ob sich der Seitenbereich schließen und wieder öffnen ließ;
- P8: Boot, In view und Heartbeat nach dem Scrollen und nach dem Verbergen, und die Zeilen mit visibility unter Events;
- P9: was Desktop jeweils fragte (Screenshot, wo, welche Knöpfe), ob es beim zweiten Mal wieder fragte, die Zeilen der Ansicht zu beiden Nachrichten und ob beide im Gespräch ankamen;
- P10: dein Codewort und Claudes Antwort wörtlich;
- P11: wo die zweite Ansicht erschien, was aus der ersten wurde (Screenshot), und die Antwort von probe_state;
- P12 und P13: Boot, Key und State beider Ansichten nach dem Wiederkommen und nach dem Neustart (Screenshots), ob probe_open neu aufgerufen wurde, und die Antwort von probe_state in P13;
- P14: ob die große Ansicht erschien, die Sekunden bis "Ready", und eine Zeile "App tools" (Screenshot);
- P15, falls gemacht: ob Claude im Code-Tab das Tool kannte, die Antwort im Tool-Verlauf und ob eine Ansicht erschien;
- P16: den ganzen Bericht als Text;
- jede Abweichung von "Erwartet", jede Fehlermeldung wörtlich und jeden Versuch von Claude, andere Tools zu benutzen;
- die Versionen von Claude Desktop (Menü Claude > Über Claude) und macOS;
- nur wenn ich darum bitte: das Log der Probe, ~/Library/Application Support/designIQ-probe/log.jsonl (darin stehen Schlüssel, labels, Tool-Namen, Zeiten und Prozessnummern, dein Home-Ordner nur als ~), und das Log von Claude Desktop aus ~/Library/Logs/Claude, die neueste Datei mit "designIQ Probe" im Namen. Das zweite kann den ganzen Datenverkehr mit dem Server enthalten. Schick beide nur an die VM-Sitzung, nie in Claude.
