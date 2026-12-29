"""
Thin HTTP wrapper around the existing face/common.py ArcFace engine.
Reuses get_face_app, extract_embeddings, and match_embedding without altering common.py.
"""

import base64
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

os.environ.setdefault("NO_ALBUMENTATIONS_UPDATE", "1")

import cv2
import numpy as np

from common import extract_embeddings, get_face_app, match_embedding

_FACE_APP_LOCK = threading.Lock()
_FACE_APP_READY = False


def ensure_face_app_ready():
    global _FACE_APP_READY
    if _FACE_APP_READY:
        return get_face_app()
    with _FACE_APP_LOCK:
        app = get_face_app()
        _FACE_APP_READY = True
        return app


def decode_base64_image(data_url: str) -> np.ndarray:
    if "," in data_url:
        data_url = data_url.split(",", 1)[1]
    raw = base64.b64decode(data_url)
    arr = np.frombuffer(raw, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None:
        raise ValueError("Invalid image payload")
    return bgr


def compute_quality_and_pose(bgr: np.ndarray, face_obj, bbox):
    x1, y1, x2, y2 = [max(0, int(v)) for v in bbox]
    h, w = bgr.shape[:2]
    x2 = min(w, max(x1 + 1, x2))
    y2 = min(h, max(y1 + 1, y2))
    roi = bgr[y1:y2, x1:x2]
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY) if roi.size > 0 else cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)

    blur_score = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    brightness = float(np.mean(gray))

    pose = {"yaw": 0.0, "pitch": 0.0, "roll": 0.0}
    if getattr(face_obj, "pose", None) is not None and len(face_obj.pose) >= 3:
        pose = {
            "pitch": float(face_obj.pose[0]),
            "yaw": float(face_obj.pose[1]),
            "roll": float(face_obj.pose[2]),
        }

    ear = None
    lm106 = getattr(face_obj, "landmark_2d_106", None)
    if lm106 is not None and len(lm106) >= 97:
        # Approximate vertical/horizontal eye opening ratios from 2d106 landmarks
        left_h = np.linalg.norm(lm106[72] - lm106[68])
        left_w = np.linalg.norm(lm106[71] - lm106[67]) + 1e-6
        right_h = np.linalg.norm(lm106[92] - lm106[88])
        right_w = np.linalg.norm(lm106[91] - lm106[87]) + 1e-6
        ear = float((left_h / left_w + right_h / right_w) / 2.0)

    return blur_score, brightness, pose, ear


def analyze_single_frame(image_b64: str):
    bgr = decode_base64_image(image_b64)
    img_h, img_w = bgr.shape[:2]
    img_area = float(max(1, img_h * img_w))
    app = ensure_face_app_ready()
    faces = app.get(bgr)
    extracted = extract_embeddings(bgr)
    high_conf_count = sum(1 for item in extracted if float(item["det_score"]) > 0.7)

    feedback = []
    if len(extracted) == 0:
        feedback.append("No face detected. Center your face in the frame.")
        return {
            "faceCount": 0,
            "highConfFaceCount": 0,
            "faceAreaRatio": 0.0,
            "qualityOk": False,
            "feedback": feedback,
            "detScore": 0.0,
            "blurScore": 0.0,
            "brightness": 0.0,
            "pose": {"yaw": 0.0, "pitch": 0.0, "roll": 0.0},
            "embedding": None,
        }

    if len(extracted) > 1:
        feedback.append("Multiple faces detected. Ensure only one person is in frame.")
        return {
            "faceCount": len(extracted),
            "highConfFaceCount": high_conf_count,
            "faceAreaRatio": 0.0,
            "qualityOk": False,
            "feedback": feedback,
            "detScore": float(extracted[0]["det_score"]),
            "blurScore": 0.0,
            "brightness": 0.0,
            "pose": {"yaw": 0.0, "pitch": 0.0, "roll": 0.0},
            "embedding": None,
        }

    item = extracted[0]
    face_obj = faces[0]
    blur_score, brightness, pose, ear = compute_quality_and_pose(bgr, face_obj, item["bbox"])
    bx1, by1, bx2, by2 = item["bbox"]
    face_area_ratio = round(float(max(0, bx2 - bx1) * max(0, by2 - by1)) / img_area, 4)

    if brightness < 45:
        feedback.append("Lighting is too dark. Move to a brighter area.")
    elif brightness > 230:
        feedback.append("Image is overexposed. Avoid harsh backlight.")
    if blur_score < 22:
        feedback.append("Image is blurry. Hold the camera steady.")
    if item["det_score"] < 0.5:
        feedback.append("Face clarity is low. Look closer toward the camera.")

    quality_ok = len(feedback) == 0
    if quality_ok:
        feedback.append("Face detected, good lighting and sharpness.")

    return {
        "faceCount": 1,
        "highConfFaceCount": high_conf_count,
        "faceAreaRatio": face_area_ratio,
        "qualityOk": quality_ok,
        "feedback": feedback,
        "detScore": float(item["det_score"]),
        "blurScore": round(blur_score, 2),
        "brightness": round(brightness, 2),
        "pose": pose,
        "ear": ear,
        "bbox": item["bbox"],
        "embedding": item["embedding"].tolist(),
    }


def detect_liveness(frames_b64: list[str]):
    if not frames_b64 or len(frames_b64) < 2:
        return {"passed": False, "reason": "At least 2 frames are required for liveness check."}

    yaws = []
    pitches = []
    ears = []
    rois = []
    embeddings = []

    app = ensure_face_app_ready()

    for idx, b64 in enumerate(frames_b64):
        bgr = decode_base64_image(b64)
        faces = app.get(bgr)
        if len(faces) != 1:
            return {
                "passed": False,
                "reason": f"Frame {idx + 1} must contain exactly 1 face (found {len(faces)}).",
            }
        face_obj = faces[0]
        _, _, pose, ear = compute_quality_and_pose(bgr, face_obj, face_obj.bbox)
        yaws.append(pose["yaw"])
        pitches.append(pose["pitch"])
        if ear is not None:
            ears.append(ear)
        embeddings.append(np.asarray(face_obj.normed_embedding, dtype=np.float32))

        x1, y1, x2, y2 = [max(0, int(v)) for v in face_obj.bbox]
        roi = cv2.resize(
            cv2.cvtColor(bgr[max(0, y1):max(y1 + 1, y2), max(0, x1):max(x1 + 1, x2)], cv2.COLOR_BGR2GRAY),
            (64, 64),
        )
        rois.append(roi.astype(np.float32))

    yaw_delta = float(max(yaws) - min(yaws)) if yaws else 0.0
    pitch_delta = float(max(pitches) - min(pitches)) if pitches else 0.0
    ear_delta = float(max(ears) - min(ears)) if len(ears) >= 2 else 0.0

    motion_diffs = [float(np.mean(np.abs(rois[i] - rois[i - 1]))) for i in range(1, len(rois))]
    motion_score = max(motion_diffs) if motion_diffs else 0.0

    # Ensure same person across the liveness sequence
    same_person_min = min(float(np.dot(embeddings[0], emb)) for emb in embeddings[1:])
    if same_person_min < 0.35:
        return {
            "passed": False,
            "reason": "Face changed across liveness frames.",
            "yawDelta": round(yaw_delta, 2),
            "earDelta": round(ear_delta, 4),
            "motionScore": round(motion_score, 2),
        }

    # Natural movement check: rejects frozen/static printed photo
    head_moved = yaw_delta >= 7.0 or pitch_delta >= 6.0
    blinked = ear_delta >= 0.045
    natural_motion = motion_score >= 3.5

    passed = (head_moved or blinked) and natural_motion
    if not passed and motion_score >= 6.0 and (yaw_delta >= 4.0 or pitch_delta >= 4.0):
        passed = True

    return {
        "passed": bool(passed),
        "reason": "Liveness verified" if passed else "Please turn your head slightly or blink naturally during capture.",
        "yawDelta": round(yaw_delta, 2),
        "pitchDelta": round(pitch_delta, 2),
        "earDelta": round(ear_delta, 4),
        "motionScore": round(motion_score, 2),
    }


class FaceServiceHandler(BaseHTTPRequestHandler):
    def _send(self, code: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        return

    def do_GET(self):
        if self.path == "/health":
            self._send(200, {"status": "ok", "ready": _FACE_APP_READY, "engine": "insightface-buffalo_l"})
            return
        self._send(404, {"error": "Not found"})

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            data = json.loads(raw.decode("utf-8"))

            if self.path == "/analyze":
                res = analyze_single_frame(data["image"])
                self._send(200, res)
                return

            if self.path == "/liveness":
                res = detect_liveness(data.get("frames", []))
                self._send(200, res)
                return

            if self.path == "/verify":
                analysis = analyze_single_frame(data["image"])
                if not analysis.get("embedding"):
                    self._send(200, {
                        "matched": False,
                        "score": 0.0,
                        "faceCount": analysis["faceCount"],
                        "highConfFaceCount": analysis.get("highConfFaceCount", 0),
                        "faceAreaRatio": analysis.get("faceAreaRatio", 0.0),
                        "detScore": analysis.get("detScore", 0.0),
                        "blurScore": analysis.get("blurScore", 0.0),
                        "brightness": analysis.get("brightness", 0.0),
                        "feedback": analysis["feedback"],
                        "embedding": None,
                    })
                    return

                refs = data.get("referenceEmbeddings", [])
                threshold = float(data.get("threshold", 0.45))
                gallery = [("target", np.asarray(vec, dtype=np.float32)) for vec in refs]
                name, score = match_embedding(analysis["embedding"], gallery, threshold=threshold)
                self._send(200, {
                    "matched": name == "target",
                    "score": round(float(score), 4),
                    "faceCount": 1,
                    "highConfFaceCount": analysis.get("highConfFaceCount", 1),
                    "faceAreaRatio": analysis.get("faceAreaRatio", 0.0),
                    "detScore": analysis["detScore"],
                    "blurScore": analysis["blurScore"],
                    "brightness": analysis["brightness"],
                    "feedback": analysis["feedback"],
                    "embedding": analysis["embedding"],
                })
                return

            if self.path == "/match-gallery":
                q = data["queryEmbedding"]
                threshold = float(data.get("threshold", 0.45))
                gallery = []
                for item in data.get("gallery", []):
                    emp_id = item["employeeId"]
                    for vec in item.get("embeddings", []):
                        gallery.append((emp_id, np.asarray(vec, dtype=np.float32)))
                matched_id, score = match_embedding(q, gallery, threshold=threshold)
                self._send(200, {
                    "matchedEmployeeId": None if matched_id == "Unknown" else matched_id,
                    "score": round(float(score), 4),
                })
                return

            self._send(404, {"error": "Unknown route"})
        except Exception as exc:
            self._send(500, {"error": str(exc)})


def _start_hot_reloader(server: ThreadingHTTPServer, watch_paths: list[Path]) -> None:
    """Watch local Python source files in dev and cleanly re-exec when modified."""
    mtimes: dict[Path, float] = {}
    for p in watch_paths:
        try:
            mtimes[p] = p.stat().st_mtime
        except OSError:
            pass

    def _watch():
        while True:
            time.sleep(1.0)
            for p in watch_paths:
                try:
                    current = p.stat().st_mtime
                except OSError:
                    continue
                if p in mtimes and current != mtimes[p]:
                    print(f"[FaceService] Detected change in {p.name}, hot-reloading...")
                    try:
                        server.shutdown()
                        server.server_close()
                    except Exception:
                        pass
                    os.execv(sys.executable, [sys.executable, *sys.argv])

    t = threading.Thread(target=_watch, daemon=True)
    t.start()


if __name__ == "__main__":
    host = os.environ.get("FACE_SERVICE_HOST", "127.0.0.1")
    port = int(os.environ.get("FACE_SERVICE_PORT", "8765"))
    auto_reload = os.environ.get("FACE_AUTO_RELOAD", "true").lower() != "false"
    server = ThreadingHTTPServer((host, port), FaceServiceHandler)
    # Warm up buffalo_l in background after binding socket so health/concurrent checks succeed right away
    threading.Thread(target=ensure_face_app_ready, daemon=True).start()
    if auto_reload:
        here = Path(__file__).resolve().parent
        _start_hot_reloader(server, [here / "service.py", here / "common.py"])
    print(
        f"Joyous FaceService (InsightFace buffalo_l) listening on http://{host}:{port} "
        f"(hot_reload={'on' if auto_reload else 'off'})"
    )
    server.serve_forever()
