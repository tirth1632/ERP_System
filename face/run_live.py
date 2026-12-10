import argparse
import threading
import time
import cv2

from common import init_db, extract_embeddings, load_gallery, match_embedding, get_face_app


class CameraStream:
    """Reads frames in a background thread so the newest frame is always available."""

    def __init__(self, index=0, width=640, height=480, fps=30):
        self.cap = cv2.VideoCapture(index, cv2.CAP_DSHOW)
        if not self.cap.isOpened():
            self.cap = cv2.VideoCapture(index)
        if not self.cap.isOpened():
            raise RuntimeError("Could not open webcam. Close other camera apps or change camera index 0 to 1.")

        # MJPG must be set first: MJPG mode gives the best chance of a stable frame rate.
        self.cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        self.cap.set(cv2.CAP_PROP_FRAME_WIDTH, width)
        self.cap.set(cv2.CAP_PROP_FRAME_HEIGHT, height)
        self.cap.set(cv2.CAP_PROP_FPS, fps)
        self.cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        print(f"Camera reports: {self.cap.get(cv2.CAP_PROP_FRAME_WIDTH):.0f}x"
              f"{self.cap.get(cv2.CAP_PROP_FRAME_HEIGHT):.0f} @ {self.cap.get(cv2.CAP_PROP_FPS):.0f} FPS")

        self.ok, self.frame = self.cap.read()
        self.lock = threading.Lock()
        self.running = True
        self.thread = threading.Thread(target=self._update, daemon=True)
        self.thread.start()

    def _update(self):
        while self.running:
            ok, frame = self.cap.read()
            with self.lock:
                self.ok, self.frame = ok, frame

    def read(self):
        with self.lock:
            return self.ok, (None if self.frame is None else self.frame.copy())

    def release(self):
        self.running = False
        self.thread.join(timeout=1)
        self.cap.release()


class RecognitionWorker:
    """Runs detection + ArcFace matching in the background; the display loop never waits on it."""

    def __init__(self, threshold):
        self.threshold = threshold
        self.lock = threading.Lock()
        self.pending = None          # latest frame waiting to be processed
        self.results = []            # latest recognition results
        self.error = ""
        self.rec_fps = 0.0
        self.running = True
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def submit(self, frame):
        with self.lock:
            self.pending = frame

    def get(self):
        with self.lock:
            return self.results, self.error, self.rec_fps

    def _run(self):
        gallery = load_gallery()
        last_reload = time.time()
        count, t0 = 0, time.time()

        while self.running:
            with self.lock:
                frame, self.pending = self.pending, None
            if frame is None:
                time.sleep(0.002)
                continue

            # Reload new enrollments periodically, without querying SQLite every frame.
            if time.time() - last_reload > 2:
                gallery = load_gallery()
                last_reload = time.time()

            try:
                detections = extract_embeddings(frame)
                current = []
                for item in detections:
                    name, score = match_embedding(item["embedding"], gallery, self.threshold)
                    current.append({"bbox": item["bbox"], "name": name, "score": score})
                with self.lock:
                    self.results = current
                    self.error = ""
            except Exception as exc:
                with self.lock:
                    self.error = str(exc)[:70]

            count += 1
            elapsed = time.time() - t0
            if elapsed >= 1.0:
                with self.lock:
                    self.rec_fps = count / elapsed
                count, t0 = 0, time.time()

    def stop(self):
        self.running = False
        self.thread.join(timeout=2)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--threshold", type=float, default=0.45)
    parser.add_argument("--fps", type=int, default=30, help="Requested camera FPS.")
    parser.add_argument("--width", type=int, default=640)
    parser.add_argument("--height", type=int, default=480)
    args = parser.parse_args()

    init_db()
    camera = CameraStream(0, args.width, args.height, args.fps)

    get_face_app()  # Initialize once before the loop; first start may take longer.
    worker = RecognitionWorker(args.threshold)

    print("Optimized live recognition running. Press Q to stop.")
    fps = 0.0
    fps_frames = 0
    fps_start = time.time()
    last_id = None

    try:
        while True:
            ok, frame = camera.read()
            if not ok or frame is None:
                print("Could not read a frame from the webcam.")
                break

            # Mirror the preview, like a normal selfie camera.
            frame = cv2.flip(frame, 1)

            # Hand the newest frame to the recognition thread (it skips frames it can't keep up with).
            worker.submit(frame.copy())

            results, error, rec_fps = worker.get()
            if error:
                cv2.putText(frame, f"Recognition error: {error}", (10, 30),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 0, 255), 2)

            for item in results:
                x1, y1, x2, y2 = item["bbox"]
                name, score = item["name"], item["score"]
                known = name != "Unknown"
                color = (40, 190, 40) if known else (0, 0, 255)
                cv2.rectangle(frame, (x1, y1), (x2, y2), color, 2)
                label = f"{name} | {score:.2f}" if known else f"Unknown | {score:.2f}"
                cv2.putText(frame, label, (x1, max(25, y1 - 10)),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.60, color, 2)

            now = time.time()
            fps_frames += 1
            elapsed = now - fps_start
            if elapsed >= 1.0:
                fps = fps_frames / elapsed
                fps_frames = 0
                fps_start = now

            cv2.putText(frame, f"Display FPS: {fps:.1f} | Recognition FPS: {rec_fps:.1f} | Q: quit",
                        (10, frame.shape[0] - 15), cv2.FONT_HERSHEY_SIMPLEX,
                        0.5, (255, 255, 255), 2)
            cv2.imshow("ArcFace - Optimized Real-Time Recognition", frame)
            if cv2.waitKey(1) & 0xFF in (ord("q"), ord("Q")):
                break
    finally:
        worker.stop()
        camera.release()
        cv2.destroyAllWindows()


if __name__ == "__main__":
    main()