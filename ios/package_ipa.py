"""Package the unsigned Pulsewake device build for local development signing."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path, PurePosixPath
import plistlib
import stat
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = "Payload/Pulsewake.app/"
DIST = Path(__file__).resolve().parents[1] / "dist"


def package(app: Path, dist: Path) -> bytes:
    """Keep the payload limited to the device executable, metadata and tested game."""
    files = {}
    for path in app.rglob("*"):
        if path.is_symlink():
            raise ValueError(f"Unexpected symlink: {path}")
        if path.is_file():
            files[path.relative_to(app).as_posix()] = path

    assets = {"dist/" + p.relative_to(dist).as_posix(): p for p in dist.rglob("*") if p.is_file()}
    # The universal iOS icon can emit an iPad PNG even for an iPhone-only target.
    renditions = files.keys() & {
        "AppIcon60x60@2x.png", "AppIcon60x60@3x.png", "AppIcon76x76@2x~ipad.png"
    }
    expected = {"Pulsewake", "Info.plist", "PkgInfo", "Assets.car"} | assets.keys() | renditions
    if files.keys() != expected or "dist/index.html" not in assets:
        raise ValueError(f"Unexpected or missing bundle files: {sorted(expected ^ files.keys())}")

    info = plistlib.loads(files["Info.plist"].read_bytes())
    if (info.get("DTPlatformName") != "iphoneos"
            or info.get("CFBundleSupportedPlatforms") != ["iPhoneOS"]
            or info.get("CFBundleIdentifier") != "app.pulsewake.mobile"
            or info.get("CFBundleExecutable") != "Pulsewake"
            or info.get("CFBundlePackageType") != "APPL"):
        raise ValueError("Expected the Pulsewake device app")
    icon = info.get("CFBundleIcons", {}).get("CFBundlePrimaryIcon", {})
    if icon.get("CFBundleIconName") != "AppIcon" or not files["Assets.car"].stat().st_size:
        raise ValueError("Missing launcher icon")
    if not files["Pulsewake"].stat().st_mode & stat.S_IXUSR:
        raise ValueError("Missing executable permission on Pulsewake")

    # Use stable dates and Unix permissions even when Xcode runs under another umask.
    data = BytesIO()
    names = {ROOT + name for name in expected}
    dirs = {str(parent) + "/" for name in names for parent in PurePosixPath(name).parents
            if parent != PurePosixPath(".")}
    with ZipFile(data, "w") as ipa:
        for directory in sorted(dirs):
            entry = ZipInfo(directory)
            entry.create_system = 3
            entry.external_attr = ((stat.S_IFDIR | 0o755) << 16) | 0x10
            ipa.writestr(entry, b"")
        for name in sorted(files):
            entry = ZipInfo(ROOT + name)
            entry.create_system = 3
            mode = 0o755 if name == "Pulsewake" else 0o644
            entry.external_attr = (stat.S_IFREG | mode) << 16
            ipa.writestr(entry, files[name].read_bytes(), compress_type=ZIP_DEFLATED)

    # Read the actual payload back. Compare every bundled web asset to the
    # checkout, not just to the app copied by the Xcode resources phase.
    with ZipFile(data) as ipa:
        if sorted(ipa.namelist()) != sorted(dirs | names):
            raise ValueError("Incorrect IPA layout")
        for name, path in files.items():
            if ipa.read(ROOT + name) != assets.get(name, path).read_bytes():
                raise ValueError(f"IPA content mismatch: {name}")
        if not (ipa.getinfo(ROOT + "Pulsewake").external_attr >> 16) & stat.S_IXUSR:
            raise ValueError("IPA lost executable permission")
    return data.getvalue()


if __name__ == "__main__":
    if len(sys.argv) != 3 or Path(sys.argv[2]).suffix != ".ipa":
        sys.exit("Usage: python3 ios/package_ipa.py /path/to/Pulsewake.app output.ipa")
    payload = package(Path(sys.argv[1]), DIST)
    with Path(sys.argv[2]).open("xb") as output:
        output.write(payload)
    print("Unsigned IPA SHA-256", sha256(payload).hexdigest())
