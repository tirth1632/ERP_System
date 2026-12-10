import io
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np
import streamlit as st
from PIL import Image

from common import (
    ROOT, init_db, extract_embeddings, add_embedding,
    list_people, delete_person
)

st.set_page_config(page_title="Real-Time Face Recognition", page_icon="👤", layout="wide")
init_db()

st.title("Real-Time Face Recognition")
st.caption("ArcFace embeddings + cosine similarity • Local laptop application")

with st.sidebar:
    st.header("Settings")
    st.info(
        "This starter app uses a pretrained ArcFace recognition model. "
        "Registering a person adds their embeddings to the local database; "
        "it does not retrain ArcFace."
    )
    threshold = st.slider(
        "Recognition threshold", min_value=0.20, max_value=0.80,
        value=0.45, step=0.01,
        help="Starting value only. Calibrate with your own validation photos."
    )
    st.caption("Threshold is passed to the live-recognition window.")

tab_enroll, tab_live, tab_people, tab_help = st.tabs(
    ["Register a person", "Live recognition", "Registered people", "Setup & notes"]
)

with tab_enroll:
    st.subheader("Add a person's face")
    name = st.text_input("Person's name", placeholder="e.g. Tirth Patel")
    method = st.radio("Registration method", ["Upload photos", "Capture from camera"], horizontal=True)

    if method == "Upload photos":
        uploads = st.file_uploader(
            "Upload clear photos of ONE person (you can select multiple)",
            type=["jpg", "jpeg", "png", "webp"],
            accept_multiple_files=True
        )
        st.caption("Use several different angles and lighting conditions. Avoid group photos.")
        if st.button("Register uploaded photos", type="primary", disabled=not name.strip() or not uploads):
            added, skipped = 0, []
            for upload in uploads:
                try:
                    pil = Image.open(io.BytesIO(upload.getvalue())).convert("RGB")
                    rgb = np.array(pil)
                    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
                    found = extract_embeddings(bgr)
                    if len(found) != 1:
                        skipped.append(f"{upload.name}: expected 1 face, found {len(found)}")
                        continue
                    add_embedding(name, found[0]["embedding"])
                    added += 1
                except Exception as exc:
                    skipped.append(f"{upload.name}: {exc}")
            if added:
                st.success(f"Added {added} face embedding(s) for {name.strip()}.")
            if skipped:
                st.warning("Some photos were skipped:\n\n" + "\n\n".join(skipped))
            st.rerun()

    else:
        st.caption("Capture several photos one at a time. Each captured photo is kept on this page until you register them.")
        if "camera_photo_slots" not in st.session_state:
            st.session_state.camera_photo_slots = 1

        col_add, col_reset = st.columns([1, 1])
        with col_add:
            if st.button("＋ Add another camera photo", key="add_camera_slot"):
                st.session_state.camera_photo_slots = min(
                    st.session_state.camera_photo_slots + 1, 10
                )
                st.rerun()
        with col_reset:
            if st.button("Clear captured photos", key="clear_camera_photos"):
                for i in range(10):
                    st.session_state.pop(f"enroll_camera_{i}", None)
                st.session_state.camera_photo_slots = 1
                st.rerun()

        camera_images = []
        for i in range(st.session_state.camera_photo_slots):
            photo = st.camera_input(
                f"Capture photo {i + 1}",
                key=f"enroll_camera_{i}"
            )
            if photo is not None:
                camera_images.append((i, photo))

        st.caption(f"Captured {len(camera_images)} photo(s). Register when you have enough varied images.")

        if st.button(
            "Register captured photos",
            type="primary",
            disabled=not name.strip() or not camera_images
        ):
            added, skipped = 0, []
            for i, photo in camera_images:
                try:
                    pil = Image.open(io.BytesIO(photo.getvalue())).convert("RGB")
                    bgr = cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)
                    found = extract_embeddings(bgr)
                    if len(found) != 1:
                        skipped.append(f"Camera photo {i + 1}: expected 1 face, found {len(found)}")
                        continue
                    add_embedding(name, found[0]["embedding"])
                    added += 1
                except Exception as exc:
                    skipped.append(f"Camera photo {i + 1}: {exc}")
            if added:
                st.success(f"Added {added} embedding(s) for {name.strip()}.")
            if skipped:
                st.warning("Some photos were skipped:\n\n" + "\n\n".join(skipped))
            if added:
                for i in range(10):
                    st.session_state.pop(f"enroll_camera_{i}", None)
                st.session_state.camera_photo_slots = 1
                st.rerun()

with tab_live:
    st.subheader("Start the live camera")
    st.write(
        "Click the button to open a separate OpenCV camera window on this laptop. "
        "The Streamlit dashboard stays open in your browser."
    )
    st.markdown("- Press **Q** in the camera window to stop.\n- Faces not matching a registered identity above the threshold are labeled **Unknown**.")
    if st.button("Launch live recognition window", type="primary"):
        script = ROOT / "run_live.py"
        try:
            subprocess.Popen(
                [sys.executable, str(script), "--threshold", str(threshold)],
                cwd=str(ROOT)
            )
            st.success("Live recognition launched. Check your desktop for the OpenCV camera window.")
        except Exception as exc:
            st.error(f"Could not launch camera window: {exc}")

with tab_people:
    st.subheader("Registered identities")
    people = list_people()
    if not people:
        st.info("No faces registered yet. Add a person in the Register tab.")
    else:
        for person_name, count in people:
            left, mid, right = st.columns([3, 1, 1])
            left.write(f"**{person_name}**")
            mid.write(f"{count} embedding(s)")
            if right.button("Delete", key=f"delete_{person_name}"):
                delete_person(person_name)
                st.success(f"Deleted stored embeddings for {person_name}.")
                st.rerun()

with tab_help:
    st.subheader("First-run checklist")
    st.markdown("""
1. Install the dependencies listed in `requirements.txt`.
2. Run `streamlit run app.py`.
3. Register yourself with several clear photos.
4. Open **Live recognition** and launch the camera.
5. To add your instructor later, return to **Register a person**, enter their name, and upload photos or take a camera photo.
6. Run live recognition again; new registrations are available immediately because the gallery is loaded from the database.

**Privacy:** Get clear consent before enrolling anyone. Face embeddings are biometric data. Keep `faces.db` private and delete registrations when no longer needed.

**Accuracy:** The threshold shown is only a starting point, not a universal value. Test with registered and unregistered people in your actual lighting/camera setup and adjust it to reduce false matches.
""")
    st.subheader("Troubleshooting")
    st.markdown("""
- **Camera window does not open:** close other camera apps and try changing camera index `0` to `1` in `run_live.py`.
- **First launch is slow:** InsightFace downloads the model pack on first use; internet is needed once.
- **No face detected:** improve lighting, face the camera, move closer, and avoid strong blur.
- **Import/runtime errors:** use Python 3.10 or 3.11 in a clean virtual environment.
""")
