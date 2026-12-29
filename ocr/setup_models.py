"""Provision only the four upstream RapidLaTeXOCR data files. No paper input."""
import hashlib
import io
import json
from pathlib import Path
import base64
import subprocess
import sys
import shutil
import urllib.request
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
URL = "https://github.com/RapidAI/RapidLaTeXOCR/releases/download/v0.0.0/"
HASHES = {
    "decoder.onnx": "bd695497bf1b22279b7626f5916c79226e1e244c84355f8da7edfd2d921d0072",
    "encoder.onnx": "01bf5dc25539ca0cd5b1bd29296ea495977a6ba5f629dc4178277809d26e5e7d",
    "image_resizer.onnx": "e0b075c39700f64d50400f39c8fc186bbb3b5d84d31864008313f376603aca9d",
    "tokenizer.json": "1dc27b18d6a518d0d5ff3f4bb7bd98521fe80ad39e5b2a246d4109f1bb9d5019"
}

def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def setup():
    folder = ROOT / "models"
    folder.mkdir(exist_ok=True)
    for name, expected in HASHES.items():
        target = folder / name
        if target.exists() and digest(target) == expected:
            continue
        print("Downloading", name, flush=True)
        tmp = target.with_suffix(".partial")
        with urllib.request.urlopen(URL + name, timeout=90) as response, tmp.open("wb") as out:
            shutil.copyfileobj(response, out)
        if digest(tmp) != expected:
            raise ValueError("Unexpected SHA-256 for " + name)
        tmp.replace(target)
    image = Image.new("RGB", (360, 104), "white")
    try:
        font = ImageFont.truetype("timesi.ttf", 60)
    except OSError:
        font = ImageFont.load_default(size=54)
    ImageDraw.Draw(image).text((15, 10), "x + y = 2", fill="black", font=font)
    data = io.BytesIO()
    image.save(data, format="PNG")
    request = json.dumps({"png": base64.b64encode(data.getvalue()).decode()}).encode()
    p = subprocess.run([sys.executable, "-I", "-B", str(ROOT / "worker.py")],
                       input=request, stdout=subprocess.PIPE, timeout=100, check=True)
    result = json.loads(p.stdout)
    if not result.get("latex") or not result.get("mathml"):
        raise RuntimeError("Self-test failed: " + str(result.get("error", "missing preview")))
    print("OCR_TEST", ascii(result["latex"]))
    (ROOT / "paperpin-engine.json").write_text('{"engine":"paperpin-ocr","protocol":1}', encoding="utf-8")

if __name__ == "__main__":
    setup()
