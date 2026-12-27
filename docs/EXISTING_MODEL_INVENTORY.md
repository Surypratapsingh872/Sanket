# MED-04 Existing & Downloaded Model Inventory

All entries below reflect files and checkpoints directly verified on disk or via Python runtime inspection in `backend/.venv`.

## 1. Installed Sign Language Recognition / Translation Models

| Model | Location / Hugging Face ID | Framework / Format | Verified Parameters | Input Specification | Loading & Runtime Status |
| --- | --- | --- | --- | --- | --- |
| **ISLiM Visual-T5 (Epoch 103)** | `C:/Users/HP/Downloads/ISLiM_full_posestitch_pre_processed.pt` (`899,966,348` B) | PyTorch `FullFrameVisualEncoder` (`TemporalConv1D` + 4-layer Transformer) + `T5ForConditionalGeneration` (`t5-small`) | **`74,976,697`** (`14,470,073` visual encoder + `60,506,624` T5) | `(1, 4, 94, <=128)`: `6` pose + `21` L hand + `21` R hand + `20` lips + `16` eyes + `10` eyebrows (`X, Y, Z, conf`), centered-and-normalized | **Loaded & Verified** (`backend/app/isl_service.py`) |
| **iSign Pose-to-Text (`t5-small-motion`)** | `manavdhamecha77/iSign-t5-pose-to-text` (cached at `HF hub`) | PyTorch `PoseEncoder` (MLP `600 -> 256 -> 512`) + fine-tuned `T5ForConditionalGeneration` (`t5-small`) | **`60,792,064`** (`285,440` `PoseEncoder` + `60,506,624` T5) | `(1, <=128, 600)`: `POSE_LANDMARKS` (`33*4`) + `LEFT_HAND` (`21*4`) + `RIGHT_HAND` (`21*4`) z-score normalized + frame-wise velocity `v[t]=x[t]-x[t-1]` | **Downloaded & Verified** (`754.0 ms` load, `350.0 ms` CPU gen) |

## 2. Installed Speech, NLP, Translation, & Vision Models

| Component | Model / Package | Verified Parameters / Version | Purpose | Runtime Status |
| --- | --- | --- | --- | --- |
| **Landmark Extraction** | Google `mediapipe` Holistic + Hands fallback | CPU `model_complexity=0`, `static_image_mode=False`, `refine_face_landmarks=False` | Real-time extraction of 33 pose + 21L + 21R + 468 face landmarks | **Active & Verified** |
| **Offline Multilingual ASR** | `openai/whisper-tiny` (`151 MB` safetensors, cached via `transformers`) | **`37,760,640`** | Doctor voice-to-text transcription from uploaded WAV/WebAudio capture without OpenAI API keys | **Downloaded & Verified** (`653.9 ms` load, `471.5 ms` infer on 22.05kHz->16kHz speech WAV) |
| **RAG Embeddings** | `sentence-transformers/all-MiniLM-L6-v2` | `22.7M` | Clinical FAQ & telehealth guidance semantic retrieval | **Active** (`rag_service.py`) |
| **RAG Extractive QA** | `deepset/roberta-base-squad2` | `124.6M` | Grounded span extraction with score threshold gating | **Active** (`rag_service.py`) |
| **Multilingual Translation** | `deep_translator` (`MyMemoryTranslator`) | External REST client | English <-> Hindi/Tamil/Telugu/Bengali/Marathi/Gujarati/Kannada/Malayalam/Punjabi/Urdu | **Active** (`speech_translation.py`) |
| **Neural TTS** | Microsoft `edge-tts` + browser Web Speech fallback | Online neural TTS | Multilingual spoken audio synthesis for patients | **Active** (`speech_translation.py`) |

## 3. Dataset Manifests & Sign Avatar Assets
- `backend/data/manifests/include_50/include50_fetch_plan.json`: References Zenodo record `4010759` (`35` required archives totaling `45,507,815,445` bytes / `943` unique video paths; smallest archive `Adjectives_8of8.zip` is `834,989,744` bytes). Full archive corpus is not mirrored locally.
- `backend/data/manifests/clinical_vocabulary_manifest.json`: Explicit status `"awaiting_clinical_annotation_curation"`, preventing unverified synthetic labels from leaking into evaluation splits.
- `backend/data/sign_assets/`: Directory absent locally; `avatar_service.py` checks `SIGN_ASSETS_DIR/manifest.json` dynamically and returns structured `supported: false` (`fallback_mode: "captions_and_audio"`) instead of inventing unverified skeletal animations.
