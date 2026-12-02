from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict


class Out(BaseModel):
    model_config = ConfigDict(extra="forbid")


class FfmpegHealth(Out):
    path: str | None
    version: str | None
    libass: bool
    ffprobe: str | None


class MediaHealth(Out):
    type: Literal["media_health"] = "media_health"
    ok: bool
    problems: list[str]
    ffmpeg: FfmpegHealth
    whisper_installed: bool
    face_model_present: bool
    tribe_configured: bool
    allowed_roots: list[str]
    output_dir: str
    cache_dir: str


class VideoInfo(Out):
    type: Literal["video_info"] = "video_info"
    video_id: str
    sha256: str
    filename: str
    duration_s: float
    width: int
    height: int
    fps: float | None
    video_codec: str | None
    audio_codec: str | None
    has_audio: bool
    has_video: bool
    size_bytes: int
    is_image: bool = False


class Word(Out):
    w: str
    start: float
    end: float
    p: float | None = None


class TranscriptInfo(Out):
    type: Literal["transcript"] = "transcript"
    transcript_id: str
    video_id: str
    language: str
    duration_s: float
    word_count: int
    model_size: str
    preview: str
    preview_truncated: bool
    cached: bool


class TranscriptSegment(Out):
    type: Literal["transcript_segment"] = "transcript_segment"
    transcript_id: str
    video_id: str
    duration_s: float
    start_s: float
    end_s: float
    text: str
    words: list[Word]
    truncated: bool


class TrackOverview(Out):
    name: str
    unit: str
    bucket_s: float
    values: list[float | None]
    mean: float | None
    std: float | None
    peak: float | None
    peak_t_s: float | None


class Unavailable(Out):
    signal: str
    reason: str
    detail: str | None = None


class SignalAnalysis(Out):
    type: Literal["signal_analysis"] = "signal_analysis"
    analysis_id: str
    video_id: str
    duration_s: float
    interval_s: float
    bins: int
    tracks: list[TrackOverview]
    unavailable_signals: list[Unavailable]
    notes: list[str]
    cached: bool


class WindowTrack(Out):
    mean: float | None
    peak: float | None
    slope_per_s: float | None
    z: float | None
    coverage: float
    series: list[float | None]


class SignalWindow(Out):
    type: Literal["signal_window"] = "signal_window"
    analysis_id: str
    start_s: float
    end_s: float
    series_step_s: float
    tracks: dict[str, WindowTrack]


class ClipResult(Out):
    type: Literal["clip"] = "clip"
    clip_id: str
    video_id: str
    transcript_id: str | None
    title: str | None
    path: str
    srt_path: str | None
    duration_s: float
    size_bytes: int
    width: int
    height: int
    start_s: float
    end_s: float
    reframe_requested: str
    reframe_used: str
    caption_cues: int
    profile: str
    notes: list[str]
    cached: bool
    layout: Literal["single", "split"] = "single"
    second_video_id: str | None = None
    second_start_s: float | None = None
    volume: float = 1.0
    second_volume: float | None = None
    split: float | None = None
    brand: list[str] | None = None
class ProxyResult(Out):
    type: Literal["proxy"] = "proxy"
    proxy_id: str
    video_id: str
    path: str
    relative_path: str
    source_start_s: float
    source_end_s: float
    media_start_s: float
    duration_s: float
    width: int
    height: int
    size_bytes: int
    cached: bool
class PreparedAudio(Out):
    type: Literal["prepared_audio"] = "prepared_audio"
    audio_id: str
    video_id: str
    relative_path: str
    duration_s: float
    size_bytes: int
    cached: bool
class ReframeKeyframe(Out):
    t: float
    x: float
    y: float
    w: float
    h: float
class ReframeSuggestion(Out):
    type: Literal["reframe_suggestion"] = "reframe_suggestion"
    video_id: str
    start_s: float
    end_s: float
    mode: Literal["face", "center"]
    keyframes: list[ReframeKeyframe]
    note: str | None
class LofiTrack(Out):
    n: int
    start_s: float
    time: str
    title: str
class LofiResult(ClipResult):
    kind: Literal["lofi"] = "lofi"
    tracks: list[LofiTrack]
    tracklist: str
    tracklist_file: str
class NarrationWord(Out):
    word: str
    start_s: float
class GeneratedNarration(Out):
    """A narration ElevenLabs spoke (design 14.17): AAC audio in the proxies folder, one start time per word, for an
    agent-authored story composition timed to it. `audio_id` works with anything that takes a prepared narration."""
    type: Literal["generated_narration"] = "generated_narration"
    audio_id: str
    duration_s: float
    size_bytes: int
    voice_id: str
    model_id: str
    words: list[NarrationWord]
    cached: bool
class HighlightItem(Out):
    rank: int
    start_s: float
    end_s: float
    score: float
    loudness_peak_db: float | None
    motion: float
    scene_changes: int
    reasons: list[str]
class Highlights(Out):
    type: Literal["highlights"] = "highlights"
    video_id: str
    duration_s: float
    window_s: float
    items: list[HighlightItem]
    notes: list[str]
    cached: bool
class LibraryVideo(Out):
    video_id: str
    filename: str
    origin: Literal["upload", "import", "other"]
    duration_s: float
    size_bytes: int
    has_audio: bool
    has_video: bool
    is_image: bool = False
    available: bool
    modified: int


class LibraryRender(Out):
    clip_id: str
    video_id: str
    second_video_id: str | None
    duration_s: float
    size_bytes: int
    start_s: float
    end_s: float
    layout: Literal["single", "split"]
    available: bool
    modified: int


class LibrarySnapshot(Out):
    type: Literal["library"] = "library"
    videos: list[LibraryVideo]
    renders: list[LibraryRender]


class StorageArea(Out):
    area: Literal["uploads", "clips", "cache"]
    used_bytes: int
    cap_bytes: int
    protected_bytes: int
    would_remove_files: int
    would_remove_bytes: int


class StorageStatus(Out):
    type: Literal["storage_status"] = "storage_status"
    dry_run: bool
    areas: list[StorageArea]
    imports_bytes: int
    clips_note: str | None = None


class ImportedFile(Out):
    name: str
    size_bytes: int
    modified: int
    status: Literal["ready", "still_copying", "too_large"]


class ImportList(Out):
    type: Literal["import_list"] = "import_list"
    folder: str
    files: list[ImportedFile]
    skipped_links: int
    max_bytes: int


class WaveformPeaks(Out):
    type: Literal["waveform_peaks"] = "waveform_peaks"
    video_id: str
    duration_s: float
    samples: int
    peaks: list[float]
    cached: bool


class Frame(Out):
    type: Literal["frame"] = "frame"
    frame_id: str
    video_id: str
    t_s: float
    path: str
    width: int
    height: int
    source_width: int
    source_height: int


class JobError(Out):
    code: str
    message: str
    details: dict = {}


class Job(Out):
    type: Literal["job"] = "job"
    job_id: str
    kind: Literal["transcription", "signal_analysis", "render"]
    state: Literal["queued", "running", "done", "failed", "cancelled"]
    pct: float
    stage: str | None
    created_at: float
    updated_at: float
    result: dict | None
    error: JobError | None
