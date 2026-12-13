"""Check that an Android build contains exactly the web client that was tested."""
import argparse
import hashlib
import re
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

def check_manifest(aapt, path):
    def dump(*args):
        return subprocess.check_output([aapt, "dump", *args], text=True)

    permissions = dump("permissions", path)
    if "package: app.pulsewake.mobile" not in permissions.splitlines():
        sys.exit("Unexpected Android application ID")
    requested = re.findall(r"^uses-permission[^:]*: name='([^']+)'", permissions, re.M)
    if sorted(requested) != ["android.permission.INTERNET", "android.permission.VIBRATE"]:
        sys.exit(f"Unexpected Android permissions: {requested}")
    tree = dump("xmltree", path, "AndroidManifest.xml")
    for flag in ["debuggable", "testOnly", "allowBackup", "usesCleartextTraffic"]:
        fields = [line for line in tree.splitlines() if "A: android:" + flag + "(" in line]
        if not fields and flag in ("debuggable", "testOnly"):
            continue  # These default to false when omitted.
        if len(fields) != 1 or not fields[0].endswith("=(type 0x12)0x0"):
            sys.exit("Expected Android manifest flag disabled: " + flag)
    print("Compiled manifest verified: app.pulsewake.mobile, INTERNET + VIBRATE, release flags")


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("apk", type=Path)
parser.add_argument("--aapt", type=Path, help="Check the compiled manifest with Android Build Tools")
args = parser.parse_args()
root = Path(__file__).resolve().parents[1] / "dist"
apk = args.apk
if args.aapt:
    check_manifest(args.aapt, apk)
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
