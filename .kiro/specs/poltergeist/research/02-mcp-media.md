# Research 02: `mcp-media` (Python stdio MCP server)

Date of research: 2026-11-22. Machine: macOS 26.2.x, Apple M5 Pro (arm64), Python 3.12.14, uv 0.12.13, Homebrew ffmpeg 9.0.1.
Requirements covered: 3, 4, 5, 5A, 7, 16.

Legend: **[V]** verified by running code or commands on this machine today. **[D]** verified from official docs or PyPI metadata, not executed. **[?]** unverified or inferred.
Scratch experiments are in `/tmp/exp` (not part of the repo). Every code sketch below marked [V] was executed.

---

## 0. Findings that change the design (read first)

1. **The `mcp` SDK is now v2 and `FastMCP` no longer exists in it.** `mcp 2.3.0` (2026-10-02) renamed the class to `MCPServer`: `from mcp.server import MCPServer`. The old import `mcp.server.fastmcp.FastMCP` is gone, not deprecated. v1.30.0 (2026-09-07) is still maintained. [D] https://py.sdk.modelcontextprotocol.io/whats-new/ , https://py.sdk.modelcontextprotocol.io/migration/ , https://pypi.org/project/mcp/#history
2. **The Homebrew `ffmpeg` formula (9.0.1 installed, 9.0.2 current) has no libass, no freetype, no `subtitles`, `ass` or `drawtext` filter.** [V] `ffmpeg -filters | grep -E "subtitles|ass|drawtext"` returns nothing; `-buildconf` has no `--enable-libass`. Formula source lists only dav1d, lame, libvmaf, libvpx, openssl, opus, svt-av1, x264, x265, xz. [D] https://raw.githubusercontent.com/Homebrew/homebrew-core/master/Formula/f/ffmpeg.rb . Burning captions (Req 7.4) fails on a default `brew install ffmpeg`. The server must detect this at startup and report `DEPENDENCY_MISSING`, and we need a documented fix (section 3.7).
3. **`faster-whisper 1.2.1` breaks with `av 19.0.2`** (`TypeError: open() got an unexpected keyword argument 'metadata_errors'`). [V] `av` 16.1.0, 17.0.0 and 18.0.0 work. Pin `av>=16,<19`. `faster-whisper` metadata only says `av>=11`, so an unpinned `uv add` resolves to 19.0.2 and fails.
4. **CTranslate2 4.9.0 (2026-11-10) ships an experimental Apple Metal backend** (`device="mps"`). `device="auto"` still picks CPU. [V] works, but no clear speedup in our test (section 2.6). Keep CPU default (Req 5.9), allow `device="mps"` opt-in. [D] https://github.com/OpenNMT/CTranslate2/blob/master/CHANGELOG.md
5. **MediaPipe 1.2.3 no longer has the legacy `mp.solutions` API** [V] (`AttributeError: module 'mediapipe' has no attribute 'solutions'`). Tasks API only. It also pulls `opencv-contrib-python`, `matplotlib`, `sounddevice`; the venv is 294 MB [V]. Recommendation: OpenCV YuNet (section 4).
6. **Python 3.12 is the floor in practice**: `numpy 2.5.5`, `librosa 1.0.1` and `av 19` require >=3.12 [D PyPI]. `mcp` PyPI metadata says `>=3.10`, its README says "Python 3.11+" (inconsistent). Use `requires-python = ">=3.12"`.

---

## 1. MCP server framework

### 1.1 Which package

| | `mcp` (official SDK) | `fastmcp` (PrefectHQ standalone) |
|---|---|---|
| Version today | 2.3.0 (2026-10-02) [D] | 4.2.4 (2026-11-21) [D] |
| Python | PyPI `>=3.10`; README says 3.11+ [D] | `>=3.11` [D] |
| Relationship | Reference implementation. Class `MCPServer`. | Framework on top of the SDK. `fastmcp` -> `fastmcp-slim[client,server]==4.2.4` -> `mcp>=2.3.0,<3` plus authlib, cyclopts, uvicorn, starlette, watchfiles, websockets, pyyaml, openapi-pydantic and more [D PyPI metadata] |
| Fits our need | Yes. Stdio, progress, cancellation, structured output, in-memory test client are all built in. | Adds OpenAPI proxying, auth, background tasks, apps. We need none of these. |

**Recommendation: `mcp>=2.3,<3` with `MCPServer`.** Smaller dependency tree, same primitives, and the project is the spec's reference implementation. Pin `<3` because v2 renamed or removed many names versus v1 and its middleware API is marked provisional.
Sources: https://pypi.org/pypi/mcp/json , https://pypi.org/pypi/fastmcp/json , https://pypi.org/pypi/fastmcp-slim/json , https://github.com/PrefectHQ/fastmcp (README: "FastMCP 1.0 was incorporated into the official MCP Python SDK in 2024").
[?] I did not execute the standalone `fastmcp` package; its error and stdout behavior is not verified.

Protocol versions: v2 speaks MCP 2026-07-28 and still answers 2025-era `initialize` clients on the same stdio server. [D] https://py.sdk.modelcontextprotocol.io/whats-new/ . [V] A raw JSON-RPC `initialize` with `protocolVersion: "2025-11-25"` against our test server succeeded. [?] Which protocol revision Kiro sends is unverified; test with Kiro early.

### 1.2 Stdio and stdout hygiene

Documented behavior (v2): while serving, the SDK moves the protocol wire to a private file descriptor and redirects anything flushed to fd 1 to stderr. Output flushed *before* serving starts (import-time prints) and a `print()` that stays buffered until interpreter exit can still reach the wire. [D] https://py.sdk.modelcontextprotocol.io/run/ (stdio section), https://py.sdk.modelcontextprotocol.io/handlers/logging/

[V] Test on mcp 2.3.0, tool that does `print(..., flush=True)`, `os.write(1, b"...")`, and `subprocess.run(["echo", ...])` (child inherits fd 1): all three ended up on stderr, nothing on stdout. The only offending line on stdout was a `print()` executed at module import time, which a raw-pipe pytest caught (see 6.3).

CTranslate2's C++ logger (`[ctranslate2] [warning] ...`) wrote to stderr; faster-whisper run standalone produced 0 bytes on stdout. [V]

Rules to carry:
- Never `print()`. Configure `logging.basicConfig(stream=sys.stderr)` before anything else. Do not import heavy libs at module import if they might print; import lazily inside tools (also speeds up startup).
- Defense in depth for third-party libs (tqdm, ffmpeg wrappers): at the top of `main()`, before `mcp.run()`, do `sys.stdout = sys.stderr`? [?] Not tested and risky because the SDK needs the real stdout handle. Prefer relying on the SDK's fd diversion plus the raw-stdout pytest in 6.3.
- Run ffmpeg/ffprobe with `stdin=DEVNULL` (`-nostdin`), capture stdout via pipe only for `-progress pipe:1`, stderr to pipe or file. Never inherit.
- tqdm writes to stderr by default. faster-whisper's `log_progress=True` uses tqdm (stderr). [D] faster-whisper source `transcribe()` signature.
- Do not use `ctx.info()` / `ctx.debug()`. v2 deprecates MCP-level logging (`MCPDeprecationWarning`, a `UserWarning` printed to stderr). Use the `logging` module. [D] https://py.sdk.modelcontextprotocol.io/whats-new/ ("Roots, sampling, and protocol logging are deprecated")

### 1.3 Sync vs async tools, threads

[D] v2: a plain `def` tool runs on a worker thread (`anyio.to_thread.run_sync`), so it does not block the event loop. `async def` tools run on the loop. https://py.sdk.modelcontextprotocol.io/whats-new/ ("Behavior that changes without an import error"). [V] confirmed in the traceback of a `def` tool (`anyio.to_thread.run_sync`).

Recommended split:
- CPU-bound faster-whisper, OpenCV, numpy: `def` tools (worker thread). Iterate the segment generator inside the thread, report progress with `anyio.from_thread.run(ctx.report_progress, ...)`, and poll `anyio.from_thread.check_cancelled()` between segments. [V] progress from a `def` tool arrived at the client; [V] cancellation of a `def` tool ran its `finally`.
- ffmpeg subprocess work: `async def` tools using `anyio.open_process`. On cancel, `finally:` kills the process, removes partial output, awaits with `anyio.move_on_after(5, shield=True)`. [V] (ffmpeg killed within the test, partial file removed, cleanup flag written).

### 1.4 Progress

`await ctx.report_progress(progress, total=None, message=None)`; `progress` must strictly increase; it is a no-op if the client sent no progress token. [D] https://py.sdk.modelcontextprotocol.io/handlers/progress/ . [V] stdio client with `progress_callback=` received all reports.

Req 5.3/7.8 ("at least once every 10 s"): ffmpeg `-progress pipe:1` emits a block about every 0.5 s [V], so progress is natural there. For faster-whisper a single segment of a large model can exceed 10 s; add a heartbeat task (async) or report per segment and also from a timer thread, always with a strictly larger `progress` (e.g. `elapsed_seconds` as the unit when `total` is unknown). Do not invent a `total`.

Parsing pitfall [V]: `anyio` `Process.stdout` iterates *chunks*, not lines. Use `BufferedByteReceiveStream(proc.stdout).receive_until(b"\n", 4096)` and guard `out_time_us=N/A`.

### 1.5 Cancellation (Req 3.11)

[D] The SDK cancels the handler task when the client cancels or times out; `async def`: cleanup in `finally`, shielded `anyio.move_on_after(n, shield=True)` for awaited cleanup; `def`: call `anyio.from_thread.check_cancelled()` between units of work, otherwise it runs to the end and its result is discarded. Works over stdio. https://py.sdk.modelcontextprotocol.io/handlers/cancellation/
[V] Both variants: client `move_on_after(0.7)` around `call_tool` -> server `finally` blocks ran; server process stayed alive and served the next call.

### 1.6 Structured output and `type` field (Req 3.9)

[D] The return annotation is the output schema, published as `output_schema` in `tools/list`; results carry text `content` and `structured_content`. Bare `dict` return gives *no* schema (structured_content was `None` in my test [V]). Use Pydantic models with a `type: Literal["transcript"]` field. https://py.sdk.modelcontextprotocol.io/servers/structured-output/
[V] Model with `type: Literal["ok"] = "ok"` produced `output_schema` with `const: "ok"` and `structured_content == {"type":"ok","n":1}`.

### 1.7 Input validation and the Structured_Error (Req 3.5, 3.7, 3.8)

Default behavior [V on 2.3.0]: arguments are validated against the Pydantic-derived schema before the function runs. On failure the client receives `is_error=True` and **plain text** like `Error executing tool val: 2 validation errors for valArguments\ninp.start\n  Input should be greater than or equal to 0 [type=greater_than_equal, ...` with `structured_content=None`. Server log: INFO "rejected arguments: [field names]". Not machine-readable, not our shape.
Other exceptions: only the message `Error executing tool <name>` reaches the client, traceback goes to the server log at ERROR. `MCPError` raised in a tool becomes a JSON-RPC protocol error; `ToolError` text reaches the model. [D] https://py.sdk.modelcontextprotocol.io/servers/handling-errors/
Unknown extra input fields are **ignored by default** [V: `bogus` was accepted]. Use `model_config = ConfigDict(extra="forbid")` on input models to make them `INVALID_INPUT` [?] (not executed).

A tool *can* return `CallToolResult(content=[...], structured_content={...}, is_error=True)` directly and the client sees all three fields intact. [V]

**Working conversion (executed [V])**: subclass `MCPServer` and override the public `call_tool` (signature `call_tool(name, arguments, context=None)`, source line ~533 of `mcp/server/mcpserver/server.py`). The SDK wraps tool-side exceptions in `ToolError`/`UnexpectedToolError` with the original in `__cause__`:

```python
# mcp_media/server.py
import json, logging
from pydantic import ValidationError
from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError, UnexpectedToolError
from mcp.types import CallToolResult, TextContent

log = logging.getLogger("mcp_media")

class MediaError(Exception):                       # our domain error
    def __init__(self, code: str, message: str, details: dict | None = None):
        super().__init__(message)
        self.code, self.message, self.details = code, message, details or {}

def error_result(code, message, details=None) -> CallToolResult:
    body = {"type": "error", "code": code, "message": message, "details": details or {}}
    return CallToolResult(content=[TextContent(type="text", text=json.dumps(body))],
                          structured_content=body, is_error=True)

class MediaServer(MCPServer):
    async def call_tool(self, name, arguments, context=None):
        try:
            return await super().call_tool(name, arguments, context)
        except ToolError as e:
            cause = e.__cause__
            if isinstance(cause, ValidationError):
                fields = [{"field": ".".join(map(str, x["loc"])), "reason": x["msg"], "type": x["type"]}
                          for x in cause.errors(include_url=False, include_input=False)]
                return error_result("INVALID_INPUT", "Invalid tool input", {"fields": fields})
            if isinstance(cause, MediaError):
                return error_result(cause.code, cause.message, cause.details)
            if isinstance(e, UnexpectedToolError):
                # Because we catch here, the SDK no longer logs the traceback. Log it ourselves (Req 3.8).
                log.error("tool %s crashed", name, exc_info=cause or e)
                return error_result("INTERNAL_ERROR", "Internal error", {})
            raise
```

Result [V]: `{"start": -1, "model": "huge"}` -> `INVALID_INPUT` with `details.fields = [{field:"start", reason:"Input should be greater than or equal to 0"}, {field:"model", reason:"Input should be 'tiny' or 'base'"}]`; `MediaError("INVALID_RANGE")` -> that code; `RuntimeError` -> `INTERNAL_ERROR` with no leaked text; process kept running. `include_input=False` keeps user values out of the error (privacy, Req 16.10). Redact home paths before putting any ffmpeg stderr into `details` (Req 7.10).
Caveat: overriding `call_tool` depends on an SDK method documented in its docstring but outside the "decorator API". Pin `mcp<3` and keep the stdio integration test (6.3) as the guard. Alternative that avoids subclassing: middleware (`MCPServer(middleware=[...])`) that post-processes `tools/call` results, but the docs mark the middleware API provisional and the error text would need string parsing. [D] https://py.sdk.modelcontextprotocol.io/advanced/middleware/

Output validation: the client validates `structured_content` of the result against `output_schema`? [?] My error results had `output_schema` on the tool and the Python `Client` did not complain [V], but Kiro's client behavior is unverified. If a client rejects error results that do not match the success schema, make the error shape a union in the output model. Test with Kiro.

Sources for 1.x: https://py.sdk.modelcontextprotocol.io/ , https://github.com/modelcontextprotocol/python-sdk

---

## 2. faster-whisper

### 2.1 Versions [D PyPI]
- `faster-whisper 1.2.1` (2025-10-31), `requires_python >=3.9`; deps `ctranslate2>=4.0,<5`, `huggingface-hub>=0.21`, `tokenizers>=0.13,<1`, `onnxruntime>=1.14,<2` (Silero VAD runs on ONNX, no torch), `av>=11`, `tqdm`. Installed here: ctranslate2 4.9.0, onnxruntime 1.32.0, huggingface-hub 2.4.0, tokenizers 0.23.3. [V]
- ctranslate2 4.9.0 has macOS arm64 wheels for cp39 through cp315. [D PyPI]
- **Pin `av>=16,<19`** (see section 0). [V]
- PyAV bundles its own FFmpeg libs; faster-whisper does not use the system ffmpeg. [D] https://github.com/SYSTRAN/faster-whisper#requirements
- Feeding it a 16 kHz mono wav that we extract with the system ffmpeg is optional but makes the decode path identical to our signal analysis; faster-whisper also accepts a numpy array.

### 2.2 API (executed [V] with `tiny`)
```python
from faster_whisper import WhisperModel
model = WhisperModel("base", device="cpu", compute_type="int8",
                     download_root=str(cache_dir / "whisper"))        # also local_files_only=True for offline
segments, info = model.transcribe(path, word_timestamps=True, vad_filter=True,
                                  language=None,            # None = auto-detect; info.language / language_probability
                                  beam_size=5)
for seg in segments:                                          # LAZY generator: decoding happens during iteration
    for w in seg.words:                                       # w.word (leading space), w.start, w.end (np.float64), w.probability
        ...
```
- `segments` is a generator, so progress = `seg.end / info.duration`, cancellation = stop iterating. Cast `np.float64` to `float` before JSON.
- `info.duration`, `info.duration_after_vad`, `info.language`, `info.language_probability`.
- VAD: `vad_filter=True` uses Silero; default removes only silences > 2 s; tune with `vad_parameters=dict(min_silence_duration_ms=500)`. Parameters (VadOptions): threshold, neg_threshold, min_speech_duration_ms, max_speech_duration_s, min_silence_duration_ms, speech_pad_ms. [V introspected] https://github.com/SYSTRAN/faster-whisper#vad-filter
- `NO_SPEECH_DETECTED` (Req 5.7): no segments, or `info.duration_after_vad` ~ 0, or zero words.
- `MODEL_LOAD_FAILED` (Req 5.8): wrap `WhisperModel(...)` in try/except Exception; keep `size` in details.

### 2.3 Model names [V introspected `faster_whisper.utils._MODELS`]
`tiny.en, tiny, base.en, base, small.en, small, medium.en, medium, large-v1, large-v2, large-v3, large, distil-large-v2, distil-medium.en, distil-small.en, distil-large-v3, distil-large-v3.5, large-v3-turbo, turbo`. Validate `model_size` with a `Literal[...]` (Pydantic) so a bad size becomes `INVALID_INPUT`, not a download attempt. Models are fetched from Hugging Face (`Systran/faster-whisper-*`) on first use into the HF cache (`~/.cache/huggingface/hub`, `tiny` = 2.6 MB metadata+weights listed under `models--Systran--faster-whisper-tiny`). [V] Use `download_root` to keep models under the Studio data dir, and `HF_HUB_OFFLINE=1` or `local_files_only=True` for offline runs. [D] https://github.com/SYSTRAN/faster-whisper#model-conversion

### 2.4 Defaults and devices
- CPU: `device="cpu", compute_type="int8"` is the README's CPU example. `get_supported_compute_types("cpu")` on this Mac = `{int8, int8_float32, float32}` [V]. `float16` is NOT available on CPU.
- `device="auto"` selects CPU on Apple Silicon (CT2 4.9.0 changelog). [D]
- No CUDA on macOS. `device="cuda"` should return an error for Mac (`DEPENDENCY_MISSING`/`INVALID_INPUT`).
- Metal: `device="mps"` is accepted by CT2 4.9.0; supported types `float16, bfloat16, float32, int8, int8_float16, int8_bfloat16, int8_float32`. Logs "The Apple Metal (MPS) backend is experimental" on stderr. [V]
- Req 5.9 mapping: tool param `device: Literal["cpu","mps","cuda","auto"] = "cpu"` plus env `MEDIA_WHISPER_DEVICE`. Default stays `cpu` (also avoids the "auto" surprise).

### 2.5 Memory and speed, measured on this machine [V]
Audio: 64 s of macOS `say` speech (looped), `word_timestamps=True`, `vad_filter=True`, beam 5, M5 Pro (18 cores). Timings are noisy (single runs, model downloads in some runs, parallel load); treat as order of magnitude.

| model | device/compute | transcribe | RTF (time/audio) | peak RSS |
|---|---|---|---|---|
| tiny | cpu/int8 (9 s clip) | 1.7 s | ~0.19 | 413 MB |
| base | cpu/int8 | 15.2 s | 0.24 | 762 MB |
| small | cpu/int8 | 43.9 s | 0.69 | 2.1 GB |
| base | mps/float16 | 23.8 s | 0.37 | 410 MB |
| small | mps/float16 | 34.3 s | 0.54 | 672 MB |

Conclusion: for a 10 min video, expect roughly 2.5 min (base) to 7 min (small) on CPU. MPS gave lower memory but no consistent speedup. Looped audio makes word counts meaningless (Whisper deduplicates repeats). First model load after download took 15 to 30 s. [?] `medium`, `large-v3`, `turbo` not measured.
Upstream's benchmark table is GPU and 13-minute audio, not applicable to Apple Silicon. [D] https://github.com/SYSTRAN/faster-whisper#benchmark

### 2.6 Known issues / gotchas
- av 19 incompatibility (section 0).
- `faster_whisper` emits `np.float64`; convert before `json.dumps`.
- Word text includes a leading space; strip for display but keep for joining.
- `condition_on_previous_text=True` (default) can loop on long audio; consider `False` plus `hallucination_silence_threshold` for long videos. [D] transcribe signature; behavior [?] untested.
- Alternative awareness only (not to be used): `mlx-whisper 0.4.3` (PyPI, python >=3.8), MLX-based Apple-GPU path. [D] https://pypi.org/project/mlx-whisper/ . Not executed.

---

## 3. ffmpeg recipes

Environment [V]: ffmpeg 9.0.1 (Homebrew) with libx264, videotoolbox; filters present: `crop, scale, overlay, split, boxblur, gblur, select, showinfo, scdet, sendcmd, zoompan, ebur128, astats, ametadata, asetnsamples`. Missing: `subtitles, ass, drawtext`. Always invoke as an argument list, never via shell (Req 16.6). In zsh/sh an unquoted `0:a?` globs; in `subprocess` arrays it is fine.
Docs: https://ffmpeg.org/ffmpeg-filters.html , https://ffmpeg.org/ffmpeg.html (`-progress`), https://ffmpeg.org/ffmpeg-utils.html (quoting/escaping).
Removed in ffmpeg 9: `-vsync` (use `-fps_mode`). [V]

### 3.1 Clip range + encode (common tail)
```
ffmpeg -nostdin -v error -y -ss {start} -t {dur} -i {src} <filters> \
  -c:v libx264 -crf 20 -preset veryfast -pix_fmt yuv420p \
  -c:a aac -b:a 160k -movflags +faststart {out.tmp.mp4}
```
`-ss` before `-i` with re-encode is frame-accurate in modern ffmpeg. [D] https://trac.ffmpeg.org/wiki/Seeking . [V] `moov` precedes `mdat` in the output (faststart works): `ffprobe -v trace` showed `moov` at offset 40 and `mdat` after it.
Write to `*.tmp.mp4` then `os.replace` to the final name only on exit code 0 (Req 7.11, 7.13). Use `-map 0:a?` if the source might lack audio (Req 4.4 requires audio, so `-map 0:a:0` is fine).

### 3.2 9:16 center crop [V, output 1080x1920]
```
-vf "crop='min(iw,ih*9/16)':'min(ih,iw*16/9)',scale=1080:1920:flags=lanczos,setsar=1"
```
Works for landscape (crops width) and portrait (crops height) sources.

### 3.3 Blurred-background fit [V, output 1080x1920]
```
-filter_complex "[0:v]split=2[bg][fg];
 [bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=luma_radius=40:luma_power=2:chroma_radius=20:chroma_power=2[bgb];
 [fg]scale=1080:1920:force_original_aspect_ratio=decrease[fgs];
 [bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1[v]" -map "[v]" -map 0:a:0
```
Faster variant [V] (0.58 s vs 0.87 s wall for 3 s of 1080p; blur a 270x480 copy and scale up): `[bg]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,gblur=sigma=8,scale=1080:1920,setsar=1[bgb]`. Prefer this one.
Pass the graph as one string element in the argv (no shell), or via `-/filter_complex file` [V works in 9.0.1] when long.

### 3.4 Face-tracking crop: recommended = `sendcmd` driving `crop@x`
Options considered:
1. **`sendcmd` + `crop` `x` command (recommended).** `crop` flags `w,h,x,y` as runtime-changeable (`T` flag in `ffmpeg -h filter=crop`). [V] Generate one command line per output frame from the smoothed track (30 fps x 60 s = 1800 lines, trivial). Executed: 3 s clip, crop moved from x=0 to x~1300, frames at n=0 and n=86 differ, output 1080x1920, 90 frames.
   ```
   # cmds.txt (one line per frame; times relative to the filter's input pts, i.e. after -ss)
   0.0000 crop x 97;
   0.0333 crop x 134;
   ...
   -vf "sendcmd=f=cmds.txt,crop=w=606:h=1080:x=0:y=0,scale=1080:1920:flags=lanczos,setsar=1"
   ```
   `crop` w/h must be fixed; x is clamped by us to `[0, iw-cw]` and rounded to even ints. Crop width `cw = int(ih*9/16)//2*2`.
2. `crop x='clip(...,0,iw-cw)'` with an expression in `t`. [V] a one-segment linear expression works, but a 60 s track as nested `if(lt(t,..),lerp..)` strings gets huge and hard to escape. Only OK for a few keyframes.
3. `zoompan`: built for still images, resets per input frame; not appropriate. [D] https://ffmpeg.org/ffmpeg-filters.html#zoompan
4. Python decode/crop/pipe (OpenCV -> ffmpeg rawvideo stdin): most flexible, but slow and loses ffmpeg's A/V sync handling.

Gotcha [?]: `sendcmd` timestamps are in the filter's timeline, which follows input pts after `-ss`. I used `-ss 0` in the test. With `-ss N` before `-i`, timestamps restart at 0 for the cut input, which is what we want, but verify with a nonzero `-ss` in the implementation test.
File paths: use a private temp dir as cwd and relative file names (see 3.6).

### 3.5 Scene-change detection [V]
```
ffmpeg -hide_banner -nostdin -i src.mp4 -an -vf "select='gt(scene,0.4)',showinfo" -f null -
```
Parse stderr lines containing `pts_time:` with a regex (`pts_time:([0-9.]+)`). Test video with two hard cuts at 2 s and 4 s returned `t=2`, `t=4`. Alternative [V]: `-vf "scdet=threshold=10:sc_pass=1,metadata=print:file=-"` prints `lavfi.scd.time=2`, `score=15.6`. For long videos add `fps=5,scale=320:-2,` before `select` to speed up; [?] threshold needs retuning because scores change with sampling. Default scene threshold 0.3 to 0.4 is common practice [?]. Bucket cut times into 1 s bins for the scene-change density track (Req 5.2).

### 3.6 Loudness [V]
- 1 s RMS track (Req 5.2): `ffmpeg -nostdin -i src -vn -af "aresample=16000,asetnsamples=n=16000:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-" -f null -`. Output `frame:N pts:... pts_time:T` then `lavfi.astats.Overall.RMS_level=-18.83` (dB). Executed on 9 s audio: one value per second. `-inf` appears for digital silence; map to a floor (e.g. -90 dB).
- Whole-file loudness: `-af ebur128=peak=true` prints `I: -19.2 LUFS, LRA, True peak` in the stderr summary. [V]
- Alternative without ffmpeg parsing: pipe 16 kHz mono s16le PCM (`-f s16le -ac 1 -ar 16000 -`) to numpy and compute RMS per second. Simpler to unit-test, no text parsing, and the same PCM feeds faster-whisper/VAD. **Recommended** (section 5).

### 3.7 Burning captions: `subtitles` / `ass` need libass

Filter docs: `subtitles=filename=...:force_style='K=V,K=V'`; requires `--enable-libass`; `ass` filter takes an ASS file directly. [D] https://ffmpeg.org/ffmpeg-filters.html#subtitles-1 , https://ffmpeg.org/ffmpeg-filters.html#ass
`force_style` keys are ASS style fields: `FontName, FontSize, PrimaryColour (&HAABBGGRR), OutlineColour, BackColour, BorderStyle (1 = outline+shadow, 3 = opaque box), Outline, Shadow, Alignment (2 = bottom center, numpad layout), MarginV, MarginL, MarginR, Bold`. [V] this exact string rendered without error on a libass build:
```
subtitles=filename=subs.srt:force_style='FontName=Arial,FontSize=14,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=3,Shadow=0,Alignment=2,MarginV=120'
```
Note: for SRT input libass uses a default 384x288 `PlayRes`, so `FontSize=14` on a 1080x1920 frame renders large-ish; scale sizes accordingly or convert the SRT to our own ASS with `PlayResX: 1080 / PlayResY: 1920` (recommended, section 3.8) and then font sizes are real pixels.

**Escaping / safe paths (Req 16.7)**: a path with `:`, `'`, `,`, `[`, space inside a filtergraph needs two escaping layers. My attempt with the documented backslash scheme still failed (`Error parsing filterchain`). [V] Do not escape. Instead:
- Create a private temp dir (`tempfile.mkdtemp`), write `subs.ass` there, and run ffmpeg with `cwd=tempdir`, referencing only the fixed basename: `subtitles=filename=subs.ass`. [V] Worked with the temp dir named `we ird:dir's [x]`.
- Input and output video paths are separate argv elements (not in the filtergraph), so they need no escaping. Reject paths starting with `-` or pass `-i` always with an absolute path.
- No user text ever enters the filtergraph: caption text lives in the ASS file and style values are validated (`FontSize` int range, color regex `^#[0-9a-fA-F]{6}$` converted by us).
- Use `fontsdir=` only with a fixed bundled directory.

**Availability**: [V] Homebrew `ffmpeg` here lacks libass. Options, in order of preference:
1. `brew install ffmpeg-full` (formula lists `--enable-libass`, `--enable-libfreetype`, `--enable-libfontconfig`). It is **keg-only** [V via https://formulae.brew.sh/api/formula/ffmpeg-full.json], so it does not replace `/opt/homebrew/bin/ffmpeg`; the binary is at `/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg` [?] (path not verified since not installed). Server reads `FFMPEG_BIN` / `FFPROBE_BIN` env vars (and Req 4.5 stays unchanged). Formula: https://raw.githubusercontent.com/Homebrew/homebrew-core/master/Formula/f/ffmpeg-full.rb
2. `imageio-ffmpeg 0.8.1` (PyPI) bundles ffmpeg 9.0 for macOS arm64 with `--enable-libass --enable-libfreetype --enable-libx264`, and has `subtitles`, `ass`, `drawtext`. [V] `imageio_ffmpeg.get_ffmpeg_exe()` ran every caption test below. It is a static binary built with x264 (GPL) [?], ships no `ffprobe` [?, not checked], and adds a 30 MB-class wheel. Good zero-setup fallback; check licensing before redistribution.
3. Pillow-rendered PNG overlay per cue: avoids libass but is a lot more code; not recommended.
At startup (and in `inspect`/`render`), run `ffmpeg -hide_banner -filters` once, cache whether `subtitles`/`ass` exist, and fail `render_clip` with `DEPENDENCY_MISSING` `{executable:"ffmpeg", missing:"libass (subtitles filter)", hint:"brew install ffmpeg-full and set FFMPEG_BIN"}` rather than `RENDER_FAILED`. This is a spec gap: Req 4.5 only names missing executables.

### 3.8 Word-highlight ("karaoke") captions via ASS [V renders without error; visual output not inspected]
Generate ASS from word timestamps, not SRT. `\k`/`\kf` are libass karaoke tags (`\kf` = smooth sweep; duration in centiseconds). `SecondaryColour` is the "not yet spoken" colour and `PrimaryColour` the highlighted one, so for white text with a yellow highlight set `PrimaryColour=&H0000FFFF` (yellow, AABBGGRR) and `SecondaryColour=&H00FFFFFF`. libass docs: https://github.com/libass/libass , ASS tag reference: https://aegisub.org/docs/latest/ass_tags/ (not fetched; [?]).
```python
def ts(t):                       # ASS time h:mm:ss.cc
    cs = round(t*100); h, cs = divmod(cs, 360000); m, cs = divmod(cs, 6000); s, cs = divmod(cs, 100)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"

HEADER = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,72,&H0000FFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,5,0,2,60,60,420,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""

def cue_line(words):             # words: [(text, start, end)], already grouped to <= 2 lines x 42 chars
    parts = []
    for i, (w, s, e) in enumerate(words):
        nxt = words[i+1][1] if i+1 < len(words) else e
        parts.append("{\\kf%d}%s" % (round((nxt - s)*100), escape_ass(w)))   # include the gap to the next word
    return f"Dialogue: 0,{ts(words[0][1])},{ts(words[-1][2])},Default,,0,0,0,,{' '.join(parts)}"

def escape_ass(t):  # braces start override blocks; backslash-N is a line break
    return t.replace("\\", "").replace("{", "(").replace("}", ")").replace("\n", " ")
```
Line breaking for Req 7.5 (max 2 lines x 42 chars): group words greedily into lines <= 42 characters, join two lines with `\N` in the Dialogue text, one cue per two lines; keep cue duration within word boundaries (about 1 to 3 s). Run on the clip timeline: subtract the clip start from every word time. Filter: `-vf "...,ass=filename=subs.ass"` or `subtitles=filename=subs.ass` (both worked [V]).
Also emit the `.srt` (Req 7.3) from the same cue list (SRT time `HH:MM:SS,mmm`); that file is a deliverable, the ASS is the burn-in source. This keeps a single caption layout algorithm. Needs a spec note: Req 7.4 says burn the "captions" and 7.3 says `.srt`; burning from ASS is compatible but the Studio should know the burned style differs from the `.srt`.

### 3.9 Subprocess and progress parsing [V]
```python
cmd = [FFMPEG, "-nostdin", "-hide_banner", "-v", "error", "-y",
       "-progress", "pipe:1", "-nostats", ...]
proc = await anyio.open_process(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=<file or pipe drained concurrently>, cwd=tmpdir)
```
`-progress pipe:1` prints blocks of `key=value` lines ending in `progress=continue|end`; useful keys: `out_time_us`, `speed`, `frame`. Percent = `out_time_us/1e6 / clip_duration`. Also keep the last 20 stderr lines (ring buffer, `collections.deque(maxlen=20)`) for `RENDER_FAILED` details, with `str(Path.home())` replaced by `~`. Drain stderr concurrently (task) or redirect to a temp file to avoid pipe deadlock. [D] https://ffmpeg.org/ffmpeg.html#Advanced-options (`-progress`).
Executed [V]: 10 s of 1080p ffmpeg killed on cancel; `proc.returncode is None` -> `kill()`; process confirmed dead.

### 3.10 Probing (Req 4.2/4.4)
`ffprobe -v error -show_entries format=duration:stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,duration -of json file` [V output shape]. `r_frame_rate` is a fraction string. Locate with `shutil.which(os.environ.get("FFPROBE_BIN","ffprobe"))`; absent -> `DEPENDENCY_MISSING` with the name. No audio stream -> `UNSUPPORTED_MEDIA`.

---

## 4. Face detection for reframing

| | MediaPipe | OpenCV YuNet (`cv2.FaceDetectorYN`) | OpenCV Haar |
|---|---|---|---|
| Version | `mediapipe 1.2.3` (2026-11-11) [D] | `opencv-python-headless 4.14.0.94` / `5.1.0.95` [D] | same package |
| API status | **`mp.solutions` removed** [V]; Tasks API only (`mp.tasks.vision.FaceDetector`) | stable | stable, legacy accuracy |
| Python | wheel is `py3-none-macosx_11_0_arm64` (38.7 MB) [D] | `cp37-abi3` macOS arm64: 4.14 needs macOS 13+ (46.5 MB), 5.1 needs macOS 15+ (25.8 MB) [D] | same |
| Install size [V] | venv 294 MB (pulls `opencv-contrib-python`, matplotlib, sounddevice, absl, flatbuffers) | `cv2` dir 68 MB | included |
| Model file | `.tflite` download needed [D] | `face_detection_yunet_2023mar.onnx`, 232,589 bytes, MIT, from opencv_zoo [V downloaded] | `cv2.data.haarcascades` bundled |
| Speed [V] | not measured | 12.9 ms (4.14) / 7.8 ms (5.1) for a 512x512 frame, first call | fast but misses non-frontal faces [?] |
| Accuracy [D] | n/a | WIDER Face AP easy 0.884, medium 0.866, hard 0.750; detects faces ~10 to 300 px | lower [?] |

**Recommendation: OpenCV YuNet.** `opencv-python-headless>=4.13,<5` (4.x works on macOS 13+, avoids 5.x's new DNN engine warnings: with 5.1 the log said "Targets are not supported by the new graph engine" [V]; both gave identical boxes [V]) plus the 232 KB model downloaded once to the cache dir with a SHA-256 pin (store hash after first verified download [?]). Do not add PySceneDetect (it requires `opencv-python`, not headless [D PyPI]).
Sources: https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet , https://pypi.org/project/opencv-python-headless/ , https://pypi.org/project/mediapipe/ , https://github.com/google-ai-edge/mediapipe/releases/tag/v1.2.3
Note from opencv_zoo README: the 2023mar model has fixed input size; OpenCV 4.x handles it via `setInputSize((w,h))` per frame size, OpenCV 5.x's ONNX engine wants the `2026may` dynamic-shape model. [D] Both ran the `2023mar` file here on a same-size image [V]; resizing behavior on 5.x not tested [?]. Pinning 4.x avoids the question.

Usage:
```python
det = cv2.FaceDetectorYN.create(str(model), "", (w, h), score_threshold=0.6, nms_threshold=0.3, top_k=5)
det.setInputSize((w, h))                  # if frame size differs
_, faces = det.detect(frame_bgr)          # None or Nx15 array: x,y,w,h, 10 landmark coords, score
```
Sampling: decode at 5 fps with ffmpeg piping downscaled frames (`-vf fps=5,scale=640:-2 -f rawvideo -pix_fmt bgr24 -`) so we never keep a video capture open and the frame size is known. Faces are detected on the small frame; convert center x back to source pixels.

Face-center track and smoothing (design, [?] parameters need tuning on real footage):
1. Per sample (every 0.2 s): choose the largest-area face with score >= 0.6 (or the one closest to the previous center, to avoid jumping between people); `cx = (x + w/2) / frame_w` (0 to 1), `present = 1 if found`.
2. 1 Hz `face_presence` and `face_center_x` tracks for Req 5A.3/5A.4 are the mean over each 1 s bin (center only over frames where a face was found).
3. Fill short gaps (<= 1 s) by linear interpolation; hold the last value for longer gaps and fade to center (0.5) after ~2 s with no face.
4. Reject outliers: median filter, window 5 samples.
5. Smooth: exponential moving average (alpha ~0.15 to 0.25 at 5 Hz) or a One Euro filter (min_cutoff ~1 Hz, beta ~0.01) for steady tracking with quick re-aim.
6. Camera-operator behavior: dead zone (do not move the crop while `|target - current| < 4% of frame width`), max pan speed (e.g. 25% of frame width per second) and clamp the crop window inside the frame.
7. Resample to the output fps by linear interpolation and write the `sendcmd` file (3.4). Compute at render time from the cached 5 Hz raw track so crop options can change without redetecting.

---

## 5. Signal libraries, minimal dependency set

| Need | Option | Verdict |
|---|---|---|
| RMS energy per second | `librosa 1.0.1` (requires Python >=3.12; deps numba, scipy, scikit-learn, soundfile, soxr, pooch, joblib, msgpack... [D PyPI]) | Too heavy for one RMS array. |
| | ffmpeg PCM -> numpy: `np.sqrt(np.mean(x.reshape(-1, 16000)**2, axis=1))` | **Use this.** Same 16 kHz mono PCM stream for RMS and (optionally) Whisper. `numpy` is already pulled in by opencv. Or `astats` (3.6) if we want zero numpy. |
| Scene cuts | `PySceneDetect 0.7.3` (deps click, numpy, **opencv-python** (conflicts with `-headless`), platformdirs, tqdm [D]) | Not needed. |
| | ffmpeg `select='gt(scene,X)',showinfo` or `scdet` | **Use this.** [V] works, no extra dependency. |
| Speech rate / pause density | from transcript word timestamps | No library. Words per second per 1 s bin; pause density = fraction of the bin not covered by words, or count of gaps > 0.3 s. |
| Face | OpenCV YuNet | section 4 |

**Minimal runtime dependency set**: `mcp>=2.3,<3`, `pydantic>=2.12` (already a dependency of mcp), `faster-whisper==1.2.1`, `av>=16,<19`, `numpy`, `opencv-python-headless>=4.13,<5`. Optional extra `neural` for TRIBE_v2 (not researched here). System: `ffmpeg`, `ffprobe` (with libass for captions).
Dev: `pytest>=9`, `anyio` (already a dependency; its pytest plugin gives `@pytest.mark.anyio`, so `pytest-asyncio` is not needed; the official testing guide uses anyio), `ruff`, `mypy` optional.

---

## 6. Project tooling and tests

### 6.1 uv + pyproject [V uv 0.12.13 used for all experiments]
```toml
[project]
name = "mcp-media"
version = "0.1.0"
requires-python = ">=3.12"
dependencies = [
  "mcp>=2.3,<3",
  "faster-whisper==1.2.1",
  "av>=16,<19",                  # faster-whisper 1.2.1 breaks on av 19.0.2
  "numpy>=2",
  "opencv-python-headless>=4.13,<5",
]
[project.scripts]
mcp-media = "mcp_media.server:main"
[dependency-groups]
dev = ["pytest>=9", "ruff"]
[tool.pytest.ini_options]
anyio_mode = "auto"   # [?] verify option name; alternatively use @pytest.mark.anyio per test
```
`.kiro/settings/mcp.json` entry shape: `{"command":"uv","args":["run","--directory","<abs path>/mcp-media","mcp-media"],"env":{"MEDIA_ALLOWED_ROOTS":"...","MEDIA_OUTPUT_DIR":"...","FFMPEG_BIN":"..."}}` [?] Kiro's exact `mcp.json` env interpolation syntax is not verified; check Kiro docs. Commit `uv.lock`. Commands in section 6: `uv sync`, `uv run pytest`.

### 6.2 In-process test (fast) [D official, V pattern]
```python
@pytest.fixture
async def client():
    async with Client(mcp, raise_exceptions=True) as c:   # in-memory, era-neutral
        yield c
result = await client.call_tool("inspect_video", {"path": str(sample)})
assert result.is_error and result.structured_content["code"] == "FILE_NOT_FOUND"
```
https://py.sdk.modelcontextprotocol.io/get-started/testing/ . Note: our `call_tool` override is exercised by this path [V analogous]. Progress: `call_tool(..., progress_callback=cb)`; in-memory runs the callback inline. [D]

### 6.3 Real stdio test with the official client [V]
```python
from mcp import Client
from mcp.client.stdio import StdioServerParameters
async with Client(StdioServerParameters(command=sys.executable, args=["-m", "mcp_media"])) as c:
    await c.call_tool("noisy", {}, progress_callback=cb)
```
[V] `Client(StdioServerParameters(...))` spawns the server, negotiates 2026-07-28, lists tools, delivers progress, and survives cancellation.

**Asserting stdout is only JSON-RPC** [V, test executed]: drive the server with a raw subprocess, no SDK client, so a stray byte cannot be hidden:
```python
def test_stdout_is_only_jsonrpc(tmp_path):
    p = subprocess.Popen([sys.executable, "-m", "mcp_media"], stdin=PIPE, stdout=PIPE, stderr=PIPE, text=True)
    msgs = [init_request, initialized_notification, tools_call_that_runs_whisper_and_ffmpeg]
    out, err = p.communicate("".join(json.dumps(m) + "\n" for m in msgs), timeout=120)
    for line in filter(str.strip, out.splitlines()):
        assert json.loads(line)["jsonrpc"] == "2.0", line
```
This correctly failed on an import-time `print()` in my fixture (the documented hole) and passed for runtime `print`, raw fd writes and child processes. Run it against every tool path that touches whisper, ffmpeg, and OpenCV. Messages are newline-delimited JSON on stdio. Keep the test with the real `tiny` model behind a marker (`@pytest.mark.slow`).
`initialize` request shape used: `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}`; progress token via `params._meta.progressToken`. [V]

Test media: generate with `ffmpeg -f lavfi -i testsrc2=...` plus `say`/espeak? On macOS `say -o x.aiff "text"` gave a decodable speech sample that tiny transcribed correctly with word timestamps [V]; for CI on Linux commit a short CC0 wav [?].

---

## 7. Content-hash caching and path safety

### 7.1 Path safety (Req 4.6, 16) [V executed sketch]
```python
def allowed_roots() -> list[Path]:
    return [Path(p).expanduser().resolve(strict=True) for p in os.environ["MEDIA_ALLOWED_ROOTS"].split(os.pathsep) if p]

def safe_input_path(raw: str, roots: list[Path]) -> Path:
    p = Path(raw).expanduser()
    if not p.is_absolute():
        raise MediaError("INVALID_INPUT", "absolute path required")
    r = p.resolve(strict=False)                        # follows symlinks, collapses ".."
    if not any(r.is_relative_to(root) for root in roots):
        raise MediaError("PATH_NOT_ALLOWED", "path outside allowed roots")   # code name is our choice; spec only says "reject"
    if not r.is_file() or not os.access(r, os.R_OK):
        raise MediaError("FILE_NOT_FOUND", "file not found or unreadable")
    return r
```
Results [V]: a symlink inside the root pointing outside -> rejected; `root/../../outside/x` -> rejected; sibling `ok-evil` next to root `ok` -> rejected (use `is_relative_to`, not `str.startswith`); `/tmp/...` resolved to `/private/tmp/...` on macOS, so **resolve the roots too** (done above). Check containment *before* existence so the error does not reveal whether files outside the roots exist (the sketch order matters: `strict=False` then containment, then existence).
Residual risk: TOCTOU (a symlink swapped between check and use). Mitigation: after the check, hand ffmpeg/PyAV the *resolved* path; for stronger guarantees open the file once with `os.open(..., O_RDONLY | O_NOFOLLOW)` [?] and pass `/dev/fd/N`, probably not worth it for a local single-user tool.
Output: only write under `MEDIA_OUTPUT_DIR` (resolved); derive file names from `sha256[:16]` + range + options hash, never from user text. Never modify the source (Req 4.7): open read-only, and keep outputs outside the source's directory unless it is the output root.
Expose `MEDIA_ALLOWED_ROOTS` and `MEDIA_OUTPUT_DIR` through env names only in `mcp.json` (Req 3.2). Python docs: https://docs.python.org/3/library/pathlib.html#pathlib.Path.resolve , `PurePath.is_relative_to`.

### 7.2 Hashing and cache layout [V timing]
- `hashlib.file_digest(f, "sha256")` (Python 3.11+): 1 GiB in 0.56 s on this machine (blake2b 1.07 s). Full-file SHA-256 is cheap enough; do not use size+mtime as the key. Memoize `(resolved path, size, mtime_ns) -> sha256` in memory (or a small sqlite/json index) to skip re-hashing within a session; still re-hash if size or mtime changed.
- Key shapes: transcript `{sha256}/{model}/{language or "auto"}/{device-independent}` (Req 5.4: file hash + model size; add language and VAD flag, because they change the result), signals `{sha256}/{signal_version}/{interval}`, render `{sha256}/{start}-{end}/{options_hash}` where `options_hash = sha256(canonical JSON of mode, caption style, face-track id, tool version)`. Include a `schema_version` in every key so a code change invalidates safely.
- Layout: `cache/{sha256[:2]}/{sha256}/...`; transcript id = `tr_` + 16 hex chars of the key (opaque to the client; the server maps the id back to a file under the cache root only; validate with regex `^[a-z]{2}_[0-9a-f]{16}$` to prevent traversal).
- Atomic writes: write to `name.tmp-{pid}` in the same directory, `os.replace(tmp, final)`; cleanup of `*.tmp-*` on cancel/failure in `finally` (Req 5A.13, 7.11). `os.replace` is atomic on POSIX within one filesystem. [D] https://docs.python.org/3/library/os.html#os.replace
- Concurrency: per-key `anyio.Lock` (or lock file) so two identical requests share one run.
- Bounded previews (Req 5.5): return `transcript_id`, `duration`, `language`, `word_count`, first ~600 characters, plus `segment` tool taking `(transcript_id, start, end)`.
- Privacy: cache holds transcripts of user videos; document location and provide a purge tool [?, spec has none].

---

## 8. Decisions to carry into design.md

1. Use official `mcp>=2.3,<3` and `from mcp.server import MCPServer` (not `FastMCP`, not standalone `fastmcp`). Pin `<3`. Python `>=3.12`. Manage with `uv`, commit `uv.lock`.
2. Subclass `MCPServer` as `MediaServer` and override `call_tool` to convert `ValidationError` -> `INVALID_INPUT {details.fields[{field,reason,type}]}`, `MediaError` -> its code, unexpected -> `INTERNAL_ERROR` (log traceback to stderr ourselves). Errors are `CallToolResult(is_error=True, structured_content=Structured_Error)`. Keep a stdio integration test as the guard.
3. All success results are Pydantic models with `type: Literal[...]`, so tools publish an output schema. Never return bare `dict`. Input models use `extra="forbid"` [?] and `Literal` for model size, device, crop mode.
4. stdout: never `print`; logging to stderr only; lazy-import heavy libs; raw-pipe pytest asserts every stdout line is JSON-RPC. The SDK diverts flushed stdout writes to stderr during serving, but import-time output still reaches the wire.
5. CPU-bound work in `def` tools (worker thread) using `anyio.from_thread.run(ctx.report_progress, ...)` and `anyio.from_thread.check_cancelled()`; ffmpeg in `async def` tools using `anyio.open_process`, kill + cleanup in `finally`. Progress `progress` values strictly increasing; add a 5 s heartbeat to satisfy the 10 s rule for Whisper.
6. faster-whisper 1.2.1, `av>=16,<19`, defaults `device="cpu", compute_type="int8", vad_filter=True, word_timestamps=True, language=None`; model sizes from the validated `Literal` list; `device="mps"` allowed as experimental opt-in; `cuda` returns an error on macOS. Convert timestamps to Python floats. Store models under a configured `download_root`.
7. ffmpeg invocation: argv list, `-nostdin`, `-progress pipe:1`, private temp cwd, fixed basenames inside filtergraphs (`subs.ass`, `cmds.txt`), outputs written to `*.tmp.mp4` then `os.replace`. Encode `libx264 -crf 20 -preset veryfast -pix_fmt yuv420p`, `aac -b:a 160k`, `-movflags +faststart`.
8. Reframe modes as in 3.2 (center), 3.3 fast blur variant, 3.4 (face track via `sendcmd`+`crop x`, per-frame commands from a smoothed track).
9. Captions: generate one cue list (<= 2 lines x 42 chars) -> emit `.srt` AND an ASS file with `\kf` word highlight at PlayRes 1080x1920; burn the ASS. **Add a requirement/design item:** detect libass at startup; missing -> `DEPENDENCY_MISSING` naming `libass`; document `brew install ffmpeg-full` + `FFMPEG_BIN`, or `imageio-ffmpeg` fallback (check licensing). This is a spec gap versus Req 4.5 and 7.4.
10. Face detection: OpenCV YuNet via `opencv-python-headless>=4.13,<5`, 5 fps sampling on downscaled frames, 1 Hz tracks for 5A, raw 5 Hz track cached; smoothing = gap fill, median(5), EMA/One Euro, dead zone, max pan speed, clamp.
11. Signals: PCM-over-ffmpeg + numpy for RMS; ffmpeg `select`/`scdet` for scenes; no librosa, no PySceneDetect. Speech rate and pause density from transcript words. All tracks on a shared 1 s grid.
12. Paths: roots from env, resolved with `Path.resolve()`, containment by `is_relative_to`, symlink escape tested; outputs only under the resolved output dir; names derived from hashes; transcript ids validated by regex.
13. Cache: SHA-256 via `hashlib.file_digest`; keys include schema version, model, language, VAD, options hash; atomic writes with temp + `os.replace`; per-key lock; delete partial files on cancel/failure.
14. Open items to verify before coding: (a) which MCP protocol revision Kiro negotiates and whether Kiro rejects error results whose `structured_content` differs from the success `output_schema`; (b) Kiro `mcp.json` env syntax and tool-call timeout (long Whisper/render calls; Tasks API was removed from the SDK in v2, so rely on progress + idempotent cached retries); (c) `sendcmd` timing with nonzero `-ss`; (d) visual check of karaoke ASS; (e) `ffmpeg-full` binary path and libass presence after install; (f) `extra="forbid"` behavior on tool argument models.

---

## 9. Unverified / caveats summary
- Standalone `fastmcp` 4.x runtime behavior (only PyPI metadata and README read).
- Kiro-specific client behavior (protocol revision, error-result handling, timeouts, mcp.json env syntax).
- `ffmpeg-full` install result and binary path; `imageio-ffmpeg` license and lack of ffprobe.
- Whisper speed numbers: single noisy runs on looped synthetic speech; larger models not measured; MPS vs CPU inconclusive.
- Karaoke ASS: renders without error, appearance not inspected; ASS tag reference page not fetched.
- Face-tracking: YuNet verified on one still image (Lena 512x512) only; smoothing parameters are starting points.
- Scene threshold (0.3 to 0.4) and `fps=5` speed-up are conventions, not tuned.
- `anyio_mode = "auto"` pytest option name and `extra="forbid"` tool-arg behavior not run.
- mcp Python floor: PyPI says 3.10, README says 3.11, we pick 3.12 for other deps.

## 10. Source index
- MCP Python SDK v2 docs: https://py.sdk.modelcontextprotocol.io/ (whats-new, migration, servers/handling-errors, servers/structured-output, handlers/progress, handlers/cancellation, handlers/logging, run, get-started/testing, advanced/middleware); repo https://github.com/modelcontextprotocol/python-sdk
- PyPI JSON: https://pypi.org/pypi/{mcp,fastmcp,fastmcp-slim,faster-whisper,ctranslate2,mlx-whisper,mediapipe,opencv-python-headless,librosa,scenedetect,av,numpy,imageio-ffmpeg}/json
- faster-whisper: https://github.com/SYSTRAN/faster-whisper (README, `faster_whisper/transcribe.py`, `vad.py`)
- CTranslate2 changelog: https://github.com/OpenNMT/CTranslate2/blob/master/CHANGELOG.md
- FFmpeg: https://ffmpeg.org/ffmpeg-filters.html , https://ffmpeg.org/ffmpeg.html , `ffmpeg -h filter=crop|sendcmd` (local)
- Homebrew formulae: https://raw.githubusercontent.com/Homebrew/homebrew-core/master/Formula/f/ffmpeg.rb , .../ffmpeg-full.rb , https://formulae.brew.sh/api/formula/ffmpeg-full.json
- OpenCV YuNet: https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet
- MediaPipe: https://github.com/google-ai-edge/mediapipe/releases/tag/v1.2.3
- Python: https://docs.python.org/3/library/pathlib.html , https://docs.python.org/3/library/hashlib.html#hashlib.file_digest , https://docs.python.org/3/library/os.html#os.replace
