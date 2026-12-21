# Driftwave editor link

The editor link lets another app on the same computer, such as a video editor, use Driftwave as its player. That app can open a file at a given time, play, pause, seek, step frames, change the speed, and follow Driftwave's playhead as it moves.

It's **off by default**. Turn it on in ⚙ › Updates › **Editor link**. It's a local pipe, not a network port, so nothing outside the computer can connect, and on Linux and Mac only your own user account can.

Protocol version: **1**.

## Connecting

| System | Address |
| --- | --- |
| Windows | named pipe `\\.\pipe\driftwave-editor-link-<your Windows user name>` |
| Linux | socket file `~/.config/Driftwave Media Player/editor-link.sock` |
| Mac | socket file `~/Library/Application Support/Driftwave Media Player/editor-link.sock` |

If you hover over the Editor link row in ⚙ while the link is on, the tooltip shows the exact address.

Messages are **one JSON object per line** (UTF-8, ending in `\n`), in both directions. A line may be at most 64 KB long, and up to 4 apps can be connected at once.

**Start by sending `hello`.** Until you do, Driftwave answers every command with an error and sends no events.

## Commands

Every command can carry an `id` (a number or a string). The reply repeats it, with `"ok": true`, or with `"ok": false` and an `error` message. Fields a command doesn't know about are ignored.

| Command | Fields | What it does |
| --- | --- | --- |
| `hello` | | Reply: `app`, `version`, `protocol`. Turns on events for this connection. |
| `state` | | Reply: the current state (see below). |
| `open` | `path` (absolute), `at`? (seconds), `paused`? (true/false) | Adds the file to Up next and plays it, starting at `at`. If that file is already playing, Driftwave just jumps to `at`. |
| `play` / `pause` / `toggle` | | Play, pause, or switch between the two. |
| `seek` | `time` (seconds) | Jumps to `time`. Out-of-range values are clamped to the file's length. |
| `step` | `frames` (may be negative), `fps`? (default 30) | Pauses, then moves `frames / fps` seconds. |
| `speed` | `rate` | One of 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2. |

## State

The reply to `state`, and every `state` event, contains:

```json
{ "file": "clip.mp4", "path": "C:\\Videos\\clip.mp4", "link": null, "title": "clip",
  "time": 12.345, "duration": 61.2, "paused": false,
  "video": true, "width": 1920, "height": 1080, "rate": 1 }
```

`path` is null for links, and `link` holds the page address instead. `duration` is null for live streams.

## Events

Once you've sent `hello`, Driftwave also sends lines that have no `id`:

- `{"event":"state", ...state}` when playback starts or pauses, after a seek, when a new file loads, or when the speed changes.
- `{"event":"time","time":12.3}` about 10 times a second while playing, so you can move your own playhead.
- `{"event":"ended","file":"clip.mp4"}` when a file plays to the end.

## Command line

Even with the link off, you can open a file at a given time: `Driftwave.exe --at=83.5 "C:\Videos\clip.mp4"`. `--at` also takes `m:ss` and `h:mm:ss`. If Driftwave is already running, the file opens in the running window.

## Example (Node.js)

```js
const net = require('net');
const os = require('os');
const address = process.platform === 'win32'
  ? `\\\\.\\pipe\\driftwave-editor-link-${os.userInfo().username}`
  : `${os.homedir()}/.config/Driftwave Media Player/editor-link.sock`; // Mac: ~/Library/Application Support/...

const pipe = net.connect(address);
const send = (msg) => pipe.write(JSON.stringify(msg) + '\n');
let buf = '';
pipe.on('data', (chunk) => {
  buf += chunk;
  for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
    const msg = JSON.parse(buf.slice(0, i));
    if (msg.event === 'time') console.log('playhead', msg.time);
    else console.log(msg);
  }
});
pipe.on('connect', () => {
  send({ id: 1, cmd: 'hello' });
  send({ id: 2, cmd: 'open', path: '/home/me/Videos/clip.mp4', at: 10 });
});
```

## Example (Python, Linux and Mac)

```python
import json, os, socket
s = socket.socket(socket.AF_UNIX)
s.connect(os.path.expanduser("~/.config/Driftwave Media Player/editor-link.sock"))
f = s.makefile("rw")
for msg in ({"id": 1, "cmd": "hello"}, {"id": 2, "cmd": "seek", "time": 42}):
    f.write(json.dumps(msg) + "\n"); f.flush()
    print(f.readline())
```

On Windows, Python can open the pipe as a file: `open(r"\\.\pipe\driftwave-editor-link-NAME", "r+b", buffering=0)`.
