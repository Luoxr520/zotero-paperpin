"""Read a single JSON request from stdin. Offline only. No screenshot files or server."""
import base64
import contextlib
import io
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
MODELS = ROOT / "models"
os.environ.update(HF_HUB_OFFLINE="1", HF_HOME=str(ROOT / "cache" / "hf"),
                  TOKENIZERS_PARALLELISM="false", OMP_NUM_THREADS="2")

def offline(event, args):
    if event in {"socket.connect", "socket.getaddrinfo", "socket.sendto"}:
        raise PermissionError("Local recognition only")

sys.addaudithook(offline)

def recognize(data):
    from PIL import Image, ImageOps
    names = ["image_resizer.onnx", "encoder.onnx", "decoder.onnx", "tokenizer.json"]
    paths = [MODELS / n for n in names]
    if not all(p.is_file() for p in paths):
        raise FileNotFoundError
    with Image.open(io.BytesIO(base64.b64decode(data, validate=True)), formats=["PNG"]) as im:
        if im.width * im.height > 12_000_000 or min(im.size) < 6:
            raise ValueError
        rgba = im.convert("RGBA")
        gray = Image.new("L", im.size, 255)
        gray.paste(rgba.convert("L"), mask=rgba.getchannel("A"))
    low, high = gray.getextrema()
    if high - low < 10:
        raise ValueError
    if gray.resize((1, 1)).getpixel((0, 0)) < 120:
        gray = ImageOps.invert(gray)
    gray = ImageOps.autocontrast(gray)
    gray.thumbnail((2048, 720), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    ImageOps.expand(gray, border=12, fill=255).convert("RGB").save(buf, "PNG")
    from rapid_latex_ocr import LaTeXOCR
    ocr = LaTeXOCR(image_resizer_path=str(paths[0]), encoder_path=str(paths[1]),
                   decoder_path=str(paths[2]), tokenizer_json=str(paths[3]))
    latex, _ = ocr(buf.getvalue())
    return latex.strip()

def main():
    raw = sys.stdin.buffer.read(12_000_001)
    if len(raw) > 12_000_000:
        return {"error": "size"}
    request = json.loads(raw)
    latex = recognize(request["png"]) if "png" in request else request.get("latex", "").strip()
    if not latex or len(latex) > 4096:
        return {"error": "empty"}
    from latex2mathml.converter import convert
    try:
        xml = convert(latex, display="block")
        if len(xml) > 150000:
            xml = ""
    except Exception:
        xml = ""
    return {"latex": latex, "mathml": xml}

if __name__ == "__main__":
    try:
        with contextlib.redirect_stdout(sys.stderr):
            result = main()
    except (FileNotFoundError, ImportError, OSError) as exc:
        result = {"error": "install", "kind": type(exc).__name__}
    except Exception as exc:
        result = {"error": "recognize", "kind": type(exc).__name__}
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=True).encode("ascii"))
