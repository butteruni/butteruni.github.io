"""Prepare the files used by the WebGL viewer and optionally upload them to GCS."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

SOURCE = Path(__file__).resolve().parents[1] / "source" / "peanut-data"


def prepare(dest):
    for game in ("zzz", "genshin", "endfield"):
        source, output = SOURCE / game, dest / game
        model = json.loads((source / "model.json").read_text(encoding="utf-8"))
        output.mkdir(parents=True)
        # The runtime needs the material layout but not the exporter's audit data.
        for field in ("capture", "meshSource", "drawManifest", "lightingManifest", "occlusion"):
            model.pop(field, None)
        for part in model["parts"]:
            for field in ("material", "event", "colorEvent", "lightingEvent", "lightingSlots"):
                part.pop(field, None)
            for texture in part["maps"].values():
                if texture not in model["textures"]:
                    raise ValueError(f"Missing texture {texture}")
        model["post"].pop("source", None)
        for desc in model["textures"].values():
            desc.pop("source", None)
        for file in ["mesh.bin", *model["textures"]]:
            if Path(file).name != file or Path(file).suffix not in {".png", ".f16", ".bin"}:
                raise ValueError(f"Unexpected asset path: {file}")
            shutil.copyfile(source / file, output / file)
        (output / "model.json").write_bytes(json.dumps(
            model, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8"))
    digest = hashlib.sha256()
    for file in sorted(p for p in dest.rglob("*") if p.is_file()):
        digest.update(file.relative_to(dest).as_posix().encode("utf-8") + b"\0")
        digest.update(hashlib.sha256(file.read_bytes()).digest())
    return "peanut/" + digest.hexdigest()[:20]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upload", action="store_true", help="Upload the prepared bundle")
    parser.add_argument("--bucket", default=os.getenv("GCS_BUCKET", ""))
    parser.add_argument("--output", type=Path, help="Keep a copy in a new local directory")
    args = parser.parse_args()
    if args.upload and not re.fullmatch(r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", args.bucket):
        parser.error("Supply a bucket name with --bucket or GCS_BUCKET")
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        version = prepare(folder)
        print(version, flush=True)
        if args.output:
            shutil.copytree(folder, args.output)
        if args.upload:
            cli = shutil.which("gcloud")
            if not cli and os.name == "nt":
                cli = Path(os.environ["LOCALAPPDATA"]) / "Google/Cloud SDK/google-cloud-sdk/bin/gcloud.cmd"
            if not cli or not Path(cli).is_file():
                parser.error("Install the Google Cloud CLI or add it to PATH")
            subprocess.run([str(cli), "storage", "rsync", "-r", str(folder),
                            f"gs://{args.bucket}/{version}/", "--no-clobber",
                            "--cache-control=public,max-age=31536000,immutable"], check=True)
            print(f"https://storage.googleapis.com/{args.bucket}/{version}/")


if __name__ == "__main__":
    main()
