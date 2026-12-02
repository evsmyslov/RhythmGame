"""Prepare the PW-020 selection from an extracted MusicNet release and its metadata."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

MANIFEST = Path(__file__).resolve().parents[1] / "tests/fixtures/musicnet-ensembles.csv"
METADATA_SHA256 = "1308d938bafb594e3b0471f2bdda3630da352f881857f265f92114cf398de7ca"
METADATA_URL = "https://zenodo.org/records/5120004/files/musicnet_metadata.csv?download=1"
MIRROR = "https://huggingface.co/datasets/DreamyWanderer/MusicNet/resolve/15078b3037afe83bdcacb9cea14232e4debffd2b"
SOURCE_RATE = 44100
RATE = 16000


def verify(path, digest):
    hasher = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            hasher.update(block)
    if hasher.hexdigest() != digest:
        raise ValueError("MusicNet SHA-256 mismatch for " + str(path))


def obtain(path, digest, url, fetch):
    if path.exists() or not fetch:
        verify(path, digest)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temporary = Path(temp.name)
    try:
        with urlopen(url, timeout=60) as response, temporary.open("wb") as target:
            shutil.copyfileobj(response, target)
        verify(temporary, digest)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def group_onsets(source_frames, pcm_frames):
    groups = []
    outside = 0
    for source in sorted(source_frames):
        frame = round(source * RATE / SOURCE_RATE)
        if frame < 0 or frame >= pcm_frames:
            outside += 1
        elif not groups or frame - groups[-1] > 480:
            groups.append(frame)
    return groups, outside


def prepare(directory, metadata_file, output, fetch, manifest):
    obtain(metadata_file, METADATA_SHA256, METADATA_URL, fetch)
    with metadata_file.open() as source:
        metadata = {row["id"]: row for row in csv.DictReader(source)}
    output.mkdir(parents=True, exist_ok=True)
    tracks = []
    with manifest.open() as selection:
        for selected in csv.DictReader(selection):
            ident, split = selected["id"], selected["split"]
            metadata_row = metadata[ident]
            labels = directory / (split + "_labels") / (ident + ".csv")
            audio = directory / (split + "_data") / (ident + ".wav")
            url = f"{MIRROR}/data/{split}/{ident}"
            obtain(labels, selected["labels_sha256"], url + ".csv?download=true", fetch)
            obtain(audio, selected["wav_sha256"], url + ".wav?download=true", fetch)
            stream = json.loads(subprocess.check_output([
                "ffprobe", "-v", "error", "-select_streams", "a:0",
                "-show_entries", "stream=channels,sample_rate", "-of", "json", str(audio)
            ]))["streams"][0]
            if int(stream["sample_rate"]) != SOURCE_RATE or stream["channels"] != 1:
                raise ValueError("MusicNet labels require the original mono 44.1 kHz recording")
            name = "musicnet-" + ident + ".f32le"
            with (output / name).open("wb") as target:
                subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", str(audio),
                                "-ar", str(RATE), "-f", "f32le", "pipe:1"], stdout=target, check=True)
            frames = (output / name).stat().st_size // 4
            with labels.open() as source:
                notes = list(csv.DictReader(source))
            onsets, outside = group_onsets((int(n["start_time"]) for n in notes), frames)
            tracks.append({
                "id": "musicnet/" + ident, "split": split, "ensemble": metadata_row["ensemble"],
                "title": " · ".join(metadata_row[k] for k in ("composer", "composition", "movement")),
                "source": metadata_row["source"], "pcm": name, "frames": frames, "noteCount": len(notes),
                "outside": outside, "onsetFrames": onsets, "accentFrames": None, "beatFrames": None,
            })
    (output / "index.json").write_text(json.dumps({"corpus": "musicnet", "sampleRate": RATE, "tracks": tracks}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="MusicNet directory containing train_data, test_labels, etc.")
    parser.add_argument("metadata", type=Path, help="Official musicnet_metadata.csv")
    parser.add_argument("output", type=Path)
    parser.add_argument("--fetch", action="store_true", help="Fetch only missing pinned originals, then verify all hashes")
    parser.add_argument("--manifest", type=Path, default=MANIFEST, help="Pinned selection of recording and label hashes")
    args = parser.parse_args()
    prepare(args.directory, args.metadata, args.output, args.fetch, args.manifest)
