# SanketCare — Downloaded ISLiM Model Audit

**Audit Date:** 2026-12-19  
**Verified Against Actual Checkpoint Load (`strict=True`)**

## 1. Discovered Local Files
- **Primary Checkpoint:** `C:\Users\HP\Downloads\ISLiM_full_posestitch_pre_processed.pt` (`899,966,348` bytes, epoch `103`)
- **Duplicate Copy:** `C:\Users\HP\Downloads\ISLiM_full_posestitch_pre_processed (1).pt` (`899,966,348` bytes — identical file size; untouched)
- **Model Config:** `C:\Users\HP\Downloads\t5_config.json`
- **Additional Cached Pretrained Models (Hugging Face Hub):**
  - `manavdhamecha77/iSign-t5-pose-to-text` (`t5-small-motion`, `60,792,064` params, optional complementary provider via `ISL_MODEL_PROVIDER=isign|dual`)
  - `openai/whisper-tiny` (`37,760,640` params, MIT, offline PCM WAV ASR in `backend/app/services/local_speech.py`)
  - `sentence-transformers/all-MiniLM-L6-v2` + `deepset/roberta-base-squad2` (RAG retrieval/QA)
- **Not Present Locally:** Standalone extracted `ahmedshoaib/ISLiM` git repo folder or `backend/data/sign_assets/` validated reverse avatar motion archive.

## 2. Exact Checkpoint Metadata & Architecture
- **Checkpoint Keys:** `['epoch', 'model_state_dict', 'optimizer_state_dict', 'val_results']`
- **`state_dict` Tensors:** `208` (`124,326,331` total serialized tensor elements due to T5 weight tying across `shared` / `encoder.embed_tokens` / `decoder.embed_tokens` / `lm_head`; **`74,976,697` unique model parameters** after loading into `LoadedISLiM` in `backend/app/isl_service.py`: `14,471,099` `visual_encoder` + tied `T5ForConditionalGeneration`).
- **T5 Config (`t5_config.json`):** `vocab_size=32128`, `d_model=512`, `d_kv=64`, `num_layers=6`, `num_decoder_layers=6`, `num_heads=8`, `d_ff=2048`, `pad_token_id=0`, `eos_token_id=1`, `decoder_start_token_id=0`, `max_target_len=128`.
- **Tokenizer:** `T5TokenizerFast.from_pretrained("t5-small")`.
- **Architecture Verified (`strict=True` Load Passed):**
  1. Input adapter (`backend/app/isl_adapter.py`): MediaPipe Holistic landmarks → exact `(94, 4)` float32 representation (`6` pose indices `11,12,13,14,23,24` + `21` left hand + `21` right hand + `20` lips + `16` eyes + `10` eyebrows; `[x, y, z, visibility]`), gap interpolation (`max_gap=5`), per-axis global min-max normalization, temporal sampling/padding to `128`, transpose `(1, 4, 94, 128)`.
  2. `keypoint_proj`: `Linear(376 -> 376)`
  3. `temporal_convs`: 2 × `TemporalConv1D` (`376 -> 256 -> 256`, `kernel_size=5`, `BatchNorm1d`, `ReLU`, `Dropout`)
  4. `transformer_proj`: `Linear(256 -> 512)` + learned `pos_embedding(1, 1000, 512)` + 4-layer `nn.TransformerEncoder(d_model=512, nhead=8, ffn=2048, gelu, norm_first=True)` + `LayerNorm` + `output_proj(512 -> 512)`
  5. `T5ForConditionalGeneration` (`t5-small` encoder-decoder config).

## 3. Stored Validation Metrics (`checkpoint['val_results']`, Epoch 103)
- `val_loss`: `3.1433`
- `corpus_bleu`: `0.0` (checkpoint metadata field)
- `sent_bleu_avg`: `7.71` (`sent_bleu_p50`: `4.06`, `sent_bleu_zero`: `1277`, `sent_bleu_ge10`: `1227`)
- `ps_b1`: `22.54`, `ps_b2`: `13.25`, `ps_b3`: `8.8`, `ps_b4`: `6.19`
- `rouge_l`: `19.76`
- `pred_len_avg`: `10.8`, `ref_len_avg`: `11.3`

## 4. Test B Verification (Direct CPU Inference)
- **Strict load (`ensure_loaded()`):** `LOADED: True`, `ERR: None`, `load_time_ms: 3453.5 ms` on CPU.
- **Synthetic `(32, 94, 4)` keypoint sequence test:** `status: "predicted"`, `text: "unknown"`, `confidence_score: 0.5984`, `avg_logprob: -0.5135`, `inference_ms: 560.45 ms`.
- Real human ISL signing accuracy on clinical phrases requires a labeled ISL medical dataset and has **not** been evaluated in this environment.

## 5. Medical Vocabulary Adaptation & Honesty Limits
- `backend/data/manifests/clinical_vocabulary_manifest.json` currently has `status: "awaiting_clinical_annotation_curation"` with `reserved_labels: []` and `clinical_eval_isolation: true`.
- `backend/app/isl_service.py` extracts safety metadata (`negations`, `durations`, `severity`, `clinical_terms`) via `_extract_gloss_and_safety()` and marks every output `requires_confirmation: True`. It **never** silently overwrites predictions with medical terms.
- Fine-tuning for clinical vocabulary is **blocked** on the availability of a labeled, consented ISL medical dataset.
