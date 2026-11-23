# Research 03: TRIBE v2 as an opt-in engagement signal (Requirement 5A)

Researched with a shallow clone of `facebookresearch/tribev2` (HEAD dated 2026-06-23), the HF model pages, the arXiv paper, PubMed, and the GitHub issue tracker. "VERIFIED" means read in a primary source this session. "UNVERIFIED" means inferred, remembered, or not checkable here. Nothing was executed: no TRIBE inference was run, so every speed/RAM figure is from third parties.

## 0. Headline findings

1. TRIBE v2 predicts **average-subject fMRI (BOLD) cortical response**, not attention, retention or virality. No source found validates it against viewer retention (section 3.4).
2. Requirement 5A.6 is probably wrong as written. The model already applies the 5 s lag internally. See section 2.3 for the corrected rule.
3. The full pipeline is heavy and has hidden requirements: a **gated Llama-3.2-3B download** (manual approval), a **`uvx whisperx` subprocess** (needs `uv` and network), and **CUDA-only defaults**. On a MacBook it is minutes of compute per minute of video, if it runs at all.
4. License: weights and code are **CC BY-NC 4.0**. Fine for a non-commercial hackathon demo. A commercial product needs a separate license from Meta, and Meta has not published a path to one.
5. Isolation as a **separate venv plus subprocess worker** is the right design. The pins (`numpy==2.2.6`, `torch<2.7`, `exca==0.5.20`, `neuralset==0.0.2`) will likely conflict with `mcp-media`.

## 1. Install, dependencies, models, hardware

### 1.1 Install (VERIFIED: README, pyproject.toml)
- Not on PyPI as far as the README shows. The install is `pip install -e .` from a clone, or `uv pip install "tribev2[plotting] @ git+https://github.com/facebookresearch/tribev2.git"` (demo notebook).
- `requires-python >=3.11`. The notebook run used Python 3.12 (path `.venv/lib/python3.12`).
- Pinned dependencies (pyproject.toml): `neuralset==0.0.2`, `neuraltrain==0.0.2`, `exca==0.5.20`, `torch>=2.5.1,<2.7`, `torchvision>=0.20,<0.22`, `numpy==2.2.6`, `x_transformers==1.27.20`, plus einops, pyyaml, moviepy>=2.2.1, huggingface_hub, gtts, langdetect, spacy, soundfile, pip, Levenshtein, julius, transformers.
- Extras: `plotting` (nibabel, matplotlib, seaborn, colorcet, nilearn, scipy, pyvista, scikit-image), `training` (adds lightning, wandb, torchmetrics), `test`.
- Known install breakage (VERIFIED, GitHub issues #65, #67, #69, #72): `neuralset 0.0.2` imports `exca.steps.base.NoValue`, which `exca>=0.5.26` removed. The pyproject pins `exca==0.5.20`, but reports show a clean resolve still failing in Colab. Pin `exca<=0.5.25` explicitly in our worker env and test in CI.
- `get_hcp_labels` in `utils.py` imports `mne` and downloads the HCP-MMP parcellation at runtime. `mne` is not in the dependency list (VERIFIED by grep of pyproject and `utils.py`). Add `mne` ourselves if we use ROIs.
- `from_pretrained` loads the HF `config.yaml` with `yaml.UnsafeLoader` (VERIFIED, demo_utils.py). Only load it from the official repo at a pinned revision (issue #59 asks for a safe loader).

### 1.2 Models downloaded
| Role | Model | License | Gated | Size (HF API, VERIFIED) |
|---|---|---|---|---|
| TRIBE head (checkpoint + config.yaml) | `facebook/tribev2` | CC BY-NC 4.0 | no | best.ckpt 0.71 GB (notebook says ~1 GB) |
| Text | `meta-llama/Llama-3.2-3B` | Llama 3.2 Community License | **yes, manual approval** | 4.97 + 1.46 GB safetensors (~6.4 GB) |
| Video | `facebook/vjepa2-vitg-fpc64-256` | Apache-2.0 | no | model.safetensors 4.14 GB |
| Audio | `facebook/w2v-bert-2.0` (class `Wav2VecBert`) | MIT | no | 2.32 GB |
| Image | `facebook/dinov2-large` | Apache-2.0 | no | 1.22 GB. Defined in defaults.py, but community code reports it is inactive in the video pipeline (UNVERIFIED by us). |
| Transcription | WhisperX `large-v3` via `uvx whisperx` (faster-whisper weights) plus align model `WAV2VEC2_ASR_LARGE_LV60K_960H` | MIT code (whisperx) / MIT (Whisper weights) (UNVERIFIED here) | no | ~3 GB for large-v3 (UNVERIFIED) |

Total first-run download is about 15 GB (VERIFIED sizes summed: 0.7 + 6.4 + 4.1 + 2.3 + ~1.2, plus ~3 GB Whisper, plus uv's whisperx env).

Gated access (VERIFIED: HF model card): the TRIBE card says "The text encoder requires access to the gated LLaMA 3.2-3B model" and tells you to run `huggingface-cli login` with a read token. The Llama page requires accepting the Llama 3.2 Community License with a Meta form, and the HF API shows `gated: manual`. Approval can take time. The user must do this before the first run. Our worker must detect a 401/403 and report `unavailable_signals: neural_engagement (reason: Llama gated, accept license + set HF_TOKEN)`.

Skipping the text path: the community "Fast mode" in `techfreakworm/tribev2-brain-timeline` skips WhisperX and Llama and runs video+audio only (VERIFIED in that README). TRIBE was trained with modality dropout so it should still predict (paper section 5.x, "modality dropout", VERIFIED), but accuracy without text is lower and we have not measured it. Requirement 5A already needs a Transcript, but TRIBE needs word timings in its own format, so we cannot reuse our transcript without writing events ourselves (UNVERIFIED feasibility).

### 1.3 Hardware and speed
- Authors' own numbers (VERIFIED, paper): feature extraction took 24 h on 128 V100 32 GB, training 24 h on one V100. These are training figures, not inference.
- Inference code (VERIFIED, demo_utils.py): `device = "cuda" if torch.cuda.is_available() else "cpu"`. No MPS branch.
- Released `config.yaml` reportedly pins each feature extractor to `device: cuda`, so CPU/MPS fails with "Torch not compiled with CUDA enabled" (issue #76, title "Make CPU/MPS inference work", closed). WhisperX is hard-coded `compute_type="float16"`, which ctranslate2 rejects on CPU (issues #58, #76, open). Status of the upstream fix is UNVERIFIED. Treat CPU as "works only with local patches", and MPS as unsupported.
- Third-party timing (VERIFIED as a reported figure only): `chrisvoncsefalvay/raramuri` README, NVIDIA GB10 (DGX Spark, 130 GB unified memory): a 35 s clip takes 438 s at FP32 baseline, 131 s with BF16 and parallel extractors. V-JEPA2 alone was 4.36 s per clip, 70 clips. That is roughly 12x real-time at baseline and 3.7x with their optimizations, on a high-end non-V100 GPU. A warm cache cut it to ~20 s.
- Our estimate (UNVERIFIED, extrapolation): a 10 GB-VRAM+ CUDA GPU is needed for reasonable speed. V-JEPA2 ViT-g (1B+ parameters) and Llama 3B in bf16 need ~8 GB and ~7 GB respectively, loaded one extractor at a time. On Apple Silicon CPU, expect much slower than 12 s of compute per second of video. RAM: 16 GB is probably the floor, 32 GB comfortable (UNVERIFIED). Disk: ~15-20 GB for weights plus the feature cache (`exca` writes features under `cache_folder`).
- Issue #28 reports out-of-memory on Google Colab (open, UNVERIFIED cause).

### 1.4 Input length and chunking (VERIFIED: code)
- `get_events_dataframe(video_path=...)` accepts `.mp4 .avi .mkv .mov .webm`. Exactly one of text, audio, video per call.
- `get_audio_and_text_events` extracts audio, then runs `ChunkEvents(Audio, max_duration=60, min_duration=30)` and the same for Video. So media is cut into chunks of at most 60 s (never shorter than 30 s).
- `defaults.py` (training config) uses `duration_trs: 100`, `overlap_trs_*: 0`, i.e. 100 s windows with no overlap. `predict` iterates the data loader's batches and splits each segment into 1 s steps. Whether the released checkpoint's `config.yaml` keeps 100 is UNVERIFIED.
- **Bug that affects us (issue #29, open, with a proposed fix and follow-up #81):** for inputs longer than 60 s, WhisperX word timestamps are double-offset, which inflates the number of segments (a 96 s video produced 215 segments over 0-214 s). Our worker must either apply that patch or feed TRIBE chunks of <=60 s ourselves, so that no input triggers the multi-chunk path. We should do the latter: cut the source into fixed 45-60 s files, call TRIBE per file, and stitch with explicit offsets. This also satisfies 5A.8 (fixed-length chunks plus progress).
- Long videos: no stated maximum. Sliding-window community apps exist (e.g. `techfreakworm/tribev2-brain-timeline`). Our own chunking is safer.

## 2. Output format

### 2.1 Shapes (VERIFIED: notebook output, README, demo_utils.py)
- `preds`: `np.ndarray`, shape `(n_kept_segments, 20484)`. The notebook shows `(53, 20484)` for the 52-s Sintel trailer.
- 20484 = 2 x 10242 vertices of **fsaverage5** (FsaverageSizes in utils_fmri.py: fsaverage5 = 10242 per hemisphere). Order: **left hemisphere first, then right** (`np.vstack(hemis)` for left, right in `TribeSurfaceProjector.apply`, and `get_hcp_labels(hemi="both")` offsets right vertices by `expected_size`).
- Values: predicted BOLD, z-scored per vertex in training (paper preprocessing: z-score per session plus detrending, VERIFIED). So units are arbitrary standardized units. A value of 0 is the session mean, not "no activity".
- The prediction is for the **"average" subject** (`average_subjects=True` is forced in `from_pretrained`, VERIFIED).

### 2.2 Time resolution and segments
- `TR = 1 / neuro.frequency`, and `frequency` is 1 in `neuro_extractor` (VERIFIED, main.py and defaults.py). So **one row per second**. (The paper's training TR varies by dataset; the model outputs at 1 Hz.)
- `segments` is a list aligned 1:1 with `preds` rows (code raises if lengths differ). Each is a neuralset `Segment` with `.start`, `.stop`, `.ns_events`. The plotting utils read `segment.start`/`segment.stop` (VERIFIED, plotting/utils.py). The exact attribute semantics are UNVERIFIED because neuralset is not installed here. Use `segment.start` as the row's timeline time, and write a test on a clip with a known event (see 2.3).
- `remove_empty_segments=True` (default) **drops rows whose segment has no events**, e.g. a silent, black stretch. So row index is not the second. Always key by `segment.start`, never by index. Our track must interpolate or mark gaps (we should set `remove_empty_segments=False` via attribute to get a dense track, UNVERIFIED that this is safe).

### 2.3 The 5-second offset (important correction to Req 5A.6)
- README (VERIFIED): "They are offset by 5 seconds in the past, in order to compensate for the hemodynamic lag."
- Paper, section "Hemodynamic lag" (VERIFIED): "we offset the fMRI timeseries by 5 seconds relative to the stimuli, meaning that to predict a window [0,T] of fMRI, TRIBE takes as input a window [-5, T-5] of stimuli."
- Reading: `preds[i]` at timeline time `t_i` is the predicted BOLD at `t_i`, driven by stimulus in about `[t_i - 5, ...]`. The model has **already compensated** for the lag internally. Nothing in the repo shifts the output further.
- The demo notebook plots each prediction beside the stimulus frame at the same `segment.start`, so the library convention is "no further shift needed for alignment with the segment time".
- Consequence for Req 5A.6 ("shift predictions by the 5-second hemodynamic offset ... so values align with stimulus time"): to say "what the viewer's brain does in response to second *s* of video", the response *peaks* around `t = s + 5`, so the response to second *s* sits in row `s + ~5`. To attribute a brain-response sample to the stimulus that caused it, shift the series **earlier** by about 5 s (`stimulus_time = t_i - 5`). Do not double-shift if `segment.start` already has the offset applied. Which one `segment.start` uses is UNVERIFIED. **Action: validate empirically with a clip that has a hard visual onset** (e.g. black frames, then a bright flash at t=10 s) and check which row peaks. Record the finding in the design and fix the requirement text. The wording "shift by the offset TRIBE applies" should become "map response time to stimulus time with a configurable lag, default 5 s, verified by the calibration clip".

## 3. Reducing 20,484 vertices to a per-second scalar

### 3.1 What the repo gives us
- HCP-MMP1 (Glasser 360-area) atlas helpers: `get_hcp_labels`, `get_hcp_vertex_labels`, `get_hcp_roi_indices(rois, hemi, mesh)` (supports wildcard like `"V*"`), `summarize_by_roi`, `get_topk_rois` in `tribev2/utils.py` (VERIFIED, lines ~214-318). **Not in `utils_fmri.py`**: that file only has the fsaverage projector and template-space enum. No Destrieux. Atlas downloads on demand via `mne.datasets.fetch_hcp_mmp_parcellation` (needs `mne`, network, and accepting HCP terms through `accept=True`).
- The paper maps functional regions to Glasser labels: FFA=FFC, EBA=V4t, PPA=PH, VWFA, A5, area 45, STS=STSv, TPJ=PGi, MTG=TE1a (VERIFIED, methods text). It also uses NeuroSynth maps ("primary auditory", "language", "motion", "default network", "visual") to name ICA components (VERIFIED).
- Community code uses the Yeo 7-network atlas (`shi3z/auto-excitement`: 7 Yeo networks, 4 "brain state" axes: Excitement, Valence, Cognitive Load, Novelty). These axes are the author's invention (VERIFIED README, definitions UNVERIFIED and not validated).

### 3.2 Candidate reductions
All operate on `preds` after keying by `segment.start`, z-scoring each vertex across the video so that short clips and long clips are comparable.

**A. Global response energy (mean absolute activation).** `E[t] = mean_v |z[t, v]|` or the RMS across vertices. Cheap, no atlas. Measures "how much is the predicted cortex deviating from its baseline here". Confounded: loud, fast-cut, high-motion content raises it regardless of interest.

**B. Novelty / temporal derivative.** `N[t] = ||z[t] - z[t-1]||` over vertices, or `1 - cos(z[t], z[t-1])`. Captures change and surprise, which is closer to "pattern interrupt". It is a distinct notion from sustained engagement. Noisy at 1 Hz, so smooth with a 3 s window.

**C. ROI-weighted network sum.** Parcellate with HCP-MMP1 to 360 areas (or group into visual, auditory, language, default-mode/social, attention). Define `S[t] = sum_r w_r * mean_{v in r} z[t, v]`. Weights chosen a priori (equal for sensory/language/attention networks), never fitted on our own sparse data. Most interpretable for the Studio ("visual cortex up, language network up"), most degrees of freedom.

Recommended default for MVP: report **A and B as two separate tracks plus ROI network means as an explanation layer (C)**. Composite hook score weights them low until validated.

### 3.3 Evidence vs speculation
**Supported by literature (neural engagement research, real fMRI/EEG, not TRIBE):**
- Inter-subject correlation (ISC) of cortical activity during natural movie viewing is a stable, reproducible measure of stimulus-driven processing (Hasson et al., Science 2004, PubMed 15016991, VERIFIED exists). Methods guidance in Nastase et al. 2019, SCAN (PMID 31099394, VERIFIED exists).
- EEG ISC predicted audience preferences for ads: Dmochowski et al., Nat Commun 2014 (PMID 25072833, VERIFIED title). It reports reliability of neural responses across viewers predicted Super Bowl ad ratings and Twitter activity (content of abstract from memory, UNVERIFIED).
- A small-sample "neural focus group" predicted population-level message effects: Falk et al., Psychol Sci 2012 (PMID 22510393, VERIFIED title). Medial prefrontal activity in 30 people predicted population call volume to a quitline (detail from memory, UNVERIFIED).
- Synchronization tracks engagement with a narrative: Ohad & Yeshurun, NeuroImage 2023 (PMID 37269956, VERIFIED title). Effective health-message videos produced shared processing: Imhof et al., SCAN 2017 (PMID 28402568, VERIFIED title).
- Others recalled but not verified in this session: Berns & Moore 2012 (nucleus accumbens vs song sales), Venkatraman et al. 2015 (J Marketing Res, ventral striatum best predicts ad-elasticity), Barnett & Cerf 2017 (neural similarity predicts movie recall and sales). UNVERIFIED, check before citing.
- **Key point from this literature:** the validated quantity is *similarity across viewers* (ISC) or specific reward/mPFC regions, measured on **real brains**. TRIBE v2's average-subject output is by construction the group-average response, so cross-viewer reliability is not defined for it. Candidate reductions A, B, C are not ISC.

**Supported by TRIBE paper (VERIFIED):**
- Zero-shot predictions correlate with the group-average response of unseen subjects (R_group, speech and movie datasets), with first place in Algonauts 2025 (263 teams).
- It reproduces classic localizers: visual category regions, language contrasts, and peak response ~5 s after stimulus onset (section on in-silico experiments).
- The paper says nothing about engagement, attention, virality or retention (search of the HTML for "engag", "retention", "marketing" found no result hits tied to this claim; the matches were bibliographic).

**Speculative (no direct evidence):**
- Mean |activation| or any scalar of TRIBE output = "engagement". This is an interpretive leap from "predicted BOLD magnitude" to "viewer interest".
- Specific ROI sets (e.g. mPFC, ventral striatum) for "reward". The cortical-only fsaverage5 output does not include striatum (subcortical checkpoint is not released, issue #79 open, VERIFIED title).
- The Excitement/Valence/Novelty axes in community apps.
- Any weight between candidate A/B/C.

### 3.4 Is there evidence TRIBE v2 predicts retention?
**No.** Found:
- Official repo issue #70 "Scoring a video" asks exactly this ("How do we turn preds into a single meaningful score that tells us whether a video is engaging or not?"). No maintainer answer was visible (VERIFIED: the issue has no comments).
- Many community wrappers claim "engagement/virality" scores: `amirmushichge/tribeV2_ViralAnalyser` (210 stars), `techfreakworm/tribev2-brain-timeline`, `shi3z/auto-excitement`, `Prakhar-Bhartiya/meta-tribev2-social-media-content-signal`, `JzJoker/tribe-engagement-analysis`, `sabirzanoff/neurocreative` (VERIFIED they exist via GitHub search). The ones whose READMEs I read explicitly disclaim validation: "not validated neuroscientific or commercial measurements" (techfreakworm) and "not a guaranteed virality predictor" (ViralAnalyser). I found no retention-versus-score correlation study. Absence of evidence in a limited search (GitHub, arXiv, PubMed), not proof of absence.
- Commercial use is already happening in violation of the license (issue #48 reports AskKairo; several issues ask Meta for commercial licenses: #25, #45, #49, #66, #82). No visible answer from Meta.

Conclusion for the Studio: label it as "predicted brain-response proxy" (matches Req 5A.11), keep its weight in hook scoring small by default, and design a way to learn the weight (see section 6.3).

## 4. License analysis (facts, not legal advice)

- Code and weights: **CC BY-NC 4.0** (README, HF card tags `license:cc-by-nc-4.0`, Meta blog: "under a CC BY-NC license", all VERIFIED). NonCommercial means "not primarily intended for or directed towards commercial advantage or monetary compensation" (CC BY-NC 4.0 legal code, Section 1(i), as quoted in issue #48).
- Backbones: V-JEPA2 Apache-2.0, DINOv2 Apache-2.0, w2v-bert-2.0 MIT (HF tags, VERIFIED). **Llama 3.2 Community License** (VERIFIED text): commercial use allowed below 700 M monthly active users, requires "Built with Llama" attribution and a copy of the agreement if you redistribute, and an Acceptable Use Policy. Llama weights cannot be bundled in our repo without those terms, and access is gated per user.
- Outputs: the CC license text covers the model, and says nothing explicit about outputs in the sources I read. Req 5A.12 says "outputs are for non-commercial use". That is a conservative reading and I could not verify that CC BY-NC binds model outputs (UNVERIFIED). Keep the notice anyway.
- **Hackathon open-source demo:** non-commercial research/demo use is within scope. Do not vendor weights or code into our repo; document the install as the user's opt-in, with the user downloading weights themselves under the licenses. Our own code can stay MIT/Apache because we only call it through a separate process (a derivative-work question is still UNVERIFIED, so keep the TRIBE import out of the main package and keep our worker in a separate optional package). Prize money or paid demos could be seen as commercial advantage; ask the organizers if unsure.
- **Later commercial product:** TRIBE v2 cannot be used in a paid or monetized feature (SaaS, subscriptions, ads-supported) without a separate license from Meta. At least five public issues ask Meta and received no visible answer, so assume it may not be available. Plan the commercial build so that `neural_engagement` is a pluggable signal, off by default, and the product remains complete without it. Replace it with an own model trained on our own retention data (section 6.3) if the signal proves useful.

## 5. Integration design

### 5.1 Isolation: separate venv plus subprocess worker (recommended)
Options considered:
| Option | Verdict |
|---|---|
| `uv` extra in `mcp-media`'s pyproject (`poltergeist-media[tribe]`) | Rejected: `numpy==2.2.6`, `torch<2.7`, `exca`, `neuralset` pins constrain the whole lock file and one bad resolve breaks the default install. |
| Dependency group in the same venv | Same problem. |
| **Separate package `poltergeist-tribe-worker` with its own venv, run as a subprocess** | **Chosen.** Resolves independently, can crash, OOM or be killed without taking down the MCP server, and keeps the license boundary clean. |

Layout:
- `tools/tribe-worker/` with its own `pyproject.toml` (python 3.11/3.12, deps above plus `mne`, `exca<=0.5.25`), created on demand by a `poltergeist tribe install` command: `uv venv .venv-tribe && uv pip install ...` into the Studio data directory.
- The MCP server never imports `torch` or `tribev2`. It checks only: config flag `tribe.enabled`, the venv python exists, `HF_TOKEN` set, and a cheap `--check` call to the worker (`python -m worker --check` returns JSON: versions, device, whether Llama is accessible).
- Config key `tribe.enabled` default **false**, never auto-enabled (matches the stated decision "Opt-in only. It is never enabled automatically, even when a GPU is detected").

### 5.2 Worker protocol
- Invocation: `<venv>/bin/python -m poltergeist_tribe_worker analyze --video X --chunk-seconds 45 --out DIR --device auto`.
- **stdout carries only JSON Lines events** (`{"type":"progress","chunk":3,"of":12,"pct":25}` and a final `{"type":"result","path":...}`). Everything else (tqdm, logging, warnings from neuralset/exca/whisperx) goes to stderr or a log file. At worker start: save the real stdout fd, redirect `sys.stdout` to `sys.stderr`, and write protocol lines only to the saved fd, because `tribev2` configures its own `StreamHandler` and `tqdm` writes to stderr by default but third-party code can `print`. Set `TQDM_DISABLE=1` unless piping progress.
- Parent side (MCP server): read the worker's stdout asynchronously and forward as MCP `notifications/progress` at least every 10 s (Req 5A.8). If no chunk finishes within 10 s (a chunk can take a minute), emit a heartbeat with elapsed time from a timer, so the 10 s rule holds regardless of worker speed. The MCP server's own stdout must remain pure JSON-RPC: never inherit the worker's stdout.
- Cancellation: on MCP `notifications/cancelled`, send SIGTERM to the worker process group (WhisperX runs under `uvx` as a grandchild), wait, then SIGKILL, then delete partial cache (Req 5A.13).
- The worker runs one video at a time with a file lock, because loading the models takes several GB.

### 5.3 Chunking and stitching
- Split with `ffmpeg -f segment` into <=45 s files (below TRIBE's 60 s chunk threshold, avoiding issue #29's offset bug). Run `get_events_dataframe` plus `predict` per chunk, then add the chunk's start to each `segment.start`. Context at the chunk boundary is lost. With non-overlapping windows the first ~5 s of each chunk lack lag-compensating stimulus history. Drop or down-weight the first 5 s after each boundary, or overlap chunks by 5 s and discard the overlap (cost: +11%). Make `chunk_seconds` and `overlap_seconds` config values.
- Store the per-second reduced tracks, not the 20484-wide matrix, as the primary result. Optionally keep the raw `preds` as float16 `.npy` (20484 x 2 B = 41 kB per second, ~2.5 MB/min) to allow re-reduction later (Req 5A.14 weights change without recompute).

### 5.4 Caching (Req 5A.8, 5A.14)
- Key = `sha256(file bytes)` plus `tribe_version` (git commit of tribev2 and checkpoint revision) plus chunk params plus reduction version. Directory `cache/signals/<hash>/tribe/<params-hash>/`.
- Write to `*.partial`, rename on success; delete partial on cancel/fail.
- Use a separate directory for the worker's `exca` feature cache so we can purge GBs without losing our tracks.

### 5.5 Warning, skip, and degradation
- Before starting (Req 5A.9): call worker `--check`. Without CUDA, return an estimate and require explicit confirmation by the Agent/user. Estimate formula: `video_seconds * k`, with `k` measured by a one-chunk benchmark on first use (do not hard-code; reference figure 12x real-time at FP32 on GB10). Offer a "skip" result that yields `unavailable_signals: [{"signal":"neural_engagement","reason":"skipped_by_user"}]`.
- Failure reasons to map to `unavailable_signals` (Req 5A.7): `not_installed`, `disabled`, `llama_gated`, `no_hf_token`, `uv_missing` (needed by WhisperX subprocess), `no_cuda` (when the user declined CPU), `oom`, `timeout`, `worker_crashed`, `transcription_failed`. The rest of signal analysis must complete and return normally, with hook scoring renormalizing weights.
- Offer "fast mode" (video+audio only, no WhisperX/Llama) as a second tier, which removes the gated model and the `uvx` dependency. Its accuracy is untested (UNVERIFIED), so label it in the result (`mode: "video_audio_only"`).
- Languages: `ExtractWordsFromAudio` supports english, french, spanish, dutch, chinese only, default `english` (VERIFIED). For other languages, fall back to fast mode.

## 6. Cheaper complementary signals

Req 5A already computes loudness, speech rate, pause density, scene-change density, face presence. Evidence for each as a **retention predictor** is thinner than the folk wisdom. What I could verify:

### 6.1 Verified evidence
- Engagement (watch time) is measurable and predictable from metadata: Wu et al., "Beyond Views", ICWSM 2018, arXiv 1709.02541 (VERIFIED): 5.3 M YouTube videos, relative engagement is stable over time and R^2 = 0.77 from context, topics and channel. Implication: **channel, topic and duration explain more than moment-level signals**. Content-based moment scoring is the harder problem.
- Shorter videos engage more; informal talking-head and tablet-drawing styles outperform polished lectures: Guo, Kim, Rubin, "How video production affects student engagement", ACM L@S 2014 (VERIFIED abstract, 6.9 M edX sessions). Educational context, not short-form social.
- Neural ISC literature in section 3.3 (real brains, not our signals).

### 6.2 Common practice, not verified here
The following are widely repeated by creators and platforms but I did not locate peer-reviewed or platform-published numbers in this session. Treat as heuristics and mark them as such in the Studio:
- First-3-seconds hook: front-loaded payoff, a question, a bold claim, or motion at t=0. (Platform guidance exists on YouTube/TikTok creator pages, not checked.)
- Pattern interrupts: a visual/audio change every 2-4 s via scene-cut density, zoom, B-roll. Already covered by scene-change density.
- Curiosity-gap phrases ("here's why", "you won't believe", questions in the first sentence) from the Transcript. Cheap to compute with a phrase list or LLM judge.
- Speech rate within a moderate band, low pause density, and loudness variation as an arousal proxy. Existing tracks.
- Voice arousal (pitch variance, energy) could be computed with librosa/openSMILE (not evaluated).

### 6.3 How to turn heuristics into evidence
Use the user's own data. The Studio publishes clips (Req 11), so YouTube Analytics' audience retention curve and average view duration are available for uploaded Shorts via the YouTube Analytics API (UNVERIFIED endpoint details). Store per-clip signal summaries next to the retention outcome, and after ~30-50 clips fit a simple regularized model (ridge) for the weights, with TRIBE's tracks as one candidate feature. This is the only route that can both validate TRIBE and justify a commercial replacement. Out of scope for the hackathon MVP, but design the schema to log features per clip now.

## 7. Evidence vs speculation (summary table)
| Claim | Status |
|---|---|
| TRIBE v2 outputs `(n, 20484)` fsaverage5 BOLD predictions at 1 s | VERIFIED (code, notebook) |
| Preds correlate with group-average fMRI of unseen subjects | VERIFIED (paper) |
| 5 s lag is built into the model | VERIFIED (paper, README). Which direction to shift for stimulus alignment: UNVERIFIED, needs calibration clip |
| Scalar from preds measures "engagement" | SPECULATIVE |
| Mean |activation| / novelty / ROI-weighted sum predict retention | SPECULATIVE, no study found |
| ISC across real viewers predicts audience preference | Literature support (Dmochowski 2014, Falk 2012), but not applicable to average-subject model output |
| Heuristics (hook 3 s, cuts, questions) predict retention | Folk wisdom, not verified here. Context effects dominate (Wu 2018) |
| Runs on Apple Silicon MPS | NOT SUPPORTED by code. CPU only with patches |
| Commercial use possible | Requires Meta license; none published |

## 8. Decisions to carry into design.md

1. TRIBE v2 runs in a **separate venv as a subprocess worker** (`poltergeist-tribe-worker`), installed by an explicit user command. `mcp-media` never imports torch/tribev2.
2. Config `tribe.enabled=false` by default. The Studio shows the CC BY-NC 4.0 notice and the Llama gating instructions wherever it is enabled.
3. Worker contract: JSON Lines on stdout only, all other output to stderr/log. MCP server forwards progress at least every 10 s with timer-based heartbeats. Cancellation kills the whole process group and removes `*.partial`.
4. Chunk input into fixed <=45 s files (never trigger TRIBE's 60 s multi-chunk path, which has an open timestamp bug, issue #29), with a configurable 5 s overlap that is discarded.
5. Key all results by `segment.start`, not by row index (`remove_empty_segments` drops rows). Emit a dense 1 Hz track with gaps marked.
6. **Amend Req 5A.6**: replace "shift predictions by the 5-second offset TRIBE applies" with a configurable `lag_seconds` (default 5) applied from response time to stimulus time, validated by a built-in calibration clip before release. Document the applied shift in the result.
7. Emit three tracks under `neural_engagement`: `energy` (RMS of z-scored vertices), `novelty` (1 - cosine to previous second, 3 s smoothed), and `networks` (HCP-MMP1 or Yeo means for visual, auditory, language, default, attention) as an explanation layer. The headline `Neural_Engagement_Track` = `energy`. All z-scored per video. Store the reduction version in the cache key.
8. Cache by `sha256(file) + tribe commit + checkpoint revision + chunk params + reduction version`. Keep optional float16 raw preds so re-reduction needs no recompute.
9. Failure and absence map to `unavailable_signals` with a specific reason code (list in 5.5). Hook scoring renormalizes weights when it is absent.
10. Default hook-score weight for `neural_engagement` stays low and is labeled "predicted brain-response proxy, not audience retention" (matches 5A.11). Do not claim validation.
11. Offer a "video+audio only" fast tier (no Llama, no WhisperX) as a documented, unvalidated fallback. English/French/Spanish/Dutch/Chinese only for the full tier.
12. Log per-clip signal summaries and post-publish retention (YouTube Analytics) from the start, so weights can be learned and TRIBE's value tested later.
13. Treat CPU runs as a slow path with a mandatory time warning and benchmark-based estimate. State plainly that Apple Silicon MPS is unsupported and CPU requires patches to the upstream config/WhisperX compute type.
14. Commercial path: TRIBE stays pluggable and off by default. The product must be fully functional without it. Do not ship or vendor weights.
15. Open items to verify before build: (a) `segment.start` semantics via the calibration clip, (b) whether the released `config.yaml` pins CUDA and whether issue #76's fix is upstream, (c) actual per-minute cost on target hardware, (d) accuracy of fast mode, (e) citations marked UNVERIFIED in section 3.3.

## Sources
- Repo: https://github.com/facebookresearch/tribev2 (README, pyproject.toml, `tribev2/demo_utils.py`, `tribev2/eventstransforms.py`, `tribev2/utils.py`, `tribev2/utils_fmri.py`, `tribev2/grids/defaults.py`, `tribe_demo.ipynb`)
- Issues: #25, #28, #29, #45, #48, #49, #58, #59, #65, #66, #67, #69, #70, #72, #76, #79, #81, #82 at https://github.com/facebookresearch/tribev2/issues
- HF model card: https://huggingface.co/facebook/tribev2 ; Llama: https://huggingface.co/meta-llama/Llama-3.2-3B ; https://huggingface.co/facebook/vjepa2-vitg-fpc64-256 ; https://huggingface.co/facebook/w2v-bert-2.0 ; https://huggingface.co/facebook/dinov2-large
- Blog: https://ai.meta.com/blog/tribe-v2-brain-predictive-foundation-model/
- Paper (exists, submitted 5 May 2026, q-bio.NC): https://arxiv.org/abs/2605.04326 ; HTML https://arxiv.org/html/2605.04326v1
- Community: https://github.com/chrisvoncsefalvay/raramuri ; https://github.com/techfreakworm/tribev2-brain-timeline ; https://github.com/shi3z/auto-excitement ; https://github.com/amirmushichge/tribeV2_ViralAnalyser
- Literature: PubMed 15016991 (Hasson 2004), 25072833 (Dmochowski 2014), 22510393 (Falk 2012), 31099394 (Nastase 2019), 37269956 (Ohad 2023), 28402568 (Imhof 2017); https://arxiv.org/abs/1709.02541 (Wu 2018); https://dl.acm.org/doi/10.1145/2556325.2566239 (Guo 2014)
