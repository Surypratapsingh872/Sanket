# Pipeline A — Patient-to-Doctor Continuous ISL Recognition

## 1. Live Pipeline Flow
1. **Webcam Capture (`PatientIslComposer.tsx`)**: Patient explicitly toggles `Start ISL Recognition`. Canvas captures frames at `480x360` JPEG (`0.7` quality) over `WS /ws/isl/{consultation_id}?model_provider={islim|isign|dual}` completely decoupled from the WebRTC media `MediaStream`.
2. **CPU MediaPipe Holistic Extraction (`backend/app/landmark_extractor.py`)**: Extracts 33 body pose, 21 left-hand, 21 right-hand, and 468 face landmarks via serialized single-worker CPU execution (`model_complexity=0`, `static_image_mode=False`) with smart hands fallback.
3. **Engine Routing (`backend/app/isl_service.py`, `backend/app/isign_service.py`, `backend/app/routers/isl.py`)**:
   - **Primary Route (`islim`)**: `isl_adapter.py` converts holistic landmarks to the verified `(94, 4)` keypoint format (`6` pose + `21` L hand + `21` R hand + `20` lips + `16` eyes + `10` eyebrows), interpolates short missing gaps (`max_gap=5`), normalizes spatially inside `[0,1]`, and runs `FullFrameVisualEncoder` + `T5ForConditionalGeneration` (`74,976,697` params, Epoch 103).
   - **Complementary Route (`isign`)**: `isign_service.py` converts frames to `(T, 300)` (`33 pose + 21 L + 21 R` × `4`), applies per-feature `z-score` normalization, appends frame-wise velocity `v[t] = x[t] - x[t-1]` -> `(T, 600)`, and runs `manavdhamecha77/iSign-t5-pose-to-text` (`t5-small-motion`: `PoseEncoder` + fine-tuned `T5`, `60,792,064` params, CPU beam=4 inference measured at `350.0 ms`).
   - **Comparison Mode (`dual`)**: Evaluates ISLiM primary alongside `iSign` alternate candidates (`alternate_predictions[]`) without altering clinical safety rules.
4. **Continuous Segmentation & Clinical Guardrails**:
   - `_SessionBuffer` tracks hand motion energy and pause streaks (`pause_segmentation`, `window_stride`, `manual_flush`).
   - `_extract_gloss_and_safety()` extracts gloss tokens plus explicit flags for negations (`not`, `no`, `never`, etc.), severity, and duration.
   - Live WS previews carry `is_confirmed=False`; nothing persists clinically or commits to the doctor's official transcript until the patient edits/confirms (`Confirm & Send to Doctor`).
5. **Doctor Live View**: Doctor receives real-time confirmed patient messages + translated captions + negation badges over WebSocket (`clinical.message`) and can refine clinical notes.
