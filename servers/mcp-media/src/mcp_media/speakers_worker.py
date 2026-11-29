"""Multi-face tracking with mouth activity. Runs in its OWN process, like faces_worker, so OpenCV and PyAV are never loaded together.
Usage: python -m mcp_media.speakers_worker '<job json>'
Job: {ffmpeg, video, model, out, fps, width, height, duration}
For every face YuNet finds (up to 5 per frame) it follows the face from frame to frame by position and measures how much the mouth
region changes. The region is placed from YuNet's two mouth-corner landmarks, so it moves with the head. Nothing else is measured:
this is mouth movement, not lip reading, and it can be fooled by a person who chews, laughs or turns away.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys

MATCH_DIST = 0.12  # of frame width: a face this close to a track's last position belongs to it
MAX_GAP_FRAMES = 15
MAX_TRACKS = 8
CROP_W, CROP_H = 32, 16
def main() -> int:
    job = json.loads(sys.argv[1])
    import cv2  # noqa: PLC0415
    import numpy as np
    w, h, fps = int(job["width"]), int(job["height"]), float(job["fps"])
    frame_bytes = w * h * 3
    detector = cv2.FaceDetectorYN.create(job["model"], "", (w, h), score_threshold=0.6, nms_threshold=0.3, top_k=5)
    cmd = [job["ffmpeg"], "-nostdin", "-hide_banner", "-v", "error", "-i", job["video"], "-an", "-vf", f"fps={fps},scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "bgr24", "-"]
    proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdout is not None
    tracks: list[dict] = []  # {obs: [[i, cx, cy, w, act]], cx, last_i, prev_crop}
    i = 0
    try:
        while True:
            raw = proc.stdout.read(frame_bytes)
            if len(raw) < frame_bytes:
                break
            frame = np.frombuffer(raw, dtype=np.uint8).reshape(h, w, 3)
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            _, faces = detector.detect(frame)
            used: set[int] = set()
            for f in sorted(faces if faces is not None else [], key=lambda f: -float(f[2] * f[3])):
                cx, cy = float((f[0] + f[2] / 2) / w), float((f[1] + f[3] / 2) / h)
                best, best_d = None, MATCH_DIST
                for k, t in enumerate(tracks):
                    if k in used or i - t["last_i"] > MAX_GAP_FRAMES:
                        continue
                    d = abs(cx - t["cx"])
                    if d < best_d:
                        best, best_d = k, d
                if best is None:
                    if len(tracks) >= MAX_TRACKS:
                        continue
                    tracks.append({"obs": [], "cx": cx, "last_i": i, "prev": None})
                    best = len(tracks) - 1
                used.add(best)
                t = tracks[best]
                # mouth region from the two mouth-corner landmarks (indices 10..13)
                mx, my = float((f[10] + f[12]) / 2), float((f[11] + f[13]) / 2)
                half_w = max(4.0, abs(float(f[10] - f[12])) * 0.75)
                half_h = half_w * 0.55
                x0, x1 = int(max(0, mx - half_w)), int(min(w, mx + half_w))
                y0, y1 = int(max(0, my - half_h)), int(min(h, my + half_h))
                act = 0.0
                if x1 - x0 >= 4 and y1 - y0 >= 2:
                    crop = cv2.resize(gray[y0:y1, x0:x1], (CROP_W, CROP_H), interpolation=cv2.INTER_AREA).astype(np.float32)
                    if t["prev"] is not None and i - t["last_i"] <= 2:
                        act = float(np.abs(crop - t["prev"]).mean())
                    t["prev"] = crop
                t["obs"].append([i, round(cx, 4), round(cy, 4), round(float(f[2] / w), 4), round(act, 3)])
                t["cx"], t["last_i"] = cx, i
            i += 1
            if i % 25 == 0:
                print(json.dumps({"progress": min(i / fps / max(job["duration"], 1e-6), 0.99)}), flush=True)
        proc.wait(timeout=30)
        if proc.returncode not in (0, None):
            print(f"ffmpeg failed: {(proc.stderr.read() if proc.stderr else b'').decode(errors='replace')[-300:]}", file=sys.stderr)
            return 2
    finally:
        if proc.poll() is None:
            proc.kill()
    out = {"fps": fps, "frames": i, "tracks": [{"id": k, "obs": t["obs"]} for k, t in enumerate(tracks) if len(t["obs"]) >= 3]}
    tmp = f"{job['out']}.tmp-{os.getpid()}"
    with open(tmp, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    os.replace(tmp, job["out"])
    print(json.dumps({"progress": 1.0, "done": True}), flush=True)
    return 0
if __name__ == "__main__":
    sys.exit(main())
