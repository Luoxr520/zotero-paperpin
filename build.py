"""Run python build.py from a checkout. Requires Python 3.9+."""
import hashlib
import json
from pathlib import Path
import zipfile

root = Path(__file__).resolve().parent
src = root / "src"
manifest = json.loads((src / "manifest.json").read_text(encoding="utf-8"))
app = manifest["applications"]["zotero"]
version = manifest["version"]
output = root / "dist"
output.mkdir(exist_ok=True)
xpi = output / f"PaperPin-{version}.xpi"

with zipfile.ZipFile(xpi, "w") as z:
    for name in ["manifest.json", "bootstrap.js", "pin.svg", "LICENSE"]:
        f = root / name if name == "LICENSE" else src / name
        info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        z.writestr(info, f.read_bytes().replace(b"\r\n", b"\n"))

with zipfile.ZipFile(xpi) as z:
    assert z.testzip() is None
    assert json.loads(z.read("manifest.json")) == manifest

digest = hashlib.sha256(xpi.read_bytes()).hexdigest()
url = app["update_url"].rsplit("/", 1)[0]
update = {
    "version": version,
    "update_link": f"{url}/dist/{xpi.name}",
    "update_hash": f"sha256:{digest}",
    "applications": {"zotero": {k: v for k, v in app.items() if k.startswith("strict_")}},
}
data = {"addons": {app["id"]: {"updates": [update]}}}
(root / "updates.json").write_bytes((json.dumps(data, indent=2) + "\n").encode())
# The optional Windows installer acquires weights only during local setup.
helper = output / f"PaperPin-OCR-Windows-x64-{version}.zip"
with zipfile.ZipFile(helper, "w") as z:
    for name in ["Install.cmd", "setup_models.py", "worker.py", "requirements.txt", "README.md", "LICENSE"]:
        f = root / name if name == "LICENSE" else root / "ocr" / name
        info = zipfile.ZipInfo("PaperPin-OCR/" + name, date_time=(2026, 1, 1, 0, 0, 0))
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        content = f.read_bytes().replace(b"\r\n", b"\n")
        if name.endswith(".cmd"):
            content = content.replace(b"\n", b"\r\n")
        z.writestr(info, content)
with zipfile.ZipFile(helper) as z:
    assert z.testzip() is None
checksums = "".join(f"{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.name}\n" for f in (xpi, helper))
(output / "SHA256SUMS.txt").write_bytes(checksums.encode())
print(checksums)
