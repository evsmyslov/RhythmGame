from io import BytesIO
from pathlib import Path
import plistlib
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from ios.package_ipa import package


class PackageTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dist = Path(temp.name) / "dist"
        self.app = Path(temp.name) / "Pulsewake.app"
        for directory in (self.dist, self.app / "dist"):
            directory.mkdir(parents=True)
            (directory / "index.html").write_bytes(b"game")
        self.executable = self.app / "Pulsewake"
        self.executable.write_bytes(b"placeholder")
        self.executable.chmod(0o755)
        (self.app / "PkgInfo").write_bytes(b"APPL????")
        (self.app / "Assets.car").write_bytes(b"compiled")
        (self.app / "AppIcon60x60@2x.png").write_bytes(b"icon")
        self.info = self.app / "Info.plist"
        self.info.write_bytes(plistlib.dumps(dict(
            DTPlatformName="iphoneos", CFBundleSupportedPlatforms=["iPhoneOS"],
            CFBundleIdentifier="app.pulsewake.mobile", CFBundleExecutable="Pulsewake",
            CFBundleIcons={"CFBundlePrimaryIcon": {"CFBundleIconName": "AppIcon"}},
            CFBundlePackageType="APPL"
        ), fmt=plistlib.FMT_BINARY))

    def test_preserves_app_and_executable_mode_under_payload(self):
        data = package(self.app, self.dist)
        self.assertEqual(data, package(self.app, self.dist))
        with ZipFile(BytesIO(data)) as ipa:
            self.assertTrue(ipa.getinfo("Payload/").is_dir())
            self.assertTrue(ipa.getinfo("Payload/Pulsewake.app/").is_dir())
            files = [entry.filename for entry in ipa.infolist() if not entry.is_dir()]
            self.assertEqual(len(files), 6)
            for name in files:
                self.assertTrue(name.startswith("Payload/Pulsewake.app/"))
                self.assertEqual(ipa.read(name), (self.app / Path(name).relative_to("Payload/Pulsewake.app")).read_bytes())
            self.assertEqual((ipa.getinfo("Payload/Pulsewake.app/Pulsewake").external_attr >> 16) & 0o777, 0o755)

    def test_preserves_optional_ipad_rendition_from_universal_catalog(self):
        name = "AppIcon76x76@2x~ipad.png"
        (self.app / name).write_bytes(b"rendition")
        with ZipFile(BytesIO(package(self.app, self.dist))) as ipa:
            self.assertEqual(ipa.read("Payload/Pulsewake.app/" + name), b"rendition")

    def test_rejects_empty_catalog_and_missing_primary_icon(self):
        catalog = self.app / "Assets.car"
        catalog.write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "launcher icon"):
            package(self.app, self.dist)
        catalog.write_bytes(b"compiled")
        info = plistlib.loads(self.info.read_bytes())
        del info["CFBundleIcons"]
        self.info.write_bytes(plistlib.dumps(info))
        with self.assertRaisesRegex(ValueError, "launcher icon"):
            package(self.app, self.dist)

    def test_rejects_simulator(self):
        info = plistlib.loads(self.info.read_bytes())
        info.update(DTPlatformName="iphonesimulator", CFBundleSupportedPlatforms=["iPhoneSimulator"])
        self.info.write_bytes(plistlib.dumps(info))
        with self.assertRaisesRegex(ValueError, "device app"):
            package(self.app, self.dist)

    def test_rejects_profile_signature_debug_and_extra_assets(self):
        for name in ("embedded.mobileprovision", "_CodeSignature/CodeResources",
                     "Pulsewake.debug.dylib", "AppIcon-extra.png", "AppIcon76x76@2x~ipad.png.bak", "dist/extra.js"):
            with self.subTest(name=name):
                path = self.app / name
                path.parent.mkdir(exist_ok=True)
                path.write_bytes(b"unexpected")
                with self.assertRaisesRegex(ValueError, "bundle files"):
                    package(self.app, self.dist)
                path.unlink()

    def test_rejects_changed_game(self):
        (self.app / "dist" / "index.html").write_bytes(b"stale")
        with self.assertRaisesRegex(ValueError, "dist/index.html"):
            package(self.app, self.dist)

    def test_rejects_symlink(self):
        (self.app / "link").symlink_to(self.info)
        with self.assertRaisesRegex(ValueError, "symlink"):
            package(self.app, self.dist)

    def test_rejects_non_executable(self):
        self.executable.chmod(0o644)
        with self.assertRaisesRegex(ValueError, "permission"):
            package(self.app, self.dist)
