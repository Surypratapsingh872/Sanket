# MED-04 Doctor-to-Patient Text-to-ISL & 3D Avatar Pipeline Audit

**Audit Date**: 2026-12-18  
**Core Files**: `backend/app/services/avatar_service.py`, `backend/app/routers/speech.py`, `src/components/consultation/SignAvatarPanel.tsx`

---

## 1. Capability Inspection Findings
1. **Model Separation**: The installed `ISLiM_full_posestitch_pre_processed.pt` (`FullFrameVisualEncoder` + `t5-small`) is strictly **Visual Pose-to-Text**. It has no reverse text-to-pose decoder head and cannot synthesize sign animations.
2. **Existing Registry (`backend/app/services/avatar_service.py`)**:
   - Inspects `SIGN_ASSETS_DIR/manifest.json` (`backend/data/sign_assets/manifest.json`).
   - Currently `validated_sign_count = 0` (`backend/data/sign_assets/` does not exist in the repository; `public/` contains zero `.glb` or `.gltf` avatar meshes).
3. **Safety Constraint**:
   - Fabricated hand movements or random procedural waves **must never** be presented to deaf patients as authentic Indian Sign Language medical guidance.
   - Until expert-validated ISL Blender `.glb` / skeletal keyframe sequences are added to `SIGN_ASSETS_DIR/manifest.json`, unsupported clinical phrases clearly report `supported: false` and fall back to verified translated captions + multilingual TTS audio.

## 2. Target 3D Integration Architecture Being Built
- **Frontend**: `Three.js` WebGL 3D upper-body skeletal avatar canvas (`src/components/consultation/Isl3DAvatarCanvas.tsx`) supporting:
  - External `.glb`/`.gltf` humanoids via `GLTFLoader` when configured by a verified manifest (`rig_url`).
  - Articulated 3D humanoid bone/joint rendering (head, neck, spine, left/right shoulder/elbow/wrist + 21-point hand joints) driven exclusively by validated multi-segment `(frames, keypoints, 3)` motion data from `/api/avatar/lookup` with Play/Pause/Replay, synchronized caption highlighting, and explicit idle standby on unsupported sentences.
- **Backend**: Clinical text normalization -> ISL gloss phrase tokenization & segment lookup against `manifest.json`, reporting exact per-segment coverage (`partial` vs `supported` vs `unsupported`).
