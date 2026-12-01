"""Prepare the pinned CC BY 4.0 Groove MIDI Dataset v1 test performances for PW-020."""
import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile

import mido

SAMPLE_RATE = 16000
MANIFEST = Path(__file__).resolve().parents[1] / "tests/fixtures/groove-v1.csv"


def grouped_attacks(midi, frames):
    """Group drum note-ons within 30 ms of the first attack, taking peak velocity."""
    clock = 0.0
    attacks = []
    count = 0
    outside = 0
    score = mido.MidiFile(file=io.BytesIO(midi))
    # All twenty selected performances have one fixed-tempo map starting at tick zero.
    tempo_events = []
    ticks = 0
    for message in mido.merge_tracks(score.tracks):
        ticks += message.time
        if message.type == "set_tempo":
            tempo_events.append((ticks, message.tempo))
    if len(tempo_events) != 1 or tempo_events[0][0] != 0:
        raise ValueError("Expected one MIDI tempo starting at tick zero")
    quarter_microseconds = tempo_events[0][1]
    for message in score:
        clock += message.time
        if message.type != "note_on" or message.velocity == 0 or message.channel != 9:
            continue
        count += 1
        frame = round(clock * SAMPLE_RATE)
        if frame >= frames:
            outside += 1
            continue
        if attacks and frame - attacks[-1][0] <= 480:
            attacks[-1][1] = max(attacks[-1][1], message.velocity)
        else:
            attacks.append([frame, message.velocity])
    return attacks, count, outside, quarter_microseconds


def checked_member(archive, filename, digest):
    data = archive.read("groove/" + filename)
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("Source SHA-256 mismatch for " + filename)
    return data


def prepare(archive_path, output):
    output.mkdir(parents=True, exist_ok=True)
    index = []
    with ZipFile(archive_path) as archive, MANIFEST.open() as selection:
        metadata = {row["id"]: row for row in csv.DictReader(archive.read("groove/info.csv").decode().splitlines())}
        for choice in csv.DictReader(selection):
            track = metadata[choice["id"]]
            midi = checked_member(archive, track["midi_filename"], choice["midi_sha256"])
            wav = checked_member(archive, track["audio_filename"], choice["wav_sha256"])
            filename = track["id"].replace("/", "-") + ".f32le"
            pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-af",
                                  "pan=mono|c0=0.7*c0+0.3*c1", "-ar", str(SAMPLE_RATE),
                                  "-f", "f32le", "pipe:1"], input=wav, stdout=subprocess.PIPE, check=True).stdout
            frames = len(pcm) // 4
            attacks, count, outside, quarter_us = grouped_attacks(midi, frames)
            if not attacks:
                raise ValueError("No MIDI attack inside " + track["id"])
            (output / filename).write_bytes(pcm)
            index.append({"id": track["id"], "style": track["style"], "bpm": int(track["bpm"]),
                          "pcm": filename, "frames": frames, "quarterUs": quarter_us, "noteOns": count, "outside": outside, "attacks": attacks})
    (output / "index.json").write_text(json.dumps({"sampleRate": SAMPLE_RATE, "tracks": index}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    prepare(args.archive, args.output)
