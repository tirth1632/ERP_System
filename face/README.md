# ArcFace Real-Time Face Recognition (local laptop)

This starter project uses InsightFace's pretrained `buffalo_l` pack (including ArcFace embeddings), cosine similarity, a local SQLite embedding database, a Streamlit dashboard, and an OpenCV live camera window.

## Important
- Use Python 3.10 or 3.11 for the easiest setup.
- Obtain consent before enrolling anyone. Face embeddings are biometric data.
- The InsightFace Python library is MIT-licensed, but its pretrained model packs may have separate non-commercial/research-only licensing terms. Review the current model license before any commercial or public deployment.
- This is face recognition, not liveness detection. A printed photo or screen may fool a basic webcam demo.
- The default cosine threshold (0.45) is a starting point only. Calibrate it with your own positive and negative examples.

## Windows setup (PowerShell)

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
streamlit run app.py
```

If PowerShell blocks activation, use Command Prompt:
```bat
py -3.11 -m venv .venv
.venv\Scripts\activate.bat
python -m pip install --upgrade pip
pip install -r requirements.txt
streamlit run app.py
```

On first use, InsightFace downloads its model pack. Internet access is required for this first download.

## How to use
1. Open the local Streamlit URL shown in the terminal (usually `http://localhost:8501`).
2. In **Register a person**, enter a name.
3. Upload multiple individual photos of that person, or choose camera capture, add several camera-photo slots, and register the captured photos together.
4. Register your own face first.
5. Go to **Live recognition** and click **Launch live recognition window**.
6. In the OpenCV window, press `Q` to stop.
7. To add your instructor later, register their name and upload their photos or capture a camera photo. No model retraining is needed.
8. Use **Registered people** to see embedding counts or delete a person's embeddings.

## Database
`faces.db` is created automatically in this folder. It contains names and numeric face embeddings. Treat it as sensitive data. Deleting a person in the dashboard removes their embeddings from this database.

## Troubleshooting
- Webcam unavailable: close Zoom/Teams/browser camera use; if needed, edit `cv2.VideoCapture(0)` to `cv2.VideoCapture(1)` in `run_live.py`. The OpenCV live preview is horizontally mirrored for natural selfie-style viewing.
- Poor FPS: edit `det_size=(640, 640)` in `common.py` to `(480, 480)`; this may reduce detection accuracy.
- Recognition errors: try several well-lit photos per person, ensure photos contain exactly one face, and validate the threshold. Don't use a single image as proof of accuracy.
- If installation fails, create a fresh Python 3.10/3.11 environment. Avoid Python 3.14 for this dependency stack until all binary packages support it.


## Performance tuning (updated)
- The detector now uses a 320x320 input and the webcam requests 640x480.
- Live recognition runs detection every 2 frames by default and reuses the previous detection for the intermediate frame. This improves smoothness at the cost of a small amount of visual lag on moving faces.
- The live window displays FPS. For faster updates, run `python run_live.py --process-every 1`; for lower CPU load, use `--process-every 3`.
- If your laptop supports a compatible ONNX Runtime GPU/CUDA setup, GPU inference can improve performance, but it requires installing the matching GPU runtime and CUDA/cuDNN dependencies. The supplied default requirements use CPU ONNX Runtime for easier setup.
