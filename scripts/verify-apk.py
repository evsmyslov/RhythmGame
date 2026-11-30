"""Check that an Android build contains exactly the web client that was tested."""
import hashlib
import sys
from pathlib import Path
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1] / "dist"
apk = Path(sys.argv[1])
expected = {path.relative_to(root).as_posix() for path in root.rglob("*") if path.is_file()}
with ZipFile(apk) as archive:
    names = [name.removeprefix("assets/game/") for name in archive.namelist()
             if name.startswith("assets/game/") and not name.endswith("/")]
    if len(names) != len(set(names)) or set(names) != expected:
        sys.exit(f"APK web file list mismatch. Missing {sorted(expected - set(names))}, extra {sorted(set(names) - expected)} or duplicate names")
    for name in sorted(expected):
        if archive.read("assets/game/" + name) != (root / name).read_bytes():
            sys.exit("APK differs from dist/" + name)
    if not archive.getinfo("classes.dex").file_size:
        sys.exit("Empty Android dex")
print(f"{len(expected)} web files verified in {apk.name} ({apk.stat().st_size} bytes)")
print("APK SHA-256", hashlib.sha256(apk.read_bytes()).hexdigest())
