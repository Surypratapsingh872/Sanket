# MED-04 AI Model Integration (MediaPipe + Pretrained ISLiM + Speech/Avatar)

## 1. Pretrained ISLiM Model & Checkpoint Verification
- **Source Architecture**: Official `ahmedshoaib/ISLiM` visual encoder (`FullFrameVisualEncoder` + `ISLiMEncoderWrapper`) paired with `T5ForConditionalGeneration` (`t5_config.json`, vocab size 32128, `d_model=512`, 6 encoder/decoder layers, 8 heads).
- **Checkpoint Loaded**: `ISLiM_full_posestitch_pre_processed.pt` (~899.97 MB, training epoch `103`, `val PS-B4=6.19`, `ROUGE-L=19.76`), loaded once into singleton memory (`backend/app/isl_service.py`) via `load_state_dict(..., strict=True)` (`missing=[]`, `unexpected=[]`).
- **Tokenizer**: `T5TokenizerFast.from_pretrained("t5-small")`.

## 2. Verified 94-Landmark Preprocessing Adapter (`backend/app/isl_adapter.py`)
Raw MediaPipe Holistic outputs cannot be fed directly into ISLiM. The adapter constructs `(T, 94, 4)` float32 sequences matching `extract_keypoints.py` and `src/data/dataset.py`:
- Indices `0..5`: 6 upper-body Pose landmarks `[11, 12, 13, 14, 23, 24]` (`[x, y, z, visibility]`)
- Indices `6..26`: 21 Left Hand landmarks (`[x, y, z, 1.0]`)
- Indices `27..47`: 21 Right Hand landmarks (`[x, y, z, 1.0]`)
- Indices `48..67`: 20 Face Lip landmarks
- Indices `68..83`: 16 Face Eye landmarks
- Indices `84..93`: 10 Face Eyebrow landmarks (`1.0 if z > -0.5 else 0.5`)
- **Gap Interpolation**: Linear interpolation across gaps `<= 5` frames where visibility `> 0.5` with edge boundary holding.
- **Global Sequence Normalization**: Separate `(arr - min) / (max - min)` on `X`, `Y`, and `Z`; uniform sampling via `torch.linspace` when `T > 128` or right zero-padding to `128` frames -> final tensor `(1, 4, 94, 128)`.

## 3. Inference Lifecycle & Safety Semantics
`ISLiMService` distinguishes real states cleanly:
- `model_not_loaded`: checkpoint absent or failed to load.
- `insufficient_frames`: fewer than `ISL_MIN_FRAMES_FOR_INFERENCE` frames buffered (default `16`).
- `no_sign_detected`: insufficient hand visibility in buffered frames.
- `low_confidence`: length-normalized sequence score `sequences_scores` below `ISL_MIN_AVG_LOGPROB` or degenerate repetition.
- `predicted`: valid draft phrase emitted with explicit uncertainty notice; **patient must confirm or edit before clinical persistence**.
- **Important Clinical & Domain Scope Note**: Pretrained ISLiM was trained on the iSign general-domain ISL dataset, not clinical medical sign transcripts; therefore all predictions are treated strictly as editable drafts requiring patient verification.

## 4. Speech-to-Text, Translation, TTS & Sign Avatar
- **STT**: Browser live Web Speech API (`SpeechRecognition`) on client when supported, or configurable cloud Whisper endpoint (`STT_PROVIDER=openai_whisper` + `OPENAI_API_KEY`). No fake real-time transcription when unavailable.
- **Translation**: Modular backend (`deep_translator`, `libretranslate`, `openai`, or `none`) returning explicit `unavailable` state on misconfiguration instead of dictionary lookup fallbacks.
- **TTS**: Server-generated MP3 synthesis using `edge-tts` Indian neural voices (`en-IN`, `hi-IN`, `mr-IN`, `ta-IN`, `te-IN`, `bn-IN`, `gu-IN`, `kn-IN`, `ml-IN`, `pa-IN`, `ur-PK`), controlled strictly via Play/Pause/Replay/Stop buttons.
- **Sign Avatar (`backend/app/services/avatar_service.py`)**: Reads validated keyframe JSON manifests from `SIGN_ASSETS_DIR` (`backend/data/sign_assets/`). Because no licensed medical ISL mocap animation pack is bundled in this repository, unsupported phrases explicitly activate the honest `captions_and_audio` fallback instead of synthetic waving animations.
