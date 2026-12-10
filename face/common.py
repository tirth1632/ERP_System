import sqlite3
from pathlib import Path
import cv2
import numpy as np
from insightface.app import FaceAnalysis

ROOT = Path(__file__).resolve().parent
DB_PATH = ROOT / "faces.db"

# buffalo_l includes a detector and recognition model. The first run downloads
# the model pack into InsightFace's local model cache.
_face_app = None

def get_face_app():
    global _face_app
    if _face_app is None:
        providers = ["CPUExecutionProvider"]
        _face_app = FaceAnalysis(name="buffalo_l", providers=providers)
        _face_app.prepare(ctx_id=-1, det_size=(320, 320))
    return _face_app

def init_db():
    with sqlite3.connect(DB_PATH) as con:
        con.execute("""
            CREATE TABLE IF NOT EXISTS embeddings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                person_name TEXT NOT NULL,
                embedding BLOB NOT NULL,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )
        """)
        con.execute("CREATE INDEX IF NOT EXISTS idx_person_name ON embeddings(person_name)")

def extract_embeddings(image_bgr):
    app = get_face_app()
    faces = app.get(image_bgr)
    results = []
    for face in faces:
        emb = np.asarray(face.normed_embedding, dtype=np.float32)
        bbox = np.asarray(face.bbox, dtype=int).tolist()
        results.append({"embedding": emb, "bbox": bbox, "det_score": float(face.det_score)})
    return results

def add_embedding(name, embedding):
    name = name.strip()
    if not name:
        raise ValueError("Name cannot be empty.")
    vec = np.asarray(embedding, dtype=np.float32)
    # Store a normalized vector as raw float32 bytes.
    norm = np.linalg.norm(vec)
    if norm == 0:
        raise ValueError("Invalid zero-length embedding.")
    vec = vec / norm
    with sqlite3.connect(DB_PATH) as con:
        con.execute(
            "INSERT INTO embeddings(person_name, embedding) VALUES (?, ?)",
            (name, sqlite3.Binary(vec.tobytes()))
        )

def list_people():
    with sqlite3.connect(DB_PATH) as con:
        rows = con.execute("""
            SELECT person_name, COUNT(*) FROM embeddings
            GROUP BY person_name ORDER BY person_name COLLATE NOCASE
        """).fetchall()
    return rows

def delete_person(name):
    with sqlite3.connect(DB_PATH) as con:
        con.execute("DELETE FROM embeddings WHERE person_name = ?", (name,))

def load_gallery():
    with sqlite3.connect(DB_PATH) as con:
        rows = con.execute("SELECT person_name, embedding FROM embeddings").fetchall()
    gallery = []
    for name, blob in rows:
        vec = np.frombuffer(blob, dtype=np.float32).copy()
        norm = np.linalg.norm(vec)
        if norm > 0:
            gallery.append((name, vec / norm))
    return gallery

def match_embedding(query_embedding, gallery, threshold=0.45):
    if not gallery:
        return "Unknown", 0.0
    q = np.asarray(query_embedding, dtype=np.float32)
    qnorm = np.linalg.norm(q)
    if qnorm == 0:
        return "Unknown", 0.0
    q = q / qnorm

    # Keep the strongest score per registered person.
    best_by_person = {}
    for name, ref in gallery:
        score = float(np.dot(q, ref))
        if score > best_by_person.get(name, -1.0):
            best_by_person[name] = score
    best_name, best_score = max(best_by_person.items(), key=lambda item: item[1])
    if best_score >= float(threshold):
        return best_name, best_score
    return "Unknown", best_score
