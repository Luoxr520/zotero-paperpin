"""Run with the installed interpreter in the engine directory."""
import base64
import io
import json
from pathlib import Path
import subprocess
import sys
from PIL import Image, ImageDraw, ImageFont

def call(**request):
    data = subprocess.check_output([sys.executable, "-I", "-B", "worker.py"],
                                   input=json.dumps(request).encode(), timeout=90)
    return json.loads(data)

assert Path("paperpin-engine.json").exists()
assert "mfrac" in call(latex=r"\frac{x^2}{y}")["mathml"]
assert "error" in call(png="not png")
for bg,fg in [("white","black"), ("black","white")]:
    picture = Image.new("RGB", (330, 96), bg)
    font = ImageFont.truetype("timesi.ttf", 55)
    ImageDraw.Draw(picture).text((14, 10), "x + y = 2", font=font, fill=fg)
    f = io.BytesIO()
    picture.save(f, "PNG")
    result = call(png=base64.b64encode(f.getvalue()).decode())
    print("OCR_TEST", bg, ascii(result))
    assert result["latex"].replace(" ", "") == "x+y=2"
    assert "<math" in result["mathml"]
print("PAPERPIN formula OCR, dark background, fraction preview and invalid image tests passed")

# Check the exact on-device self-test raster and the static Windows bridge
# shipped in the XPI, including spaces in job paths. No document input.
import re
import tempfile
source = (Path(__file__).resolve().parents[1] / "src" / "bootstrap.js").read_text("utf8")
fixture = re.search(r'function testPNG\(\)\{\s*return "data:image/png;base64,([^"]+)"', source).group(1)
bridge = source.split("const LOCAL_BRIDGE=[", 1)[1].split("].join", 1)[0]
bridge = "\n".join(json.loads("[" + bridge + "]"))
assert call(png=fixture)["latex"].replace(" ", "") == "x+y=2"
with tempfile.TemporaryDirectory(prefix="PaperPin job ") as root:
    inp, out = Path(root) / "input.json", Path(root) / "output.json"
    inp.write_text(json.dumps({"png": fixture}), encoding="utf8")
    subprocess.run([sys.executable, "-I", "-B", "-c", bridge,
                    str(Path("worker.py").resolve()), str(inp), str(out)],
                   timeout=90, check=True)
    assert json.loads(out.read_text("utf8"))["latex"].replace(" ", "") == "x+y=2"
print("PAPERPIN fixed probe and compatibility transport passed")
