# MED-04 ISL-IAM / ISLiM Model Integration Audit

**Audit Date**: 2026-12-18  
**Inspected Config & Code**: `backend/app/config.py`, `backend/app/isl_service.py`, `backend/app/isl_adapter.py`, `C:\Users\HP\Downloads\ISLiM_full_posestitch_pre_processed.pt`, `C:\Users\HP\Downloads\t5_config.json`, `C:\Users\HP\.cache\huggingface\hub\models--t5-small`

---

## 1. Exact Model & Checkpoint Verification (Honesty Check)

| Property | Specification Requested | Verified Existing Repository Asset |
| :--- | :--- | :--- |
| **Hugging Face Repository ID** | Specified as "Hugging Face ISL-IAM pretrained model (270M)" | **NOT FOUND / UNCONFIGURED** in `.env`, `.env.example`, source code, docs, or `C:\Users\HP\.cache\huggingface\hub` (`models--t5-small`, `models--BAAI--bge-small-en-v1.5`, `models--deepset--roberta-base-squad2`, `models--sentence-transformers--all-MiniLM-L6-v2` only). |
| **Actual Installed Checkpoint** | — | `C:\Users\HP\Downloads\ISLiM_full_posestitch_pre_processed.pt` (`899,966,348` bytes, `epoch: 103`), paired with `C:\Users\HP\Downloads\t5_config.json` (`vocab_size=32128, d_model=512, num_layers=6, num_decoder_layers=6, num_heads=8, d_ff=2048, max_target_len=128`). |
| **Verified Exact Parameter Count** | `270M` requested | **`74,976,697` (~75.0M) parameters** (`14,470,073` in `ISLiMEncoderWrapper`/`FullFrameVisualEncoder` + `60,506,624` in `T5ForConditionalGeneration`). |
| **Checkpoint Keys & Recorded Validation** | — | Keys: `['epoch', 'model_state_dict', 'optimizer_state_dict', 'val_results']`. Recorded checkpoint `val_results`: `val_loss=3.1433, sent_bleu_avg=7.71, sent_bleu_p50=4.06, ps_b1=22.54, rouge_l=19.76, pred_len_avg=10.8, ref_len_avg=11.3`. Because of moderate checkpoint accuracy, patient confirmation & clinician verification remain mandatory. |
| **Tokenizer** | — | HuggingFace `T5TokenizerFast.from_pretrained("t5-small")` (`32,128` vocabulary). |
| **Input Modality & Dimensions** | — | Pose+Hand+Face 94 keypoints × 4 (`x, y, z, visibility`), sequence resampled/padded to `(1, 4, 94, 128)`. |
| **Architecture & Tasks Supported** | — | **Sign-to-Text Only**: `FullFrameVisualEncoder` (`keypoint_proj(376->376)` -> `TemporalConv1D(376->256->256)` -> 4-layer `TransformerEncoder(d=512, 8h, GELU)` -> `output_proj(512)`) -> `T5ForConditionalGeneration.generate(...)`. Does **not** perform text-to-sign pose generation. |
| **Hardware Requirements** | — | Runs cleanly on CPU (`torch.device("cpu")`, `load_time_ms ~4.3s`) or GPU if CUDA PyTorch is provisioned. |
| **License Metadata** | — | Not embedded inside `.pt` checkpoint keys; `t5-small` base weights carry Apache-2.0 via HuggingFace. |

---

## 2. Decision Under Strict Model Rule
- **No silent substitution and no guessed Hugging Face ID**: `ISL-IAM 270M` repository reference is missing from the repository/environment and reported explicitly as a blocker in `docs/REMAINING_BLOCKERS.md`.
- The verified `75.0M` `ISLiM_full_posestitch_pre_processed.pt` (`epoch 103`, Transformer + `t5-small` decoder) checkpoint continues to power live sign-to-text recognition without fabrication.
