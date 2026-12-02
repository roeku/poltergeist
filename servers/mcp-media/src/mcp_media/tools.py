from __future__ import annotations

from dataclasses import dataclass
from importlib.util import find_spec
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Literal

import anyio
import anyio.from_thread
from mcp.server.mcpserver import Context
from pydantic import BaseModel, ConfigDict, Field

from mcp_media import extras, housekeeping, imports, ingest, jobs, library, transcribe
from mcp_media.cache import canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.models import (
    ClipResult,
    FfmpegHealth,
    Frame,
    Highlights,
    ImportList,
    Job,
    LibrarySnapshot,
    LofiResult,
    MediaHealth,
    PreparedAudio,
    ProxyResult,
    ReframeSuggestion,
    SignalAnalysis,
    SignalWindow,
    StorageStatus,
    StoryResult,
    TrackOverview,
    TranscriptInfo,
    TranscriptSegment,
    Unavailable,
    VideoInfo,
    WaveformPeaks,
    WindowTrack,
    Word,
)
from mcp_media.paths import valid_video_id
from mcp_media.progress import Progress, run_in_thread
from mcp_media.redact import display_path
from mcp_media.render import brand as brandmod
from mcp_media.render import captions as cap
from mcp_media.render import clip as clipmod
from mcp_media.render import lofi as lofimod
from mcp_media.render import proxy as proxymod
from mcp_media.render import reframe as reframemod
from mcp_media.render import story as storymod
from mcp_media.signals import analyze as sig
from mcp_media.signals import faces as facesmod
from mcp_media.signals import highlights as hl
from mcp_media.signals import tracking as trackingmod

if TYPE_CHECKING:
    from mcp_media.server import Deps, MediaServer


CallbackUrl = Annotated[str | None, Field(max_length=2048, description="Studio URL that receives signed job updates")]


class WordIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    w: str = Field(min_length=1, max_length=60)
    start: float = Field(ge=0)
    end: float = Field(ge=0)
class KeyframeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    t: float = Field(ge=0)
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)
@dataclass(frozen=True)
class SpecInputs:
    """What a Clip_Spec adds to a fast render: its own caption words and crop keyframes."""
    words: list[dict] | None
    keyframes: list[dict] | None
def register_tools(server: MediaServer, deps: Deps) -> None:
    s, tc = deps.settings, deps.toolchain

    @server.tool(description="Check that ffmpeg (with libass for captions), ffprobe, Whisper and the optional TRIBE worker are available. Run this when a media tool reports a missing dependency.")
    def media_health() -> MediaHealth:
        problems: list[str] = []
        if not tc.ffmpeg:
            problems.append("ffmpeg not found")
        elif not tc.has_libass:
            problems.append("ffmpeg has no libass: captions cannot be burned in. Install ffmpeg-full and set FFMPEG_BIN.")
        if not tc.ffprobe:
            problems.append("ffprobe not found")
        whisper = find_spec("faster_whisper") is not None
        if not whisper:
            problems.append("faster-whisper is not installed")
        return MediaHealth(
            ok=not problems,
            problems=problems,
            ffmpeg=FfmpegHealth(path=display_path(tc.ffmpeg) if tc.ffmpeg else None, version=tc.version, libass=tc.has_libass, ffprobe=display_path(tc.ffprobe) if tc.ffprobe else None),
            whisper_installed=whisper,
            face_model_present=(s.models_dir / "models" / "face_detection_yunet_2023mar.onnx").exists(),
            tribe_configured=bool(s.tribe_python),
            allowed_roots=[display_path(r) for r in s.allowed_roots],
            output_dir=display_path(s.output_dir),
            cache_dir=display_path(s.cache_dir),
        )

    @server.tool(description="Inspect a local video file: duration, resolution, codecs, audio presence. Returns a video_id that every other tool uses. Only files inside the allowed folders can be read.")
    def inspect_video(path: Annotated[str, Field(min_length=1, max_length=4096, description="Absolute path to the video file")]) -> VideoInfo:
        return ingest.inspect(s, tc, deps.registry, path)

    @server.tool(description="Ingest a video the user uploaded to the Studio. Takes the upload URL from the user's message, downloads it into the user's folder and inspects it like inspect_video. Only uploads of the signed-in user are accepted.")
    async def ingest_upload(blob_url: Annotated[str, Field(min_length=10, max_length=2048, description="The https upload URL")]) -> VideoInfo:
        return await extras.ingest_upload(s, tc, deps.registry, blob_url)

    @server.tool(description="Every video this workspace's server has looked at and every clip it rendered, with ids, names, sizes and whether the file is still there. For the Studio's library; read-only.")
    def list_library() -> LibrarySnapshot:
        return LibrarySnapshot(**library.snapshot(s))

    @server.tool(description="How much disk this workspace uses (uploads, clips, cache, imports) against its caps, and how much a cleanup would free. Read-only: cleanup runs by itself and never removes a clip a draft still needs.")
    def storage_status() -> StorageStatus:
        return StorageStatus(**housekeeping.status(s))

    @server.tool(description=(
        "List the video files in this workspace's imports folder on the server: files the owner put there themselves (Finder, scp, AirDrop, a downloader they run). "
        "Each has a status: ready, still_copying or too_large. Returns the folder path to tell the user where to drop files. Poltergeist never downloads anything into it."
    ))
    def list_imports() -> ImportList:
        return ImportList(**imports.list_imports(s))
    @server.tool(description="Bring a file from the imports folder in: inspects it like inspect_video and returns a video_id. Pass the name exactly as list_imports shows it.")
    def import_file(name: Annotated[str, Field(min_length=1, max_length=300, description="A file name from list_imports")]) -> VideoInfo:
        return imports.import_file(s, tc, deps.registry, name)
    @server.tool(description="Make an explainer video this workspace's renderer produced (explainer_<id>, from the render worker's start_explainer) a source: returns a video_id like an upload, so it can be transcribed and cut into clips. Safe to call again for the same file.")
    def adopt_render(
        explainer_id: Annotated[str, Field(pattern=r"^explainer_[0-9a-f]{16}$")],
        title: Annotated[str | None, Field(max_length=120, description="The name the library shows")] = None,
    ) -> VideoInfo:
        return imports.adopt_render(s, tc, deps.registry, explainer_id, title)
    @server.tool(description="Waveform peaks (0 to 1) for a whole video, for the range editor. Cached by file content and sample count.")
    async def get_waveform_peaks(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        samples: Annotated[int, Field(ge=100, le=20000)] = 2000,
    ) -> WaveformPeaks:
        video = deps.registry.get(valid_video_id(video_id))
        return WaveformPeaks(**await extras.waveform_peaks(s, tc, video, samples))

    @server.tool(description="Extract one still frame (JPEG) of a video at a time, for the reframe editor. Returns a path relative to the clip folder.")
    async def extract_frame(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        t_s: Annotated[float, Field(ge=0)],
        width: Annotated[int, Field(ge=160, le=1920)] = 960,
    ) -> Frame:
        video = deps.registry.get(valid_video_id(video_id))
        return Frame(**await extras.extract_frame(s, tc, video, t_s, width))

    def check_transcribe_input(video_id: str, device: str | None) -> tuple[dict, str]:
        video = deps.registry.get(valid_video_id(video_id))
        if not video["info"].get("has_audio", True):
            raise MediaError("NO_AUDIO", "This video has no audio track, so there is no speech to transcribe. It can still be cut into clips with render_clip, without captions.", {"video_id": video_id})
        dev = device or s.whisper_device
        if dev not in ("cpu", "mps", "cuda"):
            raise MediaError("INVALID_INPUT", "Invalid POLTERGEIST_WHISPER_DEVICE", {"fields": [{"field": "device", "reason": "must be cpu, mps or cuda"}]})
        return video, dev

    async def transcribe_core(progress: Progress, video_id: str, model_size: str, language: str | None, vad: bool, device: str | None) -> TranscriptInfo:
        video, dev = check_transcribe_input(video_id, device)

        def report(fraction: float, message: str | None) -> None:
            anyio.from_thread.run(progress.report, fraction, message)

        rec = await run_in_thread(progress, lambda: transcribe.run_transcription(s, video, model_size, language, vad, dev, report))
        text, truncated = transcribe.preview(rec["text"])
        return TranscriptInfo(
            transcript_id=rec["transcript_id"], video_id=rec["video_id"], language=rec["language"], duration_s=rec["duration_s"],
            word_count=len(rec["words"]), model_size=rec["model_size"], preview=text, preview_truncated=truncated, cached=rec["cached"],
        )

    @server.tool(description="Transcribe a video's speech with word-level timestamps (faster-whisper, runs locally). Results are cached by file content, model size, language and VAD, so repeat calls are instant. Returns an id and a short preview; use get_transcript_segment for the words in a time range.")
    async def transcribe_video(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        ctx: Context,
        model_size: Literal[transcribe.WHISPER_SIZES] = "base",  # type: ignore[valid-type]
        language: Annotated[str | None, Field(pattern=r"^[a-z]{2,3}$", description="ISO code such as 'en'. Omit to auto-detect.")] = None,
        vad: bool = True,
        device: Literal["cpu", "mps", "cuda"] | None = None,
    ) -> TranscriptInfo:
        return await transcribe_core(Progress(ctx, "transcribing"), video_id, model_size, language, vad, device)

    @server.tool(description="Return the transcript words that overlap a time range (seconds from the start of the source video). At most 2000 words per call.")
    def get_transcript_segment(
        transcript_id: Annotated[str, Field(pattern=r"^tr_[0-9a-f]{16}$")],
        start_s: Annotated[float, Field(ge=0)],
        end_s: Annotated[float, Field(gt=0)],
    ) -> TranscriptSegment:
        if end_s <= start_s:
            raise MediaError("INVALID_RANGE", "end_s must be greater than start_s", {"start_s": start_s, "end_s": end_s})
        rec = transcribe.load_transcript(s, transcript_id)
        inside = [w for w in rec["words"] if w["end"] > start_s and w["start"] < end_s]
        truncated = len(inside) > 2000
        inside = inside[:2000]
        return TranscriptSegment(
            transcript_id=transcript_id, video_id=rec["video_id"], duration_s=rec["duration_s"], start_s=start_s, end_s=end_s, text=" ".join(w["w"] for w in inside),
            words=[Word(**w) for w in inside], truncated=truncated,
        )

    def check_analysis_input(video_id: str, transcript_id: str | None) -> tuple[dict, dict | None]:
        video = deps.registry.get(valid_video_id(video_id))
        require_picture(video, "analyse signals")
        transcript = None
        if transcript_id:
            transcript = transcribe.load_transcript(s, transcript_id)
            if transcript["video_id"] != video["video_id"]:
                raise MediaError("INVALID_INPUT", "That transcript belongs to a different video", {"fields": [{"field": "transcript_id", "reason": "different video"}]})
        return video, transcript

    async def analyze_core(progress: Progress, video_id: str, transcript_id: str | None, interval_s: float, face: bool, tribe_enabled: bool, tribe_lag_seconds: float, tribe_tier: str, tribe_allow_cpu: bool) -> SignalAnalysis:
        video, transcript = check_analysis_input(video_id, transcript_id)
        tribe = {"enabled": True, "lag_seconds": tribe_lag_seconds, "tier": tribe_tier, "allow_cpu": tribe_allow_cpu} if tribe_enabled else None
        async with anyio.create_task_group() as tg:
            tg.start_soon(progress.heartbeat)
            outcome: dict = {}
            try:
                outcome["rec"] = await sig.analyze(s, tc, video, transcript, interval_s, face, tribe, progress.report, deps.tribe_runner)
            except Exception as e:  # noqa: BLE001 - re-raised after the group closes, so it is not wrapped in an ExceptionGroup
                outcome["err"] = e
            finally:
                tg.cancel_scope.cancel()
        if "err" in outcome:
            raise outcome["err"]
        rec = outcome["rec"]
        return SignalAnalysis(
            analysis_id=rec["analysis_id"], video_id=rec["video_id"], duration_s=rec["duration_s"], interval_s=rec["interval_s"], bins=rec["bins"],
            tracks=[TrackOverview(**t) for t in sig.overview(rec)], unavailable_signals=[Unavailable(**u) for u in rec["unavailable_signals"]],
            notes=rec["notes"], cached=rec["cached"],
        )

    @server.tool(description=(
        "Compute time-aligned signals for a video on a shared grid: loudness (dBFS), scene cuts, face presence and horizontal face position, "
        "and, when transcript_id is given, speech rate and pause density. Neural engagement (TRIBE v2) is opt-in and is a predicted brain-response proxy, not measured retention. "
        "Returns a bounded overview per track; use get_signal_window for a specific time range. Results are cached."
    ))
    async def analyze_signals(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        ctx: Context,
        transcript_id: Annotated[str | None, Field(pattern=r"^tr_[0-9a-f]{16}$")] = None,
        interval_s: Annotated[float, Field(ge=0.5, le=10)] = 1.0,
        face: bool = True,
        tribe_enabled: bool = False,
        tribe_lag_seconds: Annotated[float, Field(ge=0, le=15)] = 5.0,
        tribe_tier: Literal["full", "fast"] = "full",
        tribe_allow_cpu: bool = False,
    ) -> SignalAnalysis:
        return await analyze_core(Progress(ctx, "analyzing signals"), video_id, transcript_id, interval_s, face, tribe_enabled, tribe_lag_seconds, tribe_tier, tribe_allow_cpu)

    def require_picture(video: dict, what: str) -> None:
        info = video["info"]
        if not info.get("has_video", True) or info.get("is_image"):
            kind = "an audio file" if not info.get("has_video", True) else "a still image"
            raise MediaError("INVALID_INPUT", f"This is {kind}, so it cannot {what}. Audio and images are for long-form videos (render_lofi).", {"fields": [{"field": "video_id", "reason": f"{kind}"}]})
    def job_scope() -> tuple[str, Path]:
        return s.user_id or "local", s.data_dir / "jobs"

    @server.tool(description="Start transcription as a background job (hosted server). Returns a job id at once; poll get_job or wait for the callback. Same options as transcribe_video.")
    async def start_transcription(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        model_size: Literal[transcribe.WHISPER_SIZES] = "base",  # type: ignore[valid-type]
        language: Annotated[str | None, Field(pattern=r"^[a-z]{2,3}$")] = None,
        vad: bool = True,
        device: Literal["cpu", "mps", "cuda"] | None = None,
        callback_url: CallbackUrl = None,
    ) -> Job:
        m = jobs.manager()
        check_transcribe_input(video_id, device)  # bad input fails now, not inside the job
        user, folder = job_scope()
        return Job(**await m.start(user=user, folder=folder, kind="transcription", label="transcribing", callback_url=callback_url,
                                   runner=lambda p: transcribe_core(p, video_id, model_size, language, vad, device)))

    @server.tool(description="Start signal analysis as a background job (hosted server). Returns a job id at once. Same options as analyze_signals.")
    async def start_signal_analysis(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        transcript_id: Annotated[str | None, Field(pattern=r"^tr_[0-9a-f]{16}$")] = None,
        interval_s: Annotated[float, Field(ge=0.5, le=10)] = 1.0,
        face: bool = True,
        tribe_enabled: bool = False,
        tribe_lag_seconds: Annotated[float, Field(ge=0, le=15)] = 5.0,
        tribe_tier: Literal["full", "fast"] = "full",
        tribe_allow_cpu: bool = False,
        callback_url: CallbackUrl = None,
    ) -> Job:
        m = jobs.manager()
        check_analysis_input(video_id, transcript_id)
        user, folder = job_scope()
        return Job(**await m.start(user=user, folder=folder, kind="signal_analysis", label="analyzing signals", callback_url=callback_url,
                                   runner=lambda p: analyze_core(p, video_id, transcript_id, interval_s, face, tribe_enabled, tribe_lag_seconds, tribe_tier, tribe_allow_cpu)))

    @server.tool(description="Start rendering a clip as a background job (hosted server). Returns a job id at once. Same options as render_clip.")
    async def start_render(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        start_s: Annotated[float, Field(ge=0)],
        end_s: Annotated[float, Field(gt=0)],
        transcript_id: Annotated[str | None, Field(pattern=r"^tr_[0-9a-f]{16}$")] = None,
        reframe: Literal["auto", "face", "center", "blur", "speaker"] = "auto",
        captions: bool = True,
        caption_style: cap.CaptionStyle | None = None,
        profile: Literal["default", "x"] = "default",
        title: Annotated[str | None, Field(max_length=120)] = None,
        volume: Annotated[float, Field(ge=0, le=2, description="Loudness of the main video's sound: 1 leaves it as it is, 0 mutes it")] = 1.0,
        second_video_id: Annotated[str | None, Field(pattern=r"^[0-9a-f]{16}$", description="Split screen: a second video (gameplay, a screen recording) shown below the main one")] = None,
        second_start_s: Annotated[float | None, Field(ge=0, description="Where in the second video to start. Leave out to use its most active stretch")] = None,
        second_volume: Annotated[float, Field(ge=0, le=2, description="Loudness of the second video's sound (split screen only)")] = clipmod.DEFAULT_SECOND_VOLUME,
        split: Annotated[float, Field(ge=0.25, le=0.75, description="Share of the height the main video takes (split screen only)")] = 0.5,
        brand: brandmod.BrandSpec | None = None,
        caption_words: Annotated[list[WordIn] | None, Field(max_length=3000, description="The caption words to burn in, in source seconds, instead of a transcript (the Clip_Spec's edited words)")] = None,
        reframe_keyframes: Annotated[list[KeyframeIn] | None, Field(max_length=600, description="Crop boxes over time (the Clip_Spec's keyframes); used with reframe auto or face")] = None,
        callback_url: CallbackUrl = None,
    ) -> Job:
        m = jobs.manager()
        check_render_input(video_id, transcript_id, captions, caption_words is not None)
        mix = build_mix(volume, second_video_id, second_start_s, second_volume, split)
        user, folder = job_scope()
        return Job(**await m.start(user=user, folder=folder, kind="render", label="rendering", callback_url=callback_url,
                                   runner=lambda p: render_core(p, video_id, start_s, end_s, transcript_id, reframe, captions, caption_style, profile, title, mix, brand, SpecInputs([w.model_dump() for w in caption_words] if caption_words is not None else None, [k.model_dump() for k in reframe_keyframes] if reframe_keyframes else None) if (caption_words is not None or reframe_keyframes) else None)))

    async def highlights_core(progress: Progress, video_id: str, top_n: int, window_s: float, min_gap_s: float) -> Highlights:
        video = deps.registry.get(valid_video_id(video_id))
        outcome: dict = {}
        async with anyio.create_task_group() as tg:
            tg.start_soon(progress.heartbeat)
            try:
                outcome["rec"] = await hl.find_highlights(s, tc, video, top_n, window_s, min_gap_s, progress.report)
            except Exception as e:  # noqa: BLE001 - re-raised after the group closes
                outcome["err"] = e
            finally:
                tg.cancel_scope.cancel()
        if "err" in outcome:
            raise outcome["err"]
        r = outcome["rec"]
        return Highlights(**{k: r.get(k) for k in Highlights.model_fields if k != "type"})
    @server.tool(description=(
        "Find the most promising moments in footage with little or no speech (gameplay, screen recordings, sport): windows ranked by loudness peaks against their surroundings, how much the picture moves, and scene changes, measured with ffmpeg. "
        "Returns the top N windows with start, end, score and why. It finds where the video is loud and busy, not what happens in it, so the user should look at the picks. For talking videos use transcribe_video and analyze_signals instead. "
        "On long videos this takes minutes; the hosted Studio runs it as a background task."
    ))
    async def find_highlights(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        ctx: Context,
        top_n: Annotated[int, Field(ge=1, le=30)] = 8,
        window_s: Annotated[float, Field(ge=8, le=60, description="Length of each highlight")] = 20.0,
        min_gap_s: Annotated[float, Field(ge=0, le=600, description="Smallest distance between two picks; at least window_s")] = 0.0,
    ) -> Highlights:
        return await highlights_core(Progress(ctx, "finding highlights"), video_id, top_n, window_s, min_gap_s)
    @server.tool(description="Start find_highlights as a background job (hosted server). Returns a job id at once. Same options as find_highlights.")
    async def start_highlights(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        top_n: Annotated[int, Field(ge=1, le=30)] = 8,
        window_s: Annotated[float, Field(ge=8, le=60)] = 20.0,
        min_gap_s: Annotated[float, Field(ge=0, le=600)] = 0.0,
        callback_url: CallbackUrl = None,
    ) -> Job:
        m = jobs.manager()
        deps.registry.get(valid_video_id(video_id))
        user, folder = job_scope()
        return Job(**await m.start(user=user, folder=folder, kind="highlights", label="finding highlights", callback_url=callback_url,
                                   runner=lambda p: highlights_core(p, video_id, top_n, window_s, min_gap_s)))
    @server.tool(description="The facts about an ingested file: duration, size, codecs, whether it has sound and a picture. For the Studio's editors; read-only.")
    def get_video_info(video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")]) -> VideoInfo:
        v = deps.registry.get(valid_video_id(video_id))
        return VideoInfo(video_id=v["video_id"], sha256=v["sha256"], filename=str(v["info"].get("filename") or Path(v["path"]).name), size_bytes=int(v.get("size") or 0), **{k: v["info"].get(k) for k in ("duration_s", "width", "height", "fps", "video_codec", "audio_codec", "has_audio", "has_video", "is_image") if k in v["info"]})
    @server.tool(description="Cut a proxy of a time range (plus a second on each side) with a keyframe every 12 frames, for the HyperFrames renderer and the editors' preview. Returns where it is in the clips folder and where the range starts inside it.")
    async def make_proxy(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        start_s: Annotated[float, Field(ge=0)],
        end_s: Annotated[float, Field(gt=0)],
    ) -> ProxyResult:
        video = deps.registry.get(valid_video_id(video_id))
        await anyio.to_thread.run_sync(housekeeping.make_room, s, "clips", 0)
        return ProxyResult(**{k: v for k, v in (await proxymod.make_proxy(s, tc, video, start_s, end_s)).items() if k in ProxyResult.model_fields})
    @server.tool(description="Turn the sound of an ingested file (a voice recording, a music track, or a video's sound) into AAC in the clips folder, for a HyperFrames explainer. Returns an audio_id the render worker takes.")
    async def prepare_audio(video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")]) -> PreparedAudio:
        source = deps.registry.get(valid_video_id(video_id))
        await anyio.to_thread.run_sync(housekeeping.make_room, s, "clips", 0)
        return PreparedAudio(**{k: v for k, v in (await proxymod.prepare_audio(s, tc, source)).items() if k in PreparedAudio.model_fields})
    @server.tool(description="Suggest 9:16 crop keyframes for a range from the face track (smoothed like a camera operator would). Falls back to a centre crop when there is no usable face. For the reframe editor.")
    async def suggest_reframe(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        start_s: Annotated[float, Field(ge=0)],
        end_s: Annotated[float, Field(gt=0)],
        ctx: Context,
    ) -> ReframeSuggestion:
        video = deps.registry.get(valid_video_id(video_id))
        info = video["info"]
        start_s, end_s = clipmod.validate_range(start_s, end_s, float(info["duration_s"]))
        progress = Progress(ctx, "finding faces")
        if not reframemod.can_pan(info["width"], info["height"]):
            return ReframeSuggestion(video_id=video_id, start_s=start_s, end_s=end_s, mode="center", keyframes=[], note="The video is already about as narrow as 9:16.")
        try:
            raw = await facesmod.detect_faces(s, tc, video, progress.report)
        except MediaError as e:
            if e.code != "DEPENDENCY_MISSING":
                raise
            return ReframeSuggestion(video_id=video_id, start_s=start_s, end_s=end_s, mode="center", keyframes=[], note="Face tracking is unavailable (model missing), so a centre crop is used.")
        cov = clipmod._face_coverage(raw["samples"], raw["fps"], start_s, end_s)  # noqa: SLF001
        if cov < clipmod.FACE_MIN_COVERAGE:
            return ReframeSuggestion(video_id=video_id, start_s=start_s, end_s=end_s, mode="center", keyframes=[], note=f"A face was visible in only {cov:.0%} of this range, so a centre crop is used.")
        kfs = trackingmod.keyframes_for(raw["samples"], raw["fps"], start_s, end_s, info["width"], info["height"])
        return ReframeSuggestion(video_id=video_id, start_s=start_s, end_s=end_s, mode="face", keyframes=kfs, note=None)
    async def lofi_core(progress: Progress, track_ids: list[str], visual_id: str, titles: list[str] | None, crossfade_s: float, brand_spec: brandmod.BrandSpec | None) -> LofiResult:
        tracks = [deps.registry.get(valid_video_id(t)) for t in track_ids]
        visual = deps.registry.get(valid_video_id(visual_id))
        if brand_spec is not None and (brand_spec.intro_video_id or brand_spec.outro_video_id):
            brand_spec = brand_spec.model_copy(update={"intro_video_id": None, "outro_video_id": None})  # intro and outro are for clips
        brand = await brandmod.resolve(s, deps.registry, brand_spec)
        await anyio.to_thread.run_sync(housekeeping.make_room, s, "clips", 0)
        outcome: dict = {}
        async with anyio.create_task_group() as tg:
            tg.start_soon(progress.heartbeat)
            try:
                outcome["rec"] = await lofimod.render(s, tc, tracks, visual, titles, crossfade_s, brand, progress.report)
            except Exception as e:  # noqa: BLE001 - re-raised after the group closes
                outcome["err"] = e
            finally:
                tg.cancel_scope.cancel()
        if "err" in outcome:
            raise outcome["err"]
        r = outcome["rec"]
        return LofiResult(**{k: r[k] for k in LofiResult.model_fields if k != "type" and k in r})
    LOFI_DESC = (
        "Make a long 16:9 video (1920x1080) from several audio tracks played in order over one looping visual (an image or a short video clip), with the tracklist as YouTube chapter lines (00:00 Title) for the description. "
        "track_video_ids are audio files (or videos) already ingested, in play order; visual_video_id is an image or clip. crossfade_s (0 to 6) blends tracks and shifts the timestamps by itself. "
        "titles (one per track) override the file names. 1 to 60 tracks, up to 6 hours. It runs as a background task; the hosted Studio shows progress."
    )
    @server.tool(description=LOFI_DESC)
    async def render_lofi(
        track_video_ids: Annotated[list[Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")]], Field(min_length=1, max_length=60)],
        visual_video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        ctx: Context,
        titles: Annotated[list[Annotated[str, Field(max_length=100)]] | None, Field(max_length=60)] = None,
        crossfade_s: Annotated[float, Field(ge=0, le=6)] = 0.0,
        brand: brandmod.BrandSpec | None = None,
    ) -> LofiResult:
        return await lofi_core(Progress(ctx, "rendering"), track_video_ids, visual_video_id, titles, crossfade_s, brand)
    @server.tool(description="Start render_lofi as a background job (hosted server). Returns a job id at once. Same options as render_lofi.")
    async def start_lofi(
        track_video_ids: Annotated[list[Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")]], Field(min_length=1, max_length=60)],
        visual_video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        titles: Annotated[list[Annotated[str, Field(max_length=100)]] | None, Field(max_length=60)] = None,
        crossfade_s: Annotated[float, Field(ge=0, le=6)] = 0.0,
        brand: brandmod.BrandSpec | None = None,
        callback_url: CallbackUrl = None,
    ) -> Job:
        m = jobs.manager()
        for vid in (*track_video_ids, visual_video_id):
            deps.registry.get(valid_video_id(vid))
        user, folder = job_scope()
        return Job(**await m.start(user=user, folder=folder, kind="render", label="rendering", callback_url=callback_url,
                                   runner=lambda p: lofi_core(p, track_video_ids, visual_video_id, titles, crossfade_s, brand)))

    async def story_core(progress: Progress, story: dict, pack: str, audio_id: str | None) -> StoryResult:
        await anyio.to_thread.run_sync(housekeeping.make_room, s, "clips", 0)

        def report(fraction: float) -> None:
            anyio.from_thread.run(progress.report, fraction)

        rec = await run_in_thread(progress, lambda: storymod.render(s, tc, story, pack, audio_id, report))
        return StoryResult(**{k: rec[k] for k in StoryResult.model_fields if k != "type" and k in rec})

    STORY_DESC = (
        "Draw an illustrated 9:16 story video (1080x1920) frame by frame from a Story (design 14.17): generic framings, a cast the agent invents, generic prop kinds. "
        "The Story must already carry narration timing (shots[].start_s/reveal_s, narration_s, from the same cue alignment as render_explainer); this tool only draws it. "
        "pack picks the look (flat-vector or ink-cel). audio_id (from prepare_audio) is the narration; its length must match the timed story within 1.5 s. "
        "Returns gaps: shots or cast the renderer could not draw as written, in plain English, so the person can see what changed. Runs as a background task."
    )

    @server.tool(description=STORY_DESC)
    async def render_story(
        story: Annotated[dict, Field(description="A Story (v, title, place, time, cast, shots, narration_s), already timed by narration alignment.")],
        ctx: Context,
        pack: Literal["flat-vector", "ink-cel"] = "flat-vector",
        audio_id: Annotated[str | None, Field(pattern=storymod.AUDIO_ID_RE)] = None,
    ) -> StoryResult:
        return await story_core(Progress(ctx, "drawing"), story, pack, audio_id)

    @server.tool(description="Start render_story as a background job (hosted server). Returns a job id at once. Same options as render_story.")
    async def start_story(
        story: Annotated[dict, Field(description="A Story (v, title, place, time, cast, shots, narration_s), already timed by narration alignment.")],
        pack: Literal["flat-vector", "ink-cel"] = "flat-vector",
        audio_id: Annotated[str | None, Field(pattern=storymod.AUDIO_ID_RE)] = None,
        callback_url: CallbackUrl = None,
    ) -> Job:
        m = jobs.manager()
        storymod.parse_story(story)  # bad input fails now, not inside the job
        user, folder = job_scope()
        return Job(**await m.start(user=user, folder=folder, kind="render", label="drawing", callback_url=callback_url,
                                   runner=lambda p: story_core(p, story, pack, audio_id)))

    @server.tool(description="State, progress and, when done, the result of a background job.")
    def get_job(job_id: Annotated[str, Field(pattern=r"^job_[0-9a-f]{16}$")]) -> Job:
        user, folder = job_scope()
        return Job(**jobs.manager().get(folder, user, job_id))

    @server.tool(description="Cancel a running or queued background job. Partial files are removed.")
    def cancel_job(job_id: Annotated[str, Field(pattern=r"^job_[0-9a-f]{16}$")]) -> Job:
        user, folder = job_scope()
        return Job(**jobs.manager().cancel(folder, user, job_id))

    @server.tool(description="Signal values and statistics (mean, peak, slope per second, z-score versus the whole video) for a time range, plus a short series per track for charting. Uses the cached analysis, so changing how you weight signals needs no recomputation.")
    def get_signal_window(
        analysis_id: Annotated[str, Field(pattern=r"^sg_[0-9a-f]{16}$")],
        start_s: Annotated[float, Field(ge=0)],
        end_s: Annotated[float, Field(gt=0)],
    ) -> SignalWindow:
        if end_s <= start_s:
            raise MediaError("INVALID_RANGE", "end_s must be greater than start_s", {"start_s": start_s, "end_s": end_s})
        rec = read_json(sig.analysis_path(s, analysis_id))
        if not rec:
            raise MediaError("NOT_FOUND", "Unknown analysis id. Call analyze_signals first.", {"analysis_id": analysis_id})
        w = sig.window(rec, start_s, min(end_s, rec["duration_s"]))
        return SignalWindow(analysis_id=analysis_id, start_s=start_s, end_s=end_s, series_step_s=w["series_step_s"], tracks={k: WindowTrack(**v) for k, v in w["tracks"].items()})

    def build_mix(volume: float, second_video_id: str | None, second_start_s: float | None, second_volume: float, split: float) -> clipmod.Mix | None:
        second = deps.registry.get(valid_video_id(second_video_id)) if second_video_id else None
        if second is None and (second_start_s is not None or second_volume != clipmod.DEFAULT_SECOND_VOLUME or split != 0.5):
            raise MediaError("INVALID_INPUT", "second_start_s, second_volume and split only apply when second_video_id is given", {"fields": [{"field": "second_video_id", "reason": "required for split screen options"}]})
        if volume == 1.0 and second is None:
            return None
        return clipmod.Mix(volume=volume, second=second, second_start_s=second_start_s, second_volume=second_volume, split=split)
    def check_render_input(video_id: str, transcript_id: str | None, captions: bool, have_words: bool = False) -> tuple[dict, dict | None]:
        video = deps.registry.get(valid_video_id(video_id))
        require_picture(video, "render a clip")
        transcript = None
        if transcript_id:
            transcript = transcribe.load_transcript(s, transcript_id)
            if transcript["video_id"] != video["video_id"]:
                raise MediaError("INVALID_INPUT", "That transcript belongs to a different video", {"fields": [{"field": "transcript_id", "reason": "different video"}]})
        elif captions and not have_words and video["info"].get("has_audio", True):  # a silent video simply renders without captions
            raise MediaError("INVALID_INPUT", "Captions need a transcript. Call transcribe_video first, or pass captions=false.", {"fields": [{"field": "transcript_id", "reason": "required when captions are on"}]})
        return video, transcript

    async def render_core(progress: Progress, video_id: str, start_s: float, end_s: float, transcript_id: str | None, reframe: str, captions: bool, caption_style: cap.CaptionStyle | None, profile: str, title: str | None, mix: clipmod.Mix | None = None, brand_spec: brandmod.BrandSpec | None = None, spec_in: SpecInputs | None = None) -> ClipResult:
        video, transcript = check_render_input(video_id, transcript_id, captions, spec_in is not None and spec_in.words is not None)
        if spec_in is not None and spec_in.words is not None:
            transcript = {"transcript_id": "words_" + canonical_hash({"w": spec_in.words})[:16], "video_id": video["video_id"], "words": spec_in.words}
        brand = await brandmod.resolve(s, deps.registry, brand_spec)
        await anyio.to_thread.run_sync(housekeeping.make_room, s, "clips", 0)  # frees old clips nobody needs, or says what to do
        captions = captions and (transcript is not None or video["info"].get("has_audio", True))
        outcome: dict = {}
        async with anyio.create_task_group() as tg:
            tg.start_soon(progress.heartbeat)
            try:
                outcome["rec"] = await clipmod.render(s, tc, video, transcript, start_s, end_s, reframe, brandmod.apply_caption(brand, caption_style), captions, profile, title, progress.report, mix, brand, spec_in.keyframes if spec_in else None)
            except Exception as e:  # noqa: BLE001 - re-raised after the group closes
                outcome["err"] = e
            finally:
                tg.cancel_scope.cancel()
        if "err" in outcome:
            raise outcome["err"]
        r = outcome["rec"]
        return ClipResult(**{k: r.get(k) for k in ClipResult.model_fields if k != "type"})

    @server.tool(description=(
        "Render a vertical 9:16 clip (1080x1920, H.264/AAC) from a time range of a video, with word-highlighted captions burned in and an .srt file written next to it. "
        "reframe: 'auto' follows a face when one is on screen for most of the range, otherwise centre-crops; 'face', 'center' and 'blur' (sharp video over a blurred copy) force a mode. 'speaker' follows whoever is talking when two or more faces are on screen (mouth movement matched to the transcript; needs transcript_id) and falls back to 'auto' with a note when it cannot tell. "
        "Clips must be 1 to 180 seconds. Results are cached by source, range and options. profile 'x' renders 720x1280 for X. "
        "Split screen: pass second_video_id (for example gameplay) to stack it below the main video, which keeps its captions at the seam and its sound at full volume; "
        "split sets the main video's share of the height (default 0.5), second_volume the second sound (default 0.2), second_start_s where to start in it (default: its most active stretch). volume scales the main sound in any layout."
    ))
    async def render_clip(
        video_id: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")],
        start_s: Annotated[float, Field(ge=0)],
        end_s: Annotated[float, Field(gt=0)],
        ctx: Context,
        transcript_id: Annotated[str | None, Field(pattern=r"^tr_[0-9a-f]{16}$", description="Needed for captions")] = None,
        reframe: Literal["auto", "face", "center", "blur", "speaker"] = "auto",
        captions: bool = True,
        caption_style: cap.CaptionStyle | None = None,
        profile: Literal["default", "x"] = "default",
        title: Annotated[str | None, Field(max_length=120)] = None,
        volume: Annotated[float, Field(ge=0, le=2, description="Loudness of the main video's sound: 1 leaves it as it is, 0 mutes it")] = 1.0,
        second_video_id: Annotated[str | None, Field(pattern=r"^[0-9a-f]{16}$", description="Split screen: a second video (gameplay, a screen recording) shown below the main one")] = None,
        second_start_s: Annotated[float | None, Field(ge=0, description="Where in the second video to start. Leave out to use its most active stretch")] = None,
        second_volume: Annotated[float, Field(ge=0, le=2, description="Loudness of the second video's sound (split screen only)")] = clipmod.DEFAULT_SECOND_VOLUME,
        split: Annotated[float, Field(ge=0.25, le=0.75, description="Share of the height the main video takes (split screen only)")] = 0.5,
        brand: Annotated[brandmod.BrandSpec | None, Field(description="Brand kit for this render: caption look, logo, intro and outro. The Studio fills it from the channel.")] = None,
        caption_words: Annotated[list[WordIn] | None, Field(max_length=3000, description="The caption words to burn in (source seconds), instead of a transcript")] = None,
        reframe_keyframes: Annotated[list[KeyframeIn] | None, Field(max_length=600, description="Crop boxes over time; used with reframe auto or face")] = None,
    ) -> ClipResult:
        mix = build_mix(volume, second_video_id, second_start_s, second_volume, split)
        spec_in = SpecInputs([w.model_dump() for w in caption_words] if caption_words is not None else None, [k.model_dump() for k in reframe_keyframes] if reframe_keyframes else None) if (caption_words is not None or reframe_keyframes) else None
        return await render_core(Progress(ctx, "rendering"), video_id, start_s, end_s, transcript_id, reframe, captions, caption_style, profile, title, mix, brand, spec_in)
