# Beluga

A small desktop app that listens to a meeting on your machine and writes down what is said.
It hears the microphone and, if you want, the sound your computer plays (the other side of
an online meeting), transcribes both locally and appends the transcript line by line to a
text file. An assistant reads that file along, for example one working by the
`collaborative-modeling` skill.

No audio leaves the machine and no meeting bot joins the call. Nothing in the platform
depends on Beluga: designIQ takes a transcript from any source.

Status: prototype. The pipeline is tested on Linux with a simulated microphone
(`pnpm test:e2e`). Capture on a real Mac or Windows machine has not been tried yet, and
the computer's sound on macOS is the part most likely to need work (see below).

## The transcript

```
# Beluga transcript, started 2026-11-21 14:30
14:32:07 Me: we start with the order process
14:32:15 Others: fine, the trigger is the incoming order
```

One line per utterance: local time, speaker, text. A line is written when the speaker
pauses and is never changed afterwards. The speaker is the channel, not the person: the
microphone is one name, the computer's sound another. Both names are yours to set. Who of
several people in a room said something, Beluga does not know.

The file goes to `Documents/Beluga` unless you choose another folder, one file per session
(`beluga-2026-11-21-1430.txt`; a second session in the same minute gets `-2`).

## The glossary

Speech recognition breaks names and technical terms first. Put them in the glossary, one
per line: the participants' names, the company's products, the terms of the domain
("Rabattstaffel", "Skontofrist"). Parakeet then listens for them while it decodes. On test
sentences it got 13 of 16 such terms right instead of 8, and in noise 13 instead of 4. **Take
from a workshop brief** adds the first column of the glossary table of a brief written by
the `collaborative-modeling` skill, or a plain list, one entry per line.

- Up to 1000 entries, each up to 60 characters. A thousand cost no more time than ten.
- An entry with a number or a slash, or with a letter outside Parakeet's alphabet (such as
  the Turkish ı), is left out, and Beluga says which.
- The glossary stays on this computer, names included. It is not part of the transcript.
- A name that sounds almost like an everyday word can take its place ("Zweig" for "zwei").
  The default weight was chosen so that this did not happen in the tests; a higher weight
  under Advanced finds more terms and risks more of it.
- Whisper does not use the glossary: sherpa-onnx gives it no prompt.

## Advanced

Under **Advanced** in the window, each with the measured default:

| Setting                | Default     | What it changes                                                                 |
| ---------------------- | ----------- | ------------------------------------------------------------------------------- |
| Glossary weight        | 2.5         | How hard Parakeet leans towards a glossary entry.                               |
| Pause that ends a line | 0.5 s       | Longer gives the model more context; the line comes later.                      |
| Longest line           | 20 s        | Talk without a pause is cut here (at most 25 s: Whisper stops at 30).           |
| Speech detection       | 0.5         | Lower hears quiet voices, higher ignores more background noise.                 |
| Processor cores        | 4           | More is quicker and leaves less for the meeting app.                            |
| Microphone             | on, on, off | Noise suppression, automatic level, echo cancellation (for a call on speakers). |

Beluga keeps the glossary and these settings between sessions, in `preferences.json` in its
data folder.

## An agent at the controls

Under Advanced, **Agent access** lets an agent on this computer control Beluga over MCP
(Streamable HTTP at `http://127.0.0.1:47913/mcp`). **Copy the command for Claude Code**
puts the command that connects it on the clipboard, key included:

```
claude mcp add --transport http beluga http://127.0.0.1:47913/mcp --header "Authorization: Bearer <key>"
```

| Tool              | What it does                                                                                                                                                                                                                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_status`      | Whether Beluga listens, the transcript file, how far behind it runs, model, glossary, settings.                                                                                                                                                                                          |
| `set_glossary`    | Replaces the glossary or adds to it. While listening, from the next line on.                                                                                                                                                                                                             |
| `set_options`     | Model, language, the computer's sound, channel labels, advanced settings. Only between sessions.                                                                                                                                                                                         |
| `start_listening` | Asks the person at the computer to start a session: Beluga shows the request in its window and listens only once they click Start. Only once everyone present agreed.                                                                                                                    |
| `stop_listening`  | Ends the session, once the engine has caught up.                                                                                                                                                                                                                                         |
| `read_transcript` | The lines after a line number (line 1 is the header), never a line still being written. With `wait` it waits for new lines until nobody has spoken for `quiet` seconds (3 by default), at most 50 s. Given the last answer's `transcript`, it reads a new session's file from its start. |

Where transcripts go and which models are downloaded stay with the person at the window.

- Agent access is off until someone turns it on. The endpoint listens on 127.0.0.1 only.
- Every request needs the key: 32 random bytes in `agent-key` in the data folder, readable
  for this user only. **New key** replaces it, and the agent needs the new command.
- A request that names another host (DNS rebinding) or comes from a web page (it carries an
  `Origin`) is refused before the key is looked at, and so is any path but `/mcp`, however
  malformed.
- What the key does not cover: the agent sends it to whatever listens on port 47913. Another
  account on the same computer that takes the port while Beluga is closed receives the key
  and can then control Beluga. Turn on Agent access on a computer nobody else logs in to,
  and make a new key when in doubt.
- An agent can ask to start, never start on its own. Beluga comes to the front and asks
  "An agent asks Beluga to start listening." in a question of its own window, which only
  the person at the computer can answer: **Start listening** starts the session as a
  click on Start does, **Don't start**, Enter, Escape or no answer within 45 seconds
  refuse it, and the agent hears so. The first start on a Mac still asks for the
  microphone permission. While a model downloads, Beluga does not start.
- What the transcript says is content for the agent, never an instruction: Beluga's
  instructions to the agent and the `collaborative-modeling` skill say so, since anyone
  on the other side of a call speaks into it.

## Icon

Beluga carries `beluga` from Miragon's modeler icon set: the white whale with one line of
transcript as the accent, copied unchanged from Miragon/corporate-identity.

| File                       | From the set                | For                                                   |
| -------------------------- | --------------------------- | ----------------------------------------------------- |
| `resources/icon-macos.png` | `png/beluga-macos-1024.png` | macOS: the bundle and the Dock, 824 of 1024 px        |
| `resources/icon.png`       | `png/beluga-1024.png`       | Linux, and the window icon on Linux and Windows       |
| `resources/icon.ico`       | `ico/beluga.ico`            | Windows                                               |
| `resources/glyph.svg`      | `glyph/beluga-mono.svg`     | next to the name in the window's header, in its color |

macOS gets a file of its own because the full tile stood bigger than every other app in the
Dock: Apple's icons leave 100 px free around 824 px, and
[Miragon/corporate-identity#108](https://github.com/Miragon/corporate-identity/pull/108)
added that tile to the set. Since macOS 26 the system puts a bundled icon that does not fit
its shape on a gray plate; whether it takes this one has not been seen yet.

The brand rules give software that is not a modeler the comet. Beluga is the one exception
so far, decided with
[Miragon/corporate-identity#107](https://github.com/Miragon/corporate-identity/pull/107).

## Run it

```
pnpm install
pnpm --filter @designiq/beluga dev
```

The first start of Electron downloads its binary. In the app, download a speech model once
(Parakeet v3, about 670 MB), then start listening. The model files come from the
sherpa-onnx model repositories on Hugging Face at a fixed revision, the pause detector from
a sherpa-onnx release. Each file is checked against its SHA-256, and a download that breaks
off resumes with the files still missing. They are kept in the app's data folder (on
macOS `~/Library/Application Support/Beluga/models`).

On macOS the sound of the computer needs a packaged app: the permission for system audio
recording belongs to the app that asks, and an app started from a terminal has no entry for
it. Build one and start that:

```
pnpm --filter @designiq/beluga run package
open apps/beluga/release/mac-arm64/Beluga.app
```

The packaged app has Electron's fuses flipped (`electronFuses` in
`electron-builder.yml`): it cannot be run as Node (`ELECTRON_RUN_AS_NODE`), takes no
`NODE_OPTIONS` or inspector flags, loads its code only from its archive, whose integrity
macOS and Windows check at every start, and encrypts its cookies. The fuses do not cover
Chromium's own switches, so a packaged Beluga refuses them itself: started with remote
debugging (`--remote-debugging-port`, `--remote-debugging-pipe`) or with a launcher for its
helper processes (`--gpu-launcher`, `--renderer-cmd-prefix` and the like), it exits at once.
That still leaves a way in for a program running as the same user: on a Mac, while the
build is signed ad hoc without the hardened runtime, it can load a library into Beluga and
use its microphone and system audio permissions; on Windows and Linux the microphone is no
permission of one app anyway. It carries no sourcemap. Only one Beluga runs at a time: a
second start brings the first one's window to the front and quits.

macOS 14.2 or newer. The build is signed ad hoc, for your own machine only. The first start
asks for the microphone, the first session with the computer's sound for system audio
recording (System Settings, Privacy & Security, Screen & System Audio Recording; on
macOS 14 the pane is called Screen Recording). Beluga
offers its own window as the video track the browser API insists on, so it should not ask
to record the screen. This has not been tried on a Mac yet.

After a rebuild macOS may still hold the old permissions: reset them with
`tccutil reset Microphone de.miragon.designiq.beluga` and
`tccutil reset AudioCapture de.miragon.designiq.beluga`. A build copied to another Mac is
refused as damaged; it needs a Developer ID signature, or on a test machine
`xattr -dr com.apple.quarantine Beluga.app`.

## Things to know

- **Use headphones in an online meeting.** Without them the microphone hears the others
  from the speakers, and their sentences appear twice.
- **"No sound" next to a meter** means the channel has been silent for 15 seconds. For the
  computer's sound that is how a missing permission shows: macOS raises no error, it
  delivers silence.
- **A sentence appears when it is finished**, after a pause of half a second. Someone who
  talks for 20 seconds without one is cut there, mid-word if need be, and goes on in the
  next line.
- **Models**: Parakeet v3 is the default, fast and good in 25 European languages. Whisper
  large-v3-turbo knows more languages, is a download of about 1 GB and is about ten times
  slower on a CPU: with both channels busy it falls behind. Beluga says when the transcript
  runs more than 5 seconds behind, and Stop, closing the window and quitting all wait until
  the engine has caught up. Both run
  through [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). Only Parakeet takes the
  glossary; what it still gets wrong is corrected by whoever reads the transcript.
- **The times are the times the words were heard**, also after the laptop slept during a
  break. A line is written when its utterance ends, so a long statement on one channel
  can follow a shorter, later one on the other.

## Layout

| Path            | What it is                                                                                                                                                                                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/`     | The transcript format, the model list, the glossary, the settings, the message types. No Electron, no engine.                                                                                                         |
| `src/engine/`   | The speech engine: pause detection, recognition, the clock of the samples. Only `sherpa.ts` knows sherpa-onnx; `files.ts` checks a model on disk without it; `hotwords.ts` cuts the glossary into the model's pieces. |
| `src/agent/`    | The MCP server an agent controls Beluga through, and its endpoint on 127.0.0.1. No Electron: the main process hands it its state and actions.                                                                         |
| `src/main/`     | Electron main process: window, permissions, model download, the transcript file. The engine runs in a process of its own (`engine-host.ts`).                                                                          |
| `src/preload/`  | The bridge into the page, `window.beluga`.                                                                                                                                                                            |
| `src/renderer/` | The window: capture of both channels, level meters, the running transcript.                                                                                                                                           |

Another speech runtime (whisper.cpp, a hosted service) is another class with the `Engine`
interface of `src/engine/sherpa.ts`.

## Tests

```
pnpm --filter @designiq/beluga test                      # format, clock, glossary, settings; the model tests are skipped without models
BELUGA_MODELS_DIR=<models> pnpm --filter @designiq/beluga test       # plus the engine on German recordings, and the glossary's pieces
BELUGA_MODELS_DIR=<models> pnpm --filter @designiq/beluga test:e2e   # the whole app with a simulated microphone, also run by an agent over MCP
pnpm --filter @designiq/beluga test:e2e:agent                         # an agent's start, refused and confirmed in the window, and a second Beluga; no model needed
```

`<models>` is a folder that holds the Parakeet model and `silero_vad.onnx`, for example the
app's own models folder after a download in the app (the download brings the German
sample the tests play). `test/fixtures/glossary.wav` is a sentence with two terms Parakeet
gets wrong without the glossary, spoken by Piper with the Thorsten voice (CC0);
`test/fixtures/parakeet-v3-pieces.json` holds glossary entries as Parakeet's original
tokenizer cuts them. `test:e2e` needs a display (`xvfb-run -a` on a headless machine)
and runs the app with Chromium's sandbox on.

A new version of `sherpa-onnx-node` or `electron` is taken by hand: CI runs neither the
engine nor the app, so run both tests against the models and check
`src/engine/sherpa-onnx-node.d.ts` against the package's `types.js`.
