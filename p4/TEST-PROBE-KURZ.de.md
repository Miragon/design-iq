# designIQ Probe: die Kurzfassung, etwa 15 Minuten

Die kurze Fassung von [TEST-PROBE.de.md](TEST-PROBE.de.md), mit derselben Datei und demselben Build (bb7182e, Probe 0.1.0). Du klickst nur und schickst am Ende einen Bericht. Abschreiben musst du nichts, denn die Probe schreibt selbst mit, was die Ansicht erlebt: jeden Start, den Schlüssel, den Zustand, die Nachrichten, die Zeiten.

Weggelassen sind gegenüber der langen Fassung: Vollbild und Seitenbereich, Wegscrollen und Verbergen, der Modellkontext, eine zweite Ansicht und der Code-Tab. Was übrig bleibt, entscheidet über den Entwurf: Kommt ein Modeler nach Neuladen, Chatwechsel und Neustart mit seinem Zustand wieder? Kann Claude ihn erfragen? Wie oft fragt Desktop bei Nachrichten nach? Wie lange braucht eine Ansicht von 3,4 MB?

So geht es:
- Ein Block unter **Prompt** kommt wörtlich in Claude, ein Block unter **Terminal** ins Programm Terminal.
- K3 bis K10 gehören alle in denselben neuen Chat.
- Fragt Desktop, ob Claude ein Tool von "designIQ Probe" benutzen darf, erlaubst du es ("Always allow"). Alles andere lehnst du ab.
- Vor jedem Neuladen, Chatwechsel oder Neustart klickst du in der Ansicht den genannten Knopf unter "Before you try something, mark it here". Er schreibt nur eine Zeile ins Log, damit ich im Bericht jeden Neustart der Ansicht deiner Aktion zuordnen kann.

## K1. Holen und prüfen

**Terminal**

    mkdir -p ~/Downloads/designiq-probe && cd ~/Downloads/designiq-probe
    u=https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/p4
    curl -fsSL -o designiq-probe.mcpb $u/designiq-probe.mcpb
    curl -fsSL -o designiq-probe.mcpb.sha256 $u/designiq-probe.mcpb.sha256
    shasum -a 256 -c designiq-probe.mcpb.sha256 && open .

Erwartet ist `designiq-probe.mcpb: OK`, danach öffnet sich der Ordner im Finder. Steht dort etwas anderes, installierst du nichts und sagst mir Bescheid.

## K2. Installieren

1. Schalte in Einstellungen > Erweiterungen (Settings > Extensions) alles aus, was Dateien lesen oder Befehle ausführen kann, etwa Desktop Commander oder Filesystem. Sonst liest Claude vielleicht das Log der Probe, statt sie zu fragen. "Miragon Design" darf an bleiben.
2. Doppelklicke im Finder designiq-probe.mcpb und bestätige die Installation.

Erwartet ist ein neuer Eintrag "designIQ Probe", Version 0.1.0, eingeschaltet, und "Miragon Design" steht unverändert daneben. Ersetzt der neue Eintrag "Miragon Design", machst du einen Screenshot, hörst auf und sagst mir Bescheid.

## K3. Die Ansicht öffnen

Starte einen neuen Chat, ohne Ordner anzuhängen.

**Prompt**

    Rufe probe_open von designIQ Probe mit dem label eins auf.

Erwartet ist eine Ansicht "designIQ Probe view" mit der Zeile "Ready: view pv-…, boot 1." Kennt Claude das Tool nicht, beendest du Desktop mit Cmd+Q, startest es neu und schickst den Prompt im selben Chat noch einmal. Bleibt die Zeile auf etwas anderem als "Ready" stehen, mach einen Screenshot.

Klick in der Ansicht auf "Set state B". Merk dir, wo die Ansicht erschien: im Gespräch, im Seitenbereich daneben oder an beiden Stellen.

## K4. Claude fragt nach

**Prompt**

    Welchen Zustand zeigt die Probe-Ansicht, die du eben geöffnet hast? Frag designIQ Probe danach.

Erwartet: Claude ruft probe_state auf und antwortet mit Zustand B.

## K5. Neu laden

Klick in der Ansicht auf "Reload the chat" und drück dann Cmd+R. Geschieht nichts, nimm im Menü View (Ansicht) den Eintrag Reload (Neu laden), falls es ihn gibt. Warte, bis der Chat wieder steht, und such die Ansicht. Ist ihr Platz leer, warte 10 Sekunden.

Trägt der Plan, steht dort "Ready: view <derselbe Schlüssel>, boot 2." und bei State "B (restored; …)". Steht etwas anderes da, ist das ein Ergebnis und kein Fehler. Mach weiter, der Bericht hält es fest.

## K6. Den Chat wechseln

Klick in der Ansicht auf "Close and reopen the chat". Starte links einen neuen Chat (New chat), schick dort nichts und warte 10 Sekunden. Öffne dann den Test-Chat wieder über die Liste der Chats links.

## K7. Claude Desktop neu starten

Klick in der Ansicht auf "Restart Claude". Beende Desktop mit Cmd+Q, starte es wieder und öffne den Test-Chat über die Liste links.

**Prompt**

    Welchen Zustand zeigt die Probe-Ansicht eins jetzt? Frag designIQ Probe danach.

Erwartet: Claude ruft probe_state mit dem Schlüssel der Ansicht eins auf und antwortet mit Zustand B.

## K8. Zwei Nachrichten an Claude

Klick in der Ansicht auf "Send message to Claude". Fragt Desktop, ob die Nachricht gesendet werden darf, erlaubst du sie nur dieses eine Mal, nicht für immer. Im Gespräch erscheint dann eine Nachricht "Probe message 1 from view …", und Claude antwortet wohl mit OK.

Klick danach noch einmal auf "Send message to Claude" und erlaube auch diese Nachricht nur einmal.

Merk dir, ob Desktop beide Male gefragt hat und welche Knöpfe es anbot. Geschieht 2 Minuten lang nichts, mach mit K9 weiter.

## K9. Die große Ansicht

Schau auf die Uhr, bevor du schickst.

**Prompt**

    Rufe probe_open_big von designIQ Probe mit dem label gross auf.

Erwartet ist eine Ansicht "designIQ Probe, big view" mit "Ready: view pb-…, boot 1." Merk dir ungefähr, wie viele Sekunden es von der Antwort des Tools bis "Ready" dauerte. Steht in der Ansicht eine Zeile "App tools", mach einen Screenshot.

## K10. Der Bericht

**Prompt**

    Rufe probe_report von designIQ Probe auf und gib die Ausgabe vollständig und unverändert in einem Codeblock wieder.

Kopier den Bericht aus dem aufgeklappten Tool-Verlauf, sonst aus Claudes Codeblock.

## Was du mir schickst

1. den Bericht aus K10 als Text, nicht als Screenshot;
2. wo die Ansicht erschien (K3);
3. ob Desktop bei beiden Nachrichten gefragt hat und welche Knöpfe es anbot (K8);
4. die ungefähren Sekunden bis "Ready" bei der großen Ansicht (K9);
5. alles, was anders lief als erwartet, mit Screenshot oder Wortlaut.

## Aufräumen

Erst nachdem du alles geschickt hast: Deinstalliere "designIQ Probe" unter Einstellungen > Erweiterungen und schalte wieder ein, was du in K2 ausgeschaltet hast. Lege dann die Ordner ~/Library/Application Support/designIQ-probe und ~/Downloads/designiq-probe in den Papierkorb (`open ~/Library/"Application Support"` im Terminal öffnet den ersten im Finder).
