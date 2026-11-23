"""Face detection worker. Runs in its OWN process so OpenCV and PyAV (used by Whisper) are never loaded together:
both bundle libavdevice, and macOS warns that loading two copies "may cause mysterious crashes".

Usage: python -m mcp_media.faces_worker '<job json>'
Job: {ffmpeg, video, model, out, fps, width, height, duration}
Writes JSON lines to stdout ({"progress": 0..1}) and the result file atomically. Everything else goes to stderr.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys


def main() -> int:
    job = json.loads(sys.argv[1])
    import cv2  # noqa: PLC0415 - imported here on purpose, only in this process
    import numpy as np

    w, h, fps = int(job["width"]), int(job["height"]), float(job["fps"])
    frame_bytes = w * h * 3
    detector = cv2.FaceDetectorYN.create(job["model"], "", (w, h), score_threshold=0.6, nms_threshold=0.3, top_k=5)
    cmd = [
        job["ffmpeg"], "-nostdin", "-hide_banner", "-v", "error", "-i", job["video"], "-an",
        "-vf", f"fps={fps},scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "bgr24", "-",
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdout is not None
    samples: list[list[float] | None] = []
    prev_cx: float | None = None
    i = 0
    try:
        while True:
            raw = proc.stdout.read(frame_bytes)
            if len(raw) < frame_bytes:
                break
            frame = np.frombuffer(raw, dtype=np.uint8).reshape(h, w, 3)
            _, faces = detector.detect(frame)
            best = None
            if faces is not None and len(faces):
                # Prefer the face closest to the previous one (stops the crop jumping between people), else the largest.
                def key(f, prev=prev_cx):
                    cx = (f[0] + f[2] / 2) / w
                    return (abs(cx - prev) if prev is not None else 0.0, -(f[2] * f[3]))

                f = min(faces, key=key)
                best = [round(float((f[0] + f[2] / 2) / w), 4), round(float((f[1] + f[3] / 2) / h), 4), round(float(f[2] / w), 4), round(float(f[14]), 3)]
                prev_cx = best[0]
            samples.append(best)
            i += 1
            if i % 25 == 0:
                print(json.dumps({"progress": min(i / fps / max(job["duration"], 1e-6), 0.99)}), flush=True)
        proc.wait(timeout=30)
        if proc.returncode not in (0, None):
            err = (proc.stderr.read() if proc.stderr else b"").decode(errors="replace")[-300:]
            print(f"ffmpeg failed: {err}", file=sys.stderr)
            return 2
    finally:
        if proc.poll() is None:
            proc.kill()
    out = {"fps": fps, "frame_w": w, "frame_h": h, "samples": samples}
    tmp = f"{job['out']}.tmp-{os.getpid()}"
    with open(tmp, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    os.replace(tmp, job["out"])
    print(json.dumps({"progress": 1.0, "done": True}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
