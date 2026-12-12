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
        self.info = self.app / "Info.plist"
        self.info.write_bytes(plistlib.dumps(dict(
            DTPlatformName="iphoneos", CFBundleSupportedPlatforms=["iPhoneOS"],
            CFBundleIdentifier="app.pulsewake.mobile", CFBundleExecutable="Pulsewake",
            CFBundlePackageType="APPL"
        ), fmt=plistlib.FMT_BINARY))

    def test_preserves_app_and_executable_mode_under_payload(self):
        data = package(self.app, self.dist)
        self.assertEqual(data, package(self.app, self.dist))
        with ZipFile(BytesIO(data)) as ipa:
            self.assertTrue(ipa.getinfo("Payload/").is_dir())
            self.assertTrue(ipa.getinfo("Payload/Pulsewake.app/").is_dir())
            files = [entry.filename for entry in ipa.infolist() if not entry.is_dir()]
            self.assertEqual(len(files), 4)
            for name in files:
                self.assertTrue(name.startswith("Payload/Pulsewake.app/"))
                self.assertEqual(ipa.read(name), (self.app / Path(name).relative_to("Payload/Pulsewake.app")).read_bytes())
            self.assertEqual((ipa.getinfo("Payload/Pulsewake.app/Pulsewake").external_attr >> 16) & 0o777, 0o755)

    def test_rejects_simulator(self):
        info = plistlib.loads(self.info.read_bytes())
        info.update(DTPlatformName="iphonesimulator", CFBundleSupportedPlatforms=["iPhoneSimulator"])
        self.info.write_bytes(plistlib.dumps(info))
        with self.assertRaisesRegex(ValueError, "device app"):
            package(self.app, self.dist)

    def test_rejects_profile_signature_debug_and_extra_assets(self):
        for name in ("embedded.mobileprovision", "_CodeSignature/CodeResources",
                     "Pulsewake.debug.dylib", "dist/extra.js"):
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
