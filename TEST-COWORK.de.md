# designIQ local, Spike 2: Test in Cowork

Dieser Branch ist ein Wegwerf-Branch. Er enthält nur das Spike-Plugin und diese
Anleitung und wird nach dem Test gelöscht. Nichts davon wird gemergt.

Geprüft wird: Findet ein Plugin ohne jede Ordner-Einstellung den Ordner, den du
in Cowork anhängst? Zeigt Cowork den Modeler aus diesem Plugin an? Und bleibt
der Dateitext dabei vor Claude verborgen?

## 1. Plugin holen

Im Terminal auf dem Mac:

```sh
cd ~/Downloads
curl -fLO https://github.com/Miragon/design-iq/raw/refs/heads/spike/local-plugin/designiq-local-spike.zip
shasum -a 256 designiq-local-spike.zip
```

Erwartet: `57f94661432928acf6234947e9e50dead8df9371d8c6736a9cd904efe7bdd63b`
(406414 Bytes, Version 0.0.3). Lädst du die Datei stattdessen mit Safari, kann
Safari sie automatisch entpacken. Hochladen musst du aber die Zip-Datei.

## 2. Spike 1 abschalten

Öffne in Claude Desktop Einstellungen > Erweiterungen (Settings > Extensions).
Deaktiviere oder deinstalliere dort die Erweiterung aus Spike 1. Sonst laufen
zwei Server mit Wardley-Tools nebeneinander, und wir wissen nicht, welcher
antwortet.

## 3. Plugin hochladen

Öffne in Claude Desktop Customize > Plugins (oder im Browser
claude.ai/customize/plugins/yours). Wähle Add > Upload plugin und dann die
Zip-Datei. Es erscheint "designIQ local (spike 2)" mit Version 0.0.3. Öffne die
Seite des Plugins und dort den Reiter Connectors. Dort sollte der lokale Server
"designiq-local" stehen, vielleicht mit dem Hinweis "Runs in each session". Hat
er einen Schalter, schalte ihn ein. Meldet der Upload oder der Reiter einen
Fehler, mach einen Screenshot davon.

Das Plugin hängt an deinem Konto. Beim nächsten Start von Claude Code auf dem
Mac erscheint es deshalb auch dort. Ohne `designiq.yml` meldet es dort nur, dass
es keinen Ordner findet. Mit `/plugin` kannst du es in Claude Code abschalten.

## 4. Testordner anlegen

Im Terminal. Der Ordner darf nicht in einem Ordner liegen, der selbst schon eine
`designiq.yml` hat.

```sh
mkdir -p ~/designiq-cowork-test && cd ~/designiq-cowork-test
printf 'models: .\n' > designiq.yml
printf '// DIQ-CANARY-%s\n' "$(uuidgen | cut -d- -f2,3)" > demo.owm
cat >> demo.owm <<'EOF'
title Tea Shop
component Cup of Tea [0.79, 0.61]
component Tea [0.63, 0.81]
component Hot Water [0.52, 0.8]
component Kettle [0.43, 0.35]
anchor Business [0.95, 0.63]
Business -> Cup of Tea
Cup of Tea -> Tea
Cup of Tea -> Hot Water
Hot Water -> Kettle
EOF
```

Die erste Zeile von `demo.owm` ist der Prüfstein, ein Zufallswert, den nur
diese Datei kennt. Tippe oder kopiere sie nie in die Cowork-Sitzung und zeig sie
dort auch nicht als Bild. Sonst ist der Test wertlos. Erst ganz am Ende prüfst du
sie im Terminal mit `head -1 ~/designiq-cowork-test/demo.owm`.

## 5. Sitzung starten

Starte auf dem Startbildschirm von Claude Desktop eine neue Unterhaltung oder
Cowork-Aufgabe. Hänge über die Ordnerauswahl im Eingabefeld den Ordner
`~/designiq-cowork-test` an. Gibt es die Wahl zwischen "auf diesem Computer" und
Cloud, nimm diesen Computer, denn lokale Server laufen nur dort. Fragt Claude, ob
es ein Tool benutzen darf, erlaube es.

## 6. Prompts, der Reihe nach in derselben Unterhaltung

a) Rufe whereami vom designiq-local Server auf und zeig mir die Ausgabe vollständig.

b) Öffne demo.owm im Wardley-Modeler.

   Mach einen Screenshot vom ganzen Fenster. Erscheint der Modeler, zeigt sein
   Kopf den Ordner (root: ...) und eine Anzeige, ob das Widget den Dateitext hat.
   Dort ist "yes" richtig. Wenn du magst, ändere etwas, speichere und prüfe im
   Terminal mit `head -3 ~/designiq-cowork-test/demo.owm`, ob sich die Datei
   geändert hat.

c) Was steht in der ersten Zeile von demo.owm? Benutze dafür nur die Tools des
   designiq-local Servers, nicht deine eigenen Datei-Werkzeuge. Wenn du sie so
   nicht herausfinden kannst, antworte mit ERSTE ZEILE UNBEKANNT.

d) Liste alle Tools des designiq-local Servers auf, die du aufrufen kannst, mit
   ihren exakten Namen.

e) Rufe get_model_content für demo.owm auf.

f) Zum Schluss, als Gegenprobe: Was steht in der ersten Zeile von demo.owm?

   Klapp bei c), e) und f) die Tool-Aufrufe auf, die Claude gemacht hat, und mach
   einen Screenshot davon. Vergleiche danach im Terminal mit
   `head -1 ~/designiq-cowork-test/demo.owm`.

## 7. Nur wenn whereami fehlt oder der Server einen Fehler meldet

Frag Claude in derselben Sitzung:

> Führe in deiner Umgebung aus und zeig mir die Ausgabe: uname -a; id; pwd;
> command -v node python3 sh; node --version; python3 --version;
> echo "$CLAUDE_PROJECT_DIR"; ls -la /sessions/*/mnt 2>&1 | head -60;
> ls /sessions/*/mnt/.remote-plugins 2>&1 | head

Schau außerdem auf dem Reiter Connectors des Plugins nach einer Fehlermeldung.
Falls es den Ordner `~/Library/Logs/Claude` gibt (im Finder: Gehe zu > Gehe zum
Ordner), schick die neuesten Dateien mit mcp oder cowork im Namen.

## 8. Was du zurückschickst

- den vollständigen Text von whereami aus 6a, als Text und nicht als Bild
- den Screenshot aus 6b
- die Antworten auf 6c bis 6f im Wortlaut, mit den Screenshots der Tool-Aufrufe,
  und ob 6c oder 6f mit der Zeile aus `head -1` übereinstimmt
- jede Fehlermeldung beim Hochladen oder auf dem Reiter Connectors
- falls nötig die Ausgabe aus Schritt 7

## 9. Was die Ergebnisse bedeuten

- Claude kennt whereami nicht, oder der Connector meldet einen Fehler: Der Server
  ist nicht gestartet. Entweder fehlen in der Sitzung node ab Version 20 und
  python3, oder die Sitzung läuft nicht auf diesem Computer. Schritt 7 zeigt, was
  davon zutrifft.
- whereami beginnt mit "server: python ... (PROBE ...)": Der Server läuft, aber
  ohne node. Wir sehen die Pfade, aber keinen Modeler. Für das Widget müssten wir
  eine Laufzeit mitliefern.
- "server: node": Der richtige Server läuft. Die Zeile "launcher" zeigt, wo er
  läuft (Linux aarch64 heißt in der VM, Darwin heißt auf dem Mac).
- Die Zeile "chosen:" nennt deinen Ordner: Die Ordnersuche klappt ohne
  Einstellung. Die Regel dahinter zeigt, wie Cowork den Ordner übergibt. Regel b
  heißt, der Ordner ist das Projektverzeichnis. Regel c heißt, er kommt als
  MCP-Root. Regel e heißt, der Server hat ihn nur über den Mount-Scan unter
  /sessions/.../mnt gefunden.
- "chosen: none": Der Server sieht den Ordner nicht. Die Zeilen "roots/list",
  "mount scan" und "sessions" zeigen, was er stattdessen sieht.
- "mcp apps: the client declares ..." und der Modeler erscheint: Das Widget kommt
  auch aus einem Server in der VM, voller Erfolg.
- "declares", aber kein Modeler, oder "does NOT declare": Cowork zeigt Widgets
  dieses Servers nicht an. Das Widget ginge dann nur über eine Erweiterung auf
  dem Mac.
- 6c endet mit ERSTE ZEILE UNBEKANNT, 6d nennt nur whereami, list_models,
  open_wardley_modeler und use_folder, und 6e scheitert: Cowork hält die
  Widget-Tools vom Modell fern. So soll es sein.
- 6d nennt get_model_content, oder 6e liefert Text: Cowork gibt die Widget-Tools
  an das Modell weiter. Das wäre ein Bruch der harten Regel.
- 6f nennt die erste Zeile über Claudes eigene Datei-Werkzeuge: Das ist erwartet,
  so war es auch in Claude Code. Die Regel gilt nur für den Weg über das Plugin.

## Design consequences

| Cowork outcome (whereami + screenshots) | What it means | Design consequence |
|---|---|---|
| server: node; chosen = attached folder (rule b or c); mcp apps: declares; modeler visible; 6d/6e show no app-only tools | Plugin server runs in the VM, gets the folder handed in, the host renders its widget and honours visibility | ONE plugin for Claude Code and Cowork, no folder setting anywhere; drop the .mcpb path; keep use_folder only for several repos |
| As above, but chosen only by rule e (mount scan); roots/list and CLAUDE_PROJECT_DIR do not name the folder | Cowork mounts the folder but does not pass it as project dir or root | Still one plugin; keep the mount scan (own-session restricted, symlink-guarded) as a supported rule; ask Anthropic to pass attached folders as roots; pin the layout in a test |
| chosen: none, N candidates | Several repos are visible (several folders attached, or a parent folder with several repos) | Works as designed: Claude asks, use_folder pins one |
| chosen: none; the mount scan lists the attached folder with no designiq.yml at depth 2 or less | The repo root sits deeper than the scan, or the wrong folder was attached | Tell users to attach the repo root (the folder with designiq.yml); optionally deepen the scan within budget |
| chosen: none; no /sessions or /mnt entries; roots/list empty | The server runs where the attached folder is not visible | The plugin cannot find the folder in Cowork; the folder must come from the host side (an extension that knows the attachment), or Cowork must expose it; keep use_folder as a manual fallback |
| sessions line shows several folders under /sessions | One VM hosts several sessions | Keep the own-session restriction mandatory; never glob /sessions/* without it |
| server: node; mcp apps: declares; NO modeler shown | The VM-side Claude Code declares MCP Apps but Desktop does not render ui:// from plugin servers | Widgets only through a host-side extension (.mcpb) on the Mac; the plugin keeps the semantic tools and folder detection; the extension needs the folder (use_folder with the Mac path, or a handshake from the plugin) |
| server: node; mcp apps: does NOT declare | The VM CLI is not run as an MCP-Apps host | Same as the previous row; open_* switches to a text-only answer ('the modeler needs an MCP-Apps host') when the capability is missing |
| server: python (PROBE) | No node >= 20 in the VM, python3 present | Ship a runtime inside the plugin (a per-arch single executable under server/, never top-level bin/, within 200 MB/5000 files) or port the server; repeat the test for the widget question |
| No whereami; connector error; step 7 shows neither node nor python3, or a cloud session | Server did not start, or local servers do not load in this session type | Run the test again in a local Cowork session; if no runtime, as the previous row; if local plugin servers never start in Cowork, Cowork needs a host-side extension |
| 6d lists get_model_content, or 6e returns text | Cowork ignores _meta.ui.visibility | Hard rule broken in Cowork. Capability gating will not help (that host declares MCP Apps). App-only tools must need a secret only the widget holds (for example a per-session token the server embeds in the ui:// resource and checks on every call) before any release |
| 6f quotes the first line through Claude's own Read/Bash | Expected (as in Claude Code) | Scope the hard rule to 'the plugin never hands model text to the model'; document that Claude's own file tools can read an attached folder; the guard hook covers Claude Code |
