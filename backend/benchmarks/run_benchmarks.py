#!/usr/bin/env python3
"""
Reproducible CPU latency, throughput, resolution, and MediaPipe profiling suite
for MED-04 landmark streaming pipeline.

Usage (from backend/):
    .\\.venv\\Scripts\\python.exe benchmarks\\run_benchmarks.py
    .\\.venv\\Scripts\\python.exe benchmarks\\run_benchmarks.py --json-out benchmarks\\latest_results.json
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import platform
import socket
import statistics
import struct
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import cv2
import httpx
import numpy as np
import websockets

BACKEND_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_ROOT))

from app.landmark_extractor import (
    BINARY_FRAME_MAGIC,
    BINARY_HEADER_STRUCT,
    MediaPipeHolisticSession,
    decode_base64_image,
    decode_jpeg_bytes,
)

FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"
TWO_HANDS_FIXTURE = FIXTURES_DIR / "two_hands_640x480.jpg"
ONE_HAND_FIXTURE = FIXTURES_DIR / "one_hand_640x480.jpg"


def percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    k = (len(ordered) - 1) * (pct / 100.0)
    low = int(k)
    high = min(low + 1, len(ordered) - 1)
    if low == high:
        return ordered[low]
    return ordered[low] + (ordered[high] - ordered[low]) * (k - low)


def summarize(values: list[float]) -> dict[str, float]:
    if not values:
        return {"mean": 0.0, "p50": 0.0, "p95": 0.0, "min": 0.0, "max": 0.0}
    return {
        "mean": round(statistics.mean(values), 2),
        "p50": round(percentile(values, 50), 2),
        "p95": round(percentile(values, 95), 2),
        "min": round(min(values), 2),
        "max": round(max(values), 2),
    }


def make_jittered_frames(
    base_bgr: np.ndarray, width: int, height: int, count: int
) -> list[np.ndarray]:
    resized = cv2.resize(base_bgr, (width, height), interpolation=cv2.INTER_AREA)
    frames: list[np.ndarray] = []
    for idx in range(count):
        dx = (idx % 5) - 2
        mat = np.float32([[1, 0, dx], [0, 1, 0]])
        frames.append(
            cv2.warpAffine(resized, mat, (width, height), borderMode=cv2.BORDER_REPLICATE)
        )
    return frames


def encode_jpeg_bytes(bgr: np.ndarray, quality: int) -> bytes:
    ok, buf = cv2.imencode(".jpg", bgr, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise RuntimeError("Failed to encode JPEG fixture frame.")
    return buf.tobytes()


def encode_mlf1_packet(seq: int, client_ts_ms: int, jpeg_bytes: bytes) -> bytes:
    header = BINARY_HEADER_STRUCT.pack(BINARY_FRAME_MAGIC, seq, float(client_ts_ms))
    return header + jpeg_bytes


def get_tree_cpu_seconds(parent_pid: int) -> float:
    """Measures user+kernel CPU seconds for uvicorn process tree on Windows/POSIX."""
    if platform.system() == "Windows":
        ps_cmd = (
            f"Get-CimInstance Win32_Process -Filter "
            f"'ProcessId={parent_pid} OR ParentProcessId={parent_pid}' "
            "| Select-Object ProcessId, UserModeTime, KernelModeTime | ConvertTo-Json"
        )
        out = subprocess.check_output(
            ["powershell", "-NoProfile", "-Command", ps_cmd], text=True
        )
        rows = json.loads(out)
        if isinstance(rows, dict):
            rows = [rows]
        return sum(
            (int(r["UserModeTime"]) + int(r["KernelModeTime"])) * 1e-7 for r in rows
        )
    # POSIX fallback via ps
    out = subprocess.check_output(
        ["ps", "-o", "cputime=", "-p", str(parent_pid)], text=True
    ).strip()
    parts = [float(p) for p in out.replace("-", ":").split(":")]
    if len(parts) == 3:
        return parts[0] * 3600 + parts[1] * 60 + parts[2]
    if len(parts) == 2:
        return parts[0] * 60 + parts[1]
    return 0.0


def mean_l2_xy(
    pts_a: list[dict[str, Any]], pts_b: list[dict[str, Any]]
) -> float | None:
    if not pts_a or not pts_b or len(pts_a) != len(pts_b):
        return None
    dists = [
        ((a["x"] - b["x"]) ** 2 + (a["y"] - b["y"]) ** 2) ** 0.5
        for a, b in zip(pts_a, pts_b)
    ]
    return round(statistics.mean(dists), 5)


def benchmark_stage_pipeline(
    frames_bgr: list[np.ndarray],
    *,
    model_complexity: int,
    refine_face_landmarks: bool,
    enable_hands_fallback: bool,
    smart_hands_fallback: bool,
    hands_fallback_model_complexity: int,
    jpeg_quality: int,
    binary_input: bool,
    warmup_count: int = 5,
) -> dict[str, Any]:
    t_init0 = time.perf_counter()
    session = MediaPipeHolisticSession(
        model_complexity=model_complexity,
        refine_face_landmarks=refine_face_landmarks,
        enable_hands_fallback=enable_hands_fallback,
        smart_hands_fallback=smart_hands_fallback,
        hands_fallback_model_complexity=hands_fallback_model_complexity,
    )
    init_ms = (time.perf_counter() - t_init0) * 1000.0

    encoded_inputs: list[bytes | str] = []
    for frame in frames_bgr:
        jb = encode_jpeg_bytes(frame, jpeg_quality)
        if binary_input:
            encoded_inputs.append(jb)
        else:
            encoded_inputs.append(
                "data:image/jpeg;base64," + base64.b64encode(jb).decode("ascii")
            )

    payload_sizes = [
        len(x) if isinstance(x, bytes) else len(x.encode("ascii"))
        for x in encoded_inputs
    ]

    decode_ms_list: list[float] = []
    cvt_ms_list: list[float] = []
    inference_ms_list: list[float] = []
    serialize_ms_list: list[float] = []
    total_ms_list: list[float] = []
    resp_bytes_list: list[int] = []
    counts_seen: list[tuple[int, int, int, int]] = []
    fallback_triggered_count = 0
    last_payload: dict[str, Any] = {}

    try:
        for idx, item in enumerate(encoded_inputs):
            t0 = time.perf_counter()
            if binary_input:
                bgr = decode_jpeg_bytes(item)  # type: ignore[arg-type]
            else:
                bgr = decode_base64_image(item)  # type: ignore[arg-type]
            t1 = time.perf_counter()
            payload_dict, diag_dict, w, h, _proc_ms, timings = session._process_bgr_core(
                bgr, started=t0, decode_ms=round((t1 - t0) * 1000.0, 2)
            )
            t2 = time.perf_counter()
            counts = payload_dict["counts"]
            any_det = any(
                counts[k] > 0 for k in ("pose", "face", "left_hand", "right_hand", "unknown_hands")
            )
            resp_str = json.dumps(
                {
                    "type": "landmarks",
                    "processing_status": "landmarks_detected" if any_det else "no_landmarks_detected",
                    "frame_id": f"f-{idx + 1}",
                    "frame_seq": idx + 1,
                    "client_timestamp_ms": 1700000000000 + idx,
                    "server_timestamp_ms": 1700000000000 + idx,
                    "processing_ms": round((t2 - t0) * 1000.0, 2),
                    "decode_ms": timings.get("decode_ms"),
                    "inference_ms": timings.get("inference_ms"),
                    "image_width": w,
                    "image_height": h,
                    "landmarks": payload_dict,
                    "diagnostics": diag_dict,
                    "error": None,
                },
                separators=(",", ":"),
            )
            t3 = time.perf_counter()

            if idx >= warmup_count:
                decode_ms_list.append((t1 - t0) * 1000.0)
                cvt_ms_list.append(float(timings["cvt_ms"]))
                inference_ms_list.append(float(timings["inference_ms"]))
                serialize_ms_list.append((t3 - t2) * 1000.0)
                total_ms_list.append((t3 - t0) * 1000.0)
                resp_bytes_list.append(len(resp_str.encode("utf-8")))
                counts_seen.append(
                    (counts["pose"], counts["face"], counts["left_hand"], counts["right_hand"])
                )
                if diag_dict["hands_fallback_used"]:
                    fallback_triggered_count += 1
            if idx == len(encoded_inputs) - 1:
                last_payload = payload_dict
    finally:
        session.close()

    return {
        "session_init_ms": round(init_ms, 2),
        "payload_bytes_mean": round(statistics.mean(payload_sizes)),
        "response_bytes_mean": round(statistics.mean(resp_bytes_list)),
        "decode_ms": summarize(decode_ms_list),
        "cvt_ms": summarize(cvt_ms_list),
        "inference_ms": summarize(inference_ms_list),
        "serialize_json_ms": summarize(serialize_ms_list),
        "total_ms": summarize(total_ms_list),
        "counts_sample": list(counts_seen[-1]) if counts_seen else [0, 0, 0, 0],
        "counts_consistent": len(set(counts_seen)) == 1,
        "fallback_triggered_frames": fallback_triggered_count,
        "last_payload": last_payload,
    }


async def benchmark_live_ws(
    port: int,
    server_pid: int,
    frames_bgr: list[np.ndarray],
    *,
    transport: str,
    jpeg_quality: int,
    pacing: str,
    n_frames: int = 50,
    burst_interval_s: float = 0.033,
) -> dict[str, Any]:
    """
    Benchmarks live WebSocket round-trip latency, FPS, stage timings, queue wait,
    dropped frames, and server CPU utilization against the running FastAPI server.
    """
    jpegs = [encode_jpeg_bytes(f, jpeg_quality) for f in frames_bgr]
    b64_urls = [
        "data:image/jpeg;base64," + base64.b64encode(jb).decode("ascii")
        for jb in jpegs
    ]
    ws_url = f"ws://127.0.0.1:{port}/ws/landmarks"

    t_conn0 = time.perf_counter()
    async with websockets.connect(ws_url, max_size=10_000_000) as ws:
        ready_msg = json.loads(await ws.recv())
        connect_ready_ms = (time.perf_counter() - t_conn0) * 1000.0
        assert ready_msg["type"] == "ready"

        # Measure first-frame latency (should be pre-warmed if pool warmed at startup)
        t_first0 = time.perf_counter()
        if transport == "binary":
            await ws.send(encode_mlf1_packet(1, int(time.time() * 1000), jpegs[0]))
        else:
            await ws.send(
                json.dumps(
                    {
                        "type": "frame",
                        "frame_id": "w-0",
                        "client_timestamp_ms": int(time.time() * 1000),
                        "image": b64_urls[0],
                    }
                )
            )
        _ = json.loads(await ws.recv())
        first_frame_rtt_ms = (time.perf_counter() - t_first0) * 1000.0

        # Additional 4 warmup frames
        for w_idx in range(1, 5):
            if transport == "binary":
                await ws.send(
                    encode_mlf1_packet(w_idx + 1, int(time.time() * 1000), jpegs[w_idx % len(jpegs)])
                )
            else:
                await ws.send(
                    json.dumps(
                        {
                            "type": "frame",
                            "frame_id": f"w-{w_idx}",
                            "client_timestamp_ms": int(time.time() * 1000),
                            "image": b64_urls[w_idx % len(b64_urls)],
                        }
                    )
                )
            await ws.recv()

        rtts: list[float] = []
        proc_ms_list: list[float] = []
        decode_ms_list: list[float] = []
        inf_ms_list: list[float] = []
        queue_wait_list: list[float] = []
        ws_transfer_list: list[float] = []
        seq_received: list[int] = []
        last_dropped = 0

        cpu0 = get_tree_cpu_seconds(server_pid)
        wall0 = time.perf_counter()

        if pacing == "adaptive_1_in_flight":
            for idx in range(n_frames):
                seq = 100 + idx
                idx_frame = idx % len(jpegs)
                t_send = time.perf_counter()
                ts_ms = int(time.time() * 1000)
                if transport == "binary":
                    await ws.send(encode_mlf1_packet(seq, ts_ms, jpegs[idx_frame]))
                else:
                    await ws.send(
                        json.dumps(
                            {
                                "type": "frame",
                                "frame_id": f"f-{seq}",
                                "client_timestamp_ms": ts_ms,
                                "image": b64_urls[idx_frame],
                            }
                        )
                    )
                parsed = json.loads(await ws.recv())
                t_recv = time.perf_counter()
                rtt = (t_recv - t_send) * 1000.0
                proc_ms = float(parsed["processing_ms"])
                rtts.append(rtt)
                proc_ms_list.append(proc_ms)
                if parsed.get("decode_ms") is not None:
                    decode_ms_list.append(float(parsed["decode_ms"]))
                if parsed.get("inference_ms") is not None:
                    inf_ms_list.append(float(parsed["inference_ms"]))
                if parsed.get("queue_wait_ms") is not None:
                    queue_wait_list.append(float(parsed["queue_wait_ms"]))
                ws_transfer_list.append(max(0.0, rtt - proc_ms))
                if parsed.get("frame_seq") is not None:
                    seq_received.append(int(parsed["frame_seq"]))
                last_dropped = int(parsed.get("dropped_frames") or 0)
        elif pacing == "burst_30fps":
            send_times: dict[int, float] = {}
            done_sending = asyncio.Event()

            async def sender() -> None:
                for idx in range(n_frames):
                    seq = 100 + idx
                    send_times[seq] = time.perf_counter()
                    ts_ms = int(time.time() * 1000)
                    await ws.send(
                        encode_mlf1_packet(seq, ts_ms, jpegs[idx % len(jpegs)])
                    )
                    await asyncio.sleep(burst_interval_s)
                done_sending.set()

            async def receiver() -> None:
                final_seq = 100 + n_frames - 1
                while True:
                    try:
                        raw = await asyncio.wait_for(ws.recv(), timeout=1.0)
                    except asyncio.TimeoutError:
                        if done_sending.is_set():
                            break
                        continue
                    parsed = json.loads(raw)
                    t_recv = time.perf_counter()
                    seq = int(parsed["frame_seq"])
                    rtt = (t_recv - send_times[seq]) * 1000.0
                    proc_ms = float(parsed["processing_ms"])
                    rtts.append(rtt)
                    proc_ms_list.append(proc_ms)
                    if parsed.get("decode_ms") is not None:
                        decode_ms_list.append(float(parsed["decode_ms"]))
                    if parsed.get("inference_ms") is not None:
                        inf_ms_list.append(float(parsed["inference_ms"]))
                    if parsed.get("queue_wait_ms") is not None:
                        queue_wait_list.append(float(parsed["queue_wait_ms"]))
                    ws_transfer_list.append(max(0.0, rtt - proc_ms))
                    seq_received.append(seq)
                    nonlocal last_dropped
                    last_dropped = int(parsed.get("dropped_frames") or 0)
                    if seq == final_seq:
                        break

            await asyncio.gather(sender(), receiver())
        else:
            raise ValueError(f"Unsupported pacing mode: {pacing}")

        wall_dt = time.perf_counter() - wall0
        cpu_dt = get_tree_cpu_seconds(server_pid) - cpu0
        logical_cpus = os.cpu_count() or 1
        single_core_pct = (cpu_dt / wall_dt) * 100.0

    monotonic_seq = seq_received == sorted(seq_received) and len(seq_received) == len(set(seq_received))
    return {
        "transport": transport,
        "pacing": pacing,
        "frames_sent": n_frames,
        "frames_processed": len(rtts),
        "dropped_frames": last_dropped,
        "monotonic_seq": monotonic_seq,
        "wall_s": round(wall_dt, 3),
        "fps": round(len(rtts) / wall_dt, 2),
        "connect_ready_ms": round(connect_ready_ms, 2),
        "first_frame_rtt_ms": round(first_frame_rtt_ms, 2),
        "rtt_ms": summarize(rtts),
        "server_processing_ms": summarize(proc_ms_list),
        "decode_ms": summarize(decode_ms_list),
        "inference_ms": summarize(inf_ms_list),
        "queue_wait_ms": summarize(queue_wait_list),
        "ws_transfer_ms": summarize(ws_transfer_list),
        "cpu_single_core_pct": round(single_core_pct, 1),
        "cpu_total_system_pct": round(single_core_pct / logical_cpus, 1),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="MED-04 CPU Optimization Benchmark Suite")
    parser.add_argument(
        "--json-out",
        default=str(Path(__file__).resolve().parent / "latest_results.json"),
        help="Path to write JSON benchmark report.",
    )
    args = parser.parse_args()

    two_bgr = cv2.imread(str(TWO_HANDS_FIXTURE))
    one_bgr = cv2.imread(str(ONE_HAND_FIXTURE))
    if two_bgr is None or one_bgr is None:
        raise FileNotFoundError("Benchmark fixtures not found in backend/benchmarks/fixtures/")

    frames_two_640 = make_jittered_frames(two_bgr, 640, 480, 35)
    frames_one_640 = make_jittered_frames(one_bgr, 640, 480, 35)

    report: dict[str, Any] = {
        "hardware": {
            "platform": platform.platform(),
            "processor": platform.processor(),
            "logical_cpus": os.cpu_count(),
            "python": platform.python_version(),
        }
    }

    print("[1/4] Phase 2 MediaPipe ablation (complexity 1 vs 0, refine_face, hands fallback)...", flush=True)
    ref_c1_two = benchmark_stage_pipeline(
        frames_two_640,
        model_complexity=1,
        refine_face_landmarks=False,
        enable_hands_fallback=True,
        smart_hands_fallback=False,
        hands_fallback_model_complexity=1,
        jpeg_quality=85,
        binary_input=False,
    )
    ref_coords_two = ref_c1_two.pop("last_payload")

    ref_c1_one = benchmark_stage_pipeline(
        frames_one_640,
        model_complexity=1,
        refine_face_landmarks=False,
        enable_hands_fallback=True,
        smart_hands_fallback=False,
        hands_fallback_model_complexity=1,
        jpeg_quality=85,
        binary_input=False,
    )
    ref_coords_one = ref_c1_one.pop("last_payload")

    phase2: dict[str, Any] = {
        "baseline_c1_unconditional_fb_two_640": ref_c1_two,
        "baseline_c1_unconditional_fb_one_640": ref_c1_one,
    }
    configs = [
        ("opt_c0_smart_fb_two_640", frames_two_640, 0, False, True, True, 0, 80, True, ref_coords_two),
        ("opt_c0_smart_fb_one_640", frames_one_640, 0, False, True, True, 0, 80, True, ref_coords_one),
        ("ablation_c0_uncond_fb_one_640", frames_one_640, 0, False, True, False, 0, 80, True, ref_coords_one),
        ("ablation_c0_refine_face_two_640", frames_two_640, 0, True, True, True, 0, 80, True, ref_coords_two),
    ]
    for name, fset, mc, ref_face, en_fb, smart_fb, fb_mc, jq, bin_in, ref_pl in configs:
        res = benchmark_stage_pipeline(
            fset,
            model_complexity=mc,
            refine_face_landmarks=ref_face,
            enable_hands_fallback=en_fb,
            smart_hands_fallback=smart_fb,
            hands_fallback_model_complexity=fb_mc,
            jpeg_quality=jq,
            binary_input=bin_in,
        )
        lp = res.pop("last_payload")
        res["drift_vs_640_c1"] = {
            k: mean_l2_xy(lp[k], ref_pl[k]) for k in ("pose", "face", "left_hand", "right_hand")
        }
        phase2[name] = res
    report["phase2_mediapipe"] = phase2

    print("[2/4] Phase 4 Resolution sweep (640x480, 480x360, 320x240) with binary JPEG...", flush=True)
    phase4: dict[str, Any] = {}
    for w, h in [(640, 480), (480, 360), (320, 240)]:
        f2 = make_jittered_frames(two_bgr, w, h, 35)
        f1 = make_jittered_frames(one_bgr, w, h, 35)
        for label, fset, ref_pl in [("two", f2, ref_coords_two), ("one", f1, ref_coords_one)]:
            r = benchmark_stage_pipeline(
                fset,
                model_complexity=0,
                refine_face_landmarks=False,
                enable_hands_fallback=True,
                smart_hands_fallback=True,
                hands_fallback_model_complexity=0,
                jpeg_quality=80,
                binary_input=True,
            )
            lp = r.pop("last_payload")
            r["drift_vs_640_c1"] = {
                k: mean_l2_xy(lp[k], ref_pl[k]) for k in ("pose", "face", "left_hand", "right_hand")
            }
            phase4[f"{w}x{h}_{label}_q80_bin"] = r
    report["phase4_resolutions"] = phase4

    print("[3/4] Starting FastAPI Uvicorn server for Phase 5 live WebSocket benchmarks...", flush=True)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]

    env = os.environ.copy()
    env["PYTHONPATH"] = str(BACKEND_ROOT)
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--log-level",
            "warning",
        ],
        cwd=str(BACKEND_ROOT),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        ready = False
        for _ in range(80):
            try:
                r = httpx.get(f"http://127.0.0.1:{port}/health", timeout=1.0)
                if r.status_code == 200:
                    ready = True
                    break
            except Exception:
                time.sleep(0.15)
        if not ready:
            raise RuntimeError("FastAPI Uvicorn server failed to start.")

        frames_two_480 = make_jittered_frames(two_bgr, 480, 360, 50)
        frames_one_480 = make_jittered_frames(one_bgr, 480, 360, 50)
        frames_two_640_ws = make_jittered_frames(two_bgr, 640, 480, 50)
        frames_one_640_ws = make_jittered_frames(one_bgr, 640, 480, 50)
        blank_frames_480 = [np.zeros((360, 480, 3), dtype=np.uint8) for _ in range(30)]

        print("[4/4] Running live WebSocket benchmarks (binary 480x360, 640x480, base64, burst 30fps)...", flush=True)
        ws_results = {
            "opt_binary_480x360_two": asyncio.run(
                benchmark_live_ws(port, proc.pid, frames_two_480, transport="binary", jpeg_quality=80, pacing="adaptive_1_in_flight", n_frames=50)
            ),
            "opt_binary_480x360_one": asyncio.run(
                benchmark_live_ws(port, proc.pid, frames_one_480, transport="binary", jpeg_quality=80, pacing="adaptive_1_in_flight", n_frames=50)
            ),
            "opt_binary_480x360_blank": asyncio.run(
                benchmark_live_ws(port, proc.pid, blank_frames_480, transport="binary", jpeg_quality=80, pacing="adaptive_1_in_flight", n_frames=40)
            ),
            "opt_binary_640x480_two": asyncio.run(
                benchmark_live_ws(port, proc.pid, frames_two_640_ws, transport="binary", jpeg_quality=80, pacing="adaptive_1_in_flight", n_frames=50)
            ),
            "opt_binary_640x480_one": asyncio.run(
                benchmark_live_ws(port, proc.pid, frames_one_640_ws, transport="binary", jpeg_quality=80, pacing="adaptive_1_in_flight", n_frames=50)
            ),
            "legacy_base64_640x480_two": asyncio.run(
                benchmark_live_ws(port, proc.pid, frames_two_640_ws, transport="base64", jpeg_quality=85, pacing="adaptive_1_in_flight", n_frames=50)
            ),
            "burst_30fps_binary_480x360_two": asyncio.run(
                benchmark_live_ws(port, proc.pid, frames_two_480, transport="binary", jpeg_quality=80, pacing="burst_30fps", n_frames=60, burst_interval_s=0.033)
            ),
        }
        report["phase5_live_websocket"] = ws_results
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()

    out_path = Path(args.json_out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Benchmark suite complete. Saved JSON report to {out_path}")


if __name__ == "__main__":
    main()
