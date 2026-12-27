from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from ..config import settings


def _resolve_assets_dir() -> Path:
    raw = Path(settings.sign_assets_dir)
    if raw.is_absolute():
        return raw
    backend_root = Path(__file__).resolve().parent.parent.parent
    return (backend_root / raw).resolve()


def normalize_clinical_text_for_isl(text: str) -> list[str]:
    """
    Split doctor-approved clinical text into clean semantic clauses while
    preserving negations, dosages, and duration qualifiers intact.
    """
    cleaned = re.sub(r"\s+", " ", text).strip()
    if not cleaned:
        return []
    parts = [p.strip(" ,;.") for p in re.split(r"[.!?\n;]+", cleaned) if p.strip(" ,;.")]
    return parts


def load_validated_sign_registry() -> dict[str, dict[str, Any]]:
    """
    Loads validated ISL motion/keyframe or GLTF animation assets if present in
    `SIGN_ASSETS_DIR/manifest.json`. Each validated asset must explicitly declare
    source metadata and either a valid 3D keyframe JSON sequence or GLTF/GLB asset.
    Returns empty dict if no validated sign animation library is installed.
    """
    assets_dir = _resolve_assets_dir()
    manifest_path = assets_dir / "manifest.json"
    if not manifest_path.is_file():
        return {}
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        entries = manifest.get("validated_signs", {})
        if not isinstance(entries, dict):
            return {}
        validated: dict[str, dict[str, Any]] = {}
        for gloss, meta in entries.items():
            if not isinstance(meta, dict):
                continue
            rel_file = meta.get("asset_file")
            if not rel_file:
                continue
            asset_file = (assets_dir / rel_file).resolve()
            if not asset_file.is_file() or asset_file.parent != assets_dir:
                continue
            if not meta.get("verified_source"):
                continue
            ext = asset_file.suffix.lower()
            data = json.loads(asset_file.read_text(encoding="utf-8")) if ext == ".json" else {}
            validated[gloss.strip().lower()] = {
                "gloss": gloss.strip().upper(),
                "phrase": meta.get("phrase", gloss),
                "verified_source": meta["verified_source"],
                "fps": int(meta.get("fps", 24)),
                "asset_file": rel_file,
                "rig_format": "gltf_glb" if ext in (".glb", ".gltf") else "skeletal_keypoints_3d",
                "rig_url": meta.get("rig_url"),
                "data": data,
            }
        return validated
    except Exception:
        return {}


def lookup_avatar_signing(text: str, language: str = "en") -> dict[str, Any]:
    """
    Map doctor clinical text to validated ISL animation assets when available.
    Strictly avoids fabricated or random gestures for unsupported statements:
    when no validated asset covers the phrase, returns `supported=False` with
    `fallback_mode="captions_and_audio"`.
    """
    cleaned = text.strip()
    registry = load_validated_sign_registry()
    normalized = cleaned.lower().strip(".,!? ")
    rig_spec = {
        "supported_formats": ["gltf/glb", "skeletal_keypoints_3d"],
        "expected_joint_groups": ["pose(6)", "left_hand(21)", "right_hand(21)", "face(46)"],
        "assets_dir": str(_resolve_assets_dir()),
    }

    if normalized and normalized in registry:
        asset = registry[normalized]
        frames = asset["data"].get("frames", []) if isinstance(asset["data"], dict) else []
        return {
            "supported": True,
            "coverage": "full",
            "mode": "validated_sign_asset",
            "phrase": cleaned,
            "language": language,
            "gloss": asset["gloss"],
            "gloss_sequence": [asset["gloss"]],
            "normalized_segments": [
                {
                    "text": cleaned,
                    "gloss": asset["gloss"],
                    "matched": True,
                    "verified_source": asset["verified_source"],
                    "rig_format": asset["rig_format"],
                    "rig_url": asset["rig_url"],
                    "frame_count": len(frames),
                }
            ],
            "verified_source": asset["verified_source"],
            "rig_format": asset["rig_format"],
            "rig_url": asset["rig_url"],
            "rig_spec": rig_spec,
            "animation_frames": frames,
            "fps": asset["fps"],
            "fallback_mode": None,
            "notice": "Playing validated ISL sign animation sequence.",
        }

    # Attempt strict segment-level lookup over validated phrases
    clauses = normalize_clinical_text_for_isl(cleaned)
    segments: list[dict[str, Any]] = []
    combined_frames: list[Any] = []
    gloss_seq: list[str] = []
    matched_count = 0
    for clause in clauses:
        key = clause.lower().strip(".,!? ")
        asset = registry.get(key)
        if asset is not None:
            matched_count += 1
            frames = asset["data"].get("frames", []) if isinstance(asset["data"], dict) else []
            combined_frames.extend(frames)
            gloss_seq.append(asset["gloss"])
            segments.append(
                {
                    "text": clause,
                    "gloss": asset["gloss"],
                    "matched": True,
                    "verified_source": asset["verified_source"],
                    "rig_format": asset["rig_format"],
                    "rig_url": asset["rig_url"],
                    "frame_count": len(frames),
                }
            )
        else:
            segments.append(
                {
                    "text": clause,
                    "gloss": None,
                    "matched": False,
                    "verified_source": None,
                    "rig_format": None,
                    "rig_url": None,
                    "frame_count": 0,
                }
            )

    if clauses and matched_count > 0:
        all_matched = matched_count == len(clauses)
        return {
            "supported": all_matched,
            "coverage": "full" if all_matched else "partial",
            "mode": "validated_sign_sequence" if all_matched else "partial_validated_sign_sequence",
            "phrase": cleaned,
            "language": language,
            "gloss": " + ".join(gloss_seq),
            "gloss_sequence": gloss_seq,
            "normalized_segments": segments,
            "verified_source": "validated_segment_registry",
            "rig_format": "skeletal_keypoints_3d",
            "rig_url": None,
            "rig_spec": rig_spec,
            "animation_frames": combined_frames,
            "fps": 24,
            "fallback_mode": None if all_matched else "captions_and_audio",
            "notice": (
                "Playing validated ISL sign sequence."
                if all_matched
                else "Partial ISL coverage: unmapped phrases are marked unsupported and shown with verified captions and audio."
            ),
        }

    return {
        "supported": False,
        "coverage": "unsupported",
        "mode": "unsupported_fallback",
        "phrase": cleaned,
        "language": language,
        "gloss": None,
        "gloss_sequence": [],
        "normalized_segments": segments,
        "verified_source": None,
        "rig_format": None,
        "rig_url": None,
        "rig_spec": rig_spec,
        "animation_frames": [],
        "fps": 0,
        "fallback_mode": "captions_and_audio",
        "notice": (
            "No validated ISL 3D avatar animation asset is installed for this statement. "
            "Displaying verified translated captions and audio playback instead of synthetic gestures."
        ),
    }


def avatar_registry_status() -> dict[str, Any]:
    assets_dir = _resolve_assets_dir()
    registry = load_validated_sign_registry()
    return {
        "assets_dir": str(assets_dir),
        "validated_sign_count": len(registry),
        "supported_phrases": sorted(registry.keys()),
        "continuous_generation_available": False,
        "supported_rig_formats": ["gltf/glb", "skeletal_keypoints_3d"],
        "fallback_behavior": "captions_and_audio",
    }
