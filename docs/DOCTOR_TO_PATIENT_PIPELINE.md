# Pipeline B — Doctor-to-Patient Multilingual Speech, Translation & Sign Avatar

## 1. Live Pipeline Flow
1. **Doctor Voice / Text Input (`DoctorSpeechPanel.tsx`, `backend/app/routers/speech.py`)**:
   - Live browser speech recognition (`SpeechRecognition` / `webkitSpeechRecognition`) or editable clinical instruction textarea.
   - Server Speech-to-Text endpoint `POST /api/speech/transcribe` defaults to local offline **`openai/whisper-tiny`** (`backend/app/services/local_speech.py`, `37,760,640` params, MIT license, `653.9 ms` cold CPU load, `471.5 ms` CPU inference via `scipy.io.wavfile` / `resample_poly` to 16kHz mono float32 — no OpenAI API key required), with OpenAI Whisper API option if `OPENAI_API_KEY` is provided.
2. **Clinical Normalization & Multilingual Translation (`backend/app/services/speech_translation.py`)**:
   - Translates the doctor's verified English/source clinical instruction into the patient's `preferred_language` (`en`, `hi`, `mr`, `ta`, `te`, `bn`, `gu`, `kn`, `ml`, `pa`, `ur`) via `deep_translator` (`MyMemoryTranslator`) or optional `libretranslate` URL.
   - Preserves doctor's original message text alongside the translated caption in `clinical_messages` & `message_translations`.
3. **Patient Readable Captions & Neural Audio Playback (`POST /api/speech/tts`, `ConsultationShellPage.tsx`)**:
   - Patient view displays both the translated caption and original clinical instruction.
   - Microsoft `edge-tts` generates downloadable/playable neural speech audio, with Web Speech API `speechSynthesis` fallback when offline.
4. **Validated 3D Sign Avatar Viewport (`backend/app/services/avatar_service.py`, `SignAvatarPanel.tsx`, `Isl3DAvatarCanvas.tsx`)**:
   - Uses `normalize_clinical_text_for_isl()` to segment clinical instructions into clean semantic clauses without splitting dosages or negations.
   - Checks `SIGN_ASSETS_DIR/manifest.json` (`backend/data/sign_assets/`) for verified GLTF/GLB or human-extracted 3D skeletal motion sequences (`requires verified_source`).
   - Because local `INCLUDE` video archives (`45.5 GB` across 35 Zenodo zip files) are not bundled and `clinical_vocabulary_manifest.json` is `"awaiting_clinical_annotation_curation"`, the service honestly reports `supported: false`, `coverage: "unsupported"`, and `fallback_mode: "captions_and_audio"`, rendering an interactive Three.js standby skeletal viewport plus readable captions and audio instead of generating unverified synthetic hand gestures.
