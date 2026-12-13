"""Export only the static streams and material inputs used by the WebGL viewer."""
import argparse
import json
import math
import shutil
import struct
from pathlib import Path

from PIL import Image

DEST = Path(__file__).resolve().parents[1] / "source/peanut-data"
MODELS = {
    "zzz": "zzz_remielle_passeul/remielle_passeul_capture.gltf",
    "genshin": "gi_marionette_official/marionette_full_official.gltf",
    "endfield": "endfield_luoxi/luoxi_capture.gltf",
}


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def material_inputs(folder, name):
    material = read(folder / "materials" / (name + ".mat.json"))
    preset = material["preset"]
    slots = material["textures"]
    if preset in ("gi", "gilash"):
        # Face_Diffuse occupies Peanut's lightmap slot. Face01_Shadow is data.
        return dict(color=slots["lightmap"], mask=slots["faceSdf"])
    if preset == "gieye":
        return dict(color=slots["diffuse"], mask=slots["lightmap"],
                    detail=slots["giProbe"], iris4=slots["faceSdf"],
                    matcap=slots["rampCool"], sparkle=slots["giMask"],
                    ramp=slots["detailNormal"], packedRamp=slots["rampWarm"])
    if preset.startswith("gi"):
        return dict(color=slots["diffuse"], normal=slots["normal"],
                    mask=slots["lightmap"], ramp=slots["rampWarm"], specular=slots["rampCool"])
    if preset == "zzzEye":
        return dict(color=slots["diffuse"])
    if "normal" not in slots:
        return dict(color=slots["diffuse"], mask=slots["lightmap"])
    maps = dict(color=slots["diffuse"], normal=slots["normal"],
                mask=slots["metallic"], detail=slots["ao"])
    if preset == "zzzWings":
        maps["pattern"] = slots["lightmap"]
    return maps


def gi_constants(blocks, material):
    # Resolve named overrides and aliases the same way as Peanut's style blocks.
    preset = material["preset"]
    keys = ("giBody", preset) if preset == "giBodyCrystal" else (preset,)
    values = {}
    overrides = material.get("params", {})
    for key in keys:
        for param in blocks[key]["parameters"]:
            names = [param["id"], *param.get("aliases", [])]
            values[param["id"]] = next((overrides[n] for n in names if n in overrides), param["default"])
    if preset == "gieye":
        if values["PrimaryDecalTransform"][2] or values["IrisCompositeControls"][0]:
            raise ValueError("Expected the static Marionette eye variant from events 1036 and 10567")
        return dict(eye=values)
    if preset in ("gi", "gilash"):
        lit, shade = values["baseLitColor"], values["baseShadowColor"]
        blend = values["colorBlendControls"][3] if lit[3] else 0
        tint = [a + (b - a) * blend for a, b in zip(shade[:3], lit[:3])]
        return dict(faceTint=[*tint, values["shadowBaseline"][0]])
    threshold = values["toonTerminatorControls"]
    ramp = values["shadowRampBlend"][3] if values["shadowRampControls"][3] else 1
    return dict(terminator=[threshold[2], values["terminatorTransitionControls"][0],
                            ramp, values["flatLightingAndRimTint"][0]],
                metalOverride=[*values["metalSpecularOverride"][:3], values["metalFeatureControls"][2]])


# BasePass -> character lighting event and the shader's material SRVs (space 1).
LIGHTING = {
    453: (706, dict(ramp=2)), 458: (716, dict(ramp=2, detail=1)),
    464: (688, dict(control=2, ramp=3, detail=1)),
    468: (692, dict(control=2, ramp=3, detail=1)),
    472: (696, dict(control=2, ramp=3, detail=1)),
    477: (701, dict(control=2, mask=3, ramp=6)),
    482: (711, dict(ramp=2)),
    487: (721, dict(control=2, ramp=3, detail=1)),
    491: (725, dict(control=2, ramp=3, detail=1)),
    496: (730, dict(ramp=2, detail=1)),
    501: (735, dict(control=4, ramp=6, detail=2)),
    506: (740, dict(control=3, ramp=4, detail=1)),
}


def luoxi_inputs(folder, draw, material, lighting):
    # Use the preview glTF's base-color mapping. For HairB the reflected slot
    # order differs from the HLSL order, and the clip mask is resource 54250.
    textures = {t["slot"]: "capture/" + t["resource"] + ".dds"
                for t in draw["readOnlyResources"]["pixel"] if t["space"] == 1}
    event = draw["eventId"]
    color = material["extras"]["captureTexture"]
    maps = {"color": f"capture/textures/r{color}.png"}
    light_id, bindings = LIGHTING[event]
    stage = next(s for s in lighting[light_id]["stages"] if s["stage"] == "ps")
    srvs = {t["register"]: t["resourceId"] for t in stage["readOnlyResources"] if t["space"] == 1}
    if color not in srvs.values() or f"capture/texture_{color}.dds" not in textures.values():
        raise ValueError(f"Unexpected lighting bindings for Luoxi event {event}")
    maps.update({key: f"capture/texture_{srvs[slot]}.dds" for key, slot in bindings.items()})
    if event not in (453, 458, 477):
        maps["normal"] = textures[2 if event == 506 else 1]
    if event == 506:
        maps["mask"] = textures[3]
        constants = (folder / "capture/programs/506/ps_s1_b0.bin").read_bytes()
        if any(abs(struct.unpack_from("<f", constants, offset)[0] - cutoff) > 1e-5
               for offset, cutoff in [(36, 0.4), (192, 0.3)]):
            raise ValueError("Luoxi hair cutoffs changed, check the fragment shader")
    return maps, dict(lightingEvent=light_id, lightingSlots=bindings)


def remielle_palettes(folder, name, event):
    # Geometry events and the color draws using them can differ.
    if name == "zzz_hair_shadow_blend":
        event = 9402
    event = {11709: 11733, 11789: 11813}.get(event, event)
    face, eye = name.startswith("zzz_face"), name == "zzz_eye"
    slot = 3 if eye or name.endswith("_transparent") else 4
    data = (folder / f"capture/programs/{event}/ps_b{slot}.bin").read_bytes()
    first, count = (44, 1) if eye else (56, 3) if face else (60, 5)
    palette = []
    for start in (first, first + count):
        for i in range(5):
            palette += struct.unpack_from("<3f", data, 16 * (start + min(i, count - 1)))
    def row(i):
        return struct.unpack_from("<4f", data, 16 * i)

    if eye:
        widths, offset = [0.05], 0
    elif face:
        widths, offset = row(110)[1:], row(111)[0]
    elif name.endswith("_transparent"):
        widths, offset = (*row(134)[2:], *row(135)[:3]), row(135)[3]
    else:
        widths, offset = (row(136)[3], *row(137)), row(138)[0]
    for i in range(5):
        palette.extend(row(75 + i)[:3] if not (face or eye) else [0, 0, 0])
    return dict(colorEvent=event, palette=palette, shadowOffset=offset,
                bandWidths=[widths[min(i, len(widths) - 1)] for i in range(5)])


def key_light(game, path):
    assets = path.parents[2]
    if game == "genshin":
        blocks = read(assets / "pipeline/pbr.style-constants.json")["blocks"]
        face = next(block for block in blocks if block["id"] == "gi")
        x, y, z, _ = next(p["default"] for p in face["parameters"] if p["id"] == "primaryKeyLight")
    else:
        scene = read(assets / read(path.with_suffix(".gltf.scene.json"))["scene"])
        # DirectionToLightSource reverses the stored ray propagation vector.
        x, y, z = (-v for v in scene["lighting"]["directional"]["direction"])
    tint = [1, 1, 1] if game == "genshin" else scene["lighting"]["directional"]["color"]
    return dict(color=tint, azimuth=math.degrees(math.atan2(-x, z)),
                elevation=math.degrees(math.atan2(y, math.hypot(x, z))))


def dds_srgb(path):
    with path.open("rb") as file:
        header = file.read(148)
    if header[:4] != b"DDS ":
        raise ValueError(f"Invalid DDS {path}")
    if header[84:88] != b"DX10":
        return False
    # DXGI sRGB variants of RGBA8, BC1/2/3, BGRA8, BGRX8 and BC7.
    return struct.unpack_from("<I", header, 128)[0] in {29, 72, 75, 78, 91, 93, 99}


def export_lut(folder, output, images, lut, file):
    data = lut.read_bytes()
    # DXGI_FORMAT_R16G16B16A16_FLOAT, one 32^3 strip without mip levels.
    if (data[:4] != b"DDS " or data[84:88] != b"DX10"
            or struct.unpack_from("<2I", data, 12) != (32, 1024)
            or struct.unpack_from("<I", data, 128)[0] != 10 or len(data) != 148 + 1024 * 32 * 8):
        raise ValueError(f"Unexpected LUT format: {lut}")
    (output / file).write_bytes(data[148:])
    images[file] = dict(source=lut.relative_to(folder).as_posix(), srgb=False)


def luoxi_post(folder, output, images, capture):
    root = folder / "capture/post-programs"
    manifest = read(root / "1055/manifest.json")
    bloom = read(root / "bloom/manifest.json")
    if (manifest["eventId"] != 1055 or any(Path(m["capture"]).name != capture for m in (manifest, bloom))
            or [e["eventId"] for e in bloom["events"]] != list(range(971, 1036, 4))):
        raise ValueError("Unexpected Luoxi post-process capture or event ordering")
    # Use the file names only. Absolute paths in exported manifests belong to the capture machine.
    lut, = (Path(f["path"]).name for f in manifest["files"] if f.get("resource") == "ResourceId::28244")
    export_lut(folder, output, images, root / "1055" / lut, "grade.f16")

    def row(file, register):
        return struct.unpack_from("<4f", (root / file).read_bytes(), register * 16)

    def post(index):
        return row("1055/ps_b5.bin", index)

    if post(7)[:3] != (1 / 1024, 1 / 32, 31):
        raise ValueError("Unexpected color LUT coordinates")
    blend = post(9)
    return dict(
        source="capture/post-programs/1055/manifest.json",
        exposure=row("1055/ps_b6.bin", 27)[0],
        lutScale=post(7)[3], sharpness=post(24)[0],
        vignetteCenter=post(1), vignetteShape=post(2), vignetteColor=post(4)[:3],
        historyWeight=row("temporal/966/ps_s3_b7.bin", 0)[2],
        bloom=dict(
            exposure=row("bloom/971/cs_b0.bin", 27)[0],
            prefilter=row("bloom/971/cs_b1.bin", 1), threshold=post(10),
            scatter=[row(f"bloom/{event}/cs_b0.bin", 0)[0] for event in range(1007, 1036, 4)],
            intensity=blend[0], attenuation=blend[2], tint=post(11)[:3]))


def marionette_post(path):
    # The static glTF has no scene sidecar. Use the editor configuration and
    # the defaults of BloomPass / FXAAPass for settings absent from config.ini.
    config = path.parents[3] / "config.ini"
    settings = {}
    if config.exists():
        for line in config.read_text(encoding="utf-8-sig").splitlines():
            key, sep, value = line.partition("=")
            if sep and not key.lstrip().startswith(("#", ";")):
                settings[key.strip()] = value.strip()

    def number(key, default):
        value = float(settings.get(key, default))
        if not math.isfinite(value) or value < 0:
            raise ValueError(f"Invalid {key} in {config}")
        return value

    enabled = settings.get("EnableBloom", "true").lower() not in ("false", "0")
    return dict(source="config.ini" if config.exists() else "BloomPass defaults",
                exposure=number("Exposure", 1), historyWeight=0.9,
                bloom=dict(threshold=number("BloomThreshold", 0.5), softKnee=0.5, scatter=[0.7] * 4,
                           intensity=number("BloomIntensity", 0.35) if enabled else 0))


def export(game, path):
    folder = path.parent
    output = DEST / game
    output.mkdir(parents=True, exist_ok=True)
    gltf = read(path)
    data = (folder / gltf["buffers"][0]["uri"]).read_bytes()
    if len(data) != gltf["buffers"][0]["byteLength"]:
        raise ValueError(f"Missing binary data for {path.name}")

    draws = {}
    if game != "genshin":
        profile = read(path.with_suffix(".gltf.character-profile.json"))
        manifest = read(folder / profile["drawManifest"])
        draws = {d["eventId"]: d for d in manifest["events"]}

    if game == "zzz":
        # Use the converted mesh winding from Peanut, including the eye exception.
        winding = {}
        for program in profile["programs"]:
            ccw = program.get("frontCounterClockwise", False)
            if winding.setdefault(program["material"], ccw) != ccw:
                raise ValueError(f"Conflicting winding for {program['material']}")

    if game == "genshin":
        style = read(path.parents[2] / "pipeline/pbr.style-constants.json")
        blocks = {b["id"]: b for b in style["blocks"]}
    if game == "endfield":
        post = read(folder / "capture/post-programs/character-lighting/manifest.json")
        lighting = {d["eventId"]: d for d in post["events"]}

    geometry = bytearray()
    images = {}
    remielle = {file.stem.rsplit("_", 1)[0]: file for file in (folder / "capture").glob("*_*.dds")} if game == "zzz" else {}

    def texture(file, slot, name, draw):
        dest = output / (Path(file).stem + ".png")
        source = folder / file
        if game == "zzz":
            dds = remielle[dest.stem]
            resource = "texture_" + dds.stem.rsplit("_", 1)[1]
            # Record the actual color pass slots, including the later transparent draws.
            slots = dict(color=3, normal=4, mask=4 if name.startswith("zzz_face") else 5,
                         detail=6, pattern=8)
            if not any(r["resource"] == resource and r["slot"] == slots[slot]
                       for r in draw["readOnlyResources"]["pixel"]):
                raise ValueError(f"{resource} not bound by {name}")
            srgb = dds_srgb(dds)
            # The old Remielle preview PNGs already contain decoded linear
            # color. Read the BC7 bytes before transfer conversion instead.
            if srgb:
                source = dds
        elif game == "endfield":
            if not file.endswith(".dds"):
                source = folder / "capture" / ("texture_" + dest.stem[1:] + ".dds")
            srgb = dds_srgb(source)
        else:
            # The official asset provides unpacked PNGs. Refer to the SRV
            # formats in the Marionette material catalog, including eye LUTs.
            srgb = name == "pupil" or slot in ("color", "ramp", "specular")
        record = dict(source=source.relative_to(folder).as_posix(), srgb=srgb)
        if dest.name in images:
            if record != images[dest.name]:
                raise ValueError(f"Conflicting color spaces for {file}")
            return dest.name
        if source.suffix == ".dds":
            with Image.open(source) as tex:
                tex.save(dest, compress_level=2)
        else:
            shutil.copyfile(source, dest)
        images[dest.name] = record
        return dest.name

    def stream(index, kind, components):
        accessor = gltf["accessors"][index]
        view = gltf["bufferViews"][accessor["bufferView"]]
        stride = components * (1 if kind == 5121 else 4)
        size = accessor["count"] * stride
        if (accessor["componentType"] != kind or view.get("byteStride", stride) != stride
                or (kind == 5121 and not accessor.get("normalized"))
                or accessor["type"] != ("SCALAR" if components == 1 else f"VEC{components}")
                or view["buffer"] != 0 or size + accessor.get("byteOffset", 0) > view["byteLength"]):
            raise ValueError(f"Unsupported accessor {index} in {path}")
        start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        offset = len(geometry)
        geometry.extend(data[start:start + size])
        return offset

    parts = []
    for node in gltf["nodes"]:
        if any(k in node for k in ("skin", "children", "translation", "rotation", "scale")):
            raise ValueError("Expected a static glTF with baked transforms or matrix nodes")
        for prim in gltf["meshes"][node["mesh"]]["primitives"]:
            material = gltf["materials"][prim["material"]]
            name = material["name"]
            # Exclude screen-space placeholders and the duplicate outline mesh.
            if game == "endfield" and "captureTexture" not in material.get("extras", {}):
                continue
            attrs = prim["attributes"]
            event = prim.get("extras", {}).get("captureEvent", material.get("extras", {}).get("captureEvent"))
            draw = draws.get(event)
            if prim.get("extras", {}).get("shadowCasterOnly"):
                parts.append(dict(name=name, event=event, matrix=node["matrix"], shadowOnly=True,
                                  indices=stream(prim["indices"], 5125, 1),
                                  count=gltf["accessors"][prim["indices"]]["count"],
                                  attributes=[stream(attrs["POSITION"], 5126, 3)], maps={}))
                continue
            if game == "endfield":
                maps, info = luoxi_inputs(folder, draw, material, lighting)
            else:
                maps = material_inputs(folder, name)
                info = dict(material=f"materials/{name}.mat.json")
                if game == "zzz":
                    info["frontCounterClockwise"] = winding[name]
                    info.update(remielle_palettes(folder, name, event))
                    draw = draws[info["colorEvent"]]
                else:
                    info.update(gi_constants(blocks, read(folder / info["material"])))
            # Remielle embeds an alternate SDF in UV3 when bit 4 of COLOR.b is clear.
            streams = [stream(attrs[key], 5126, size) if key in attrs else None
                       for key, size in (("POSITION", 3), ("NORMAL", 3), ("TANGENT", 4),
                                         ("TEXCOORD_0", 2), ("TEXCOORD_1", 2), ("TEXCOORD_2", 2))]
            if game == "genshin" and ("specular" in maps or name == "pupil"):
                streams += [None, stream(attrs["COLOR_0"], 5121, 4)]
            if name.startswith("zzz_face"):
                streams += [stream(attrs["TEXCOORD_3"], 5126, 2), stream(attrs["COLOR_0"], 5126, 4)]
            parts.append({
                "name": name, "matrix": node.get("matrix"),
                "doubleSided": (draw["pipeline"]["raster"]["cull"] == "CullMode.NoCull"
                                if draw else material.get("doubleSided", False)),
                "indices": stream(prim["indices"], 5125, 1),
                "count": gltf["accessors"][prim["indices"]]["count"],
                "attributes": streams,
                "event": event,
                **info,
                "maps": {key: texture(file, key, name, draw) for key, file in maps.items()},
            })
    if len(parts) != {"zzz": 20, "genshin": 10, "endfield": 12}[game]:
        raise ValueError(f"Unexpected part count for {game}, check the asset version")
    (output / "mesh.bin").write_bytes(geometry)
    model = dict(meshSource=path.name, parts=parts, light=key_light(game, path), textures=images)
    if draws:
        model["drawManifest"] = profile["drawManifest"]
        model["capture"] = Path(manifest["capture"]).name
    if game == "endfield":
        model["lightingManifest"] = "capture/post-programs/character-lighting/manifest.json"
        model["post"] = luoxi_post(folder, output, images, model["capture"])
    if game == "zzz":
        for role, file in [("generalColorLut", "grade.f16"), ("characterColorLut", "character.f16")]:
            resource = profile["resourceRoles"][role]
            lut, = (folder / profile["assetRoot"]).glob(f"*_{resource}.dds")
            export_lut(folder, output, images, lut, file)
        scene = read(path.with_suffix(".gltf.scene.json"))["scene"]
        settings = read(path.parents[2] / scene)["renderSettings"]
        # GeneralLutPostPixelShader only adds bloom outside character coverage.
        model["post"] = dict(source=scene, exposure=settings["render.post.exposure"],
                             historyWeight=0.95, sharpness=0.6)
        resolve = (folder / profile["postProcess"]["primaryLightingConstants"]).read_bytes()
        factor, enabled = struct.unpack_from("<2f", resolve, 183 * 16 + 12)
        model["characterGrade"] = factor if enabled > 0.5 else 0
    if game == "genshin":
        model["camera"] = read(path.with_suffix(".gltf.scene.json"))["camera"]
        model["post"] = marionette_post(path)
        ao = read(path.with_suffix(".gltf.genshin-ao.json"))
        if ao["node"] != 0 or ao["event"] != 11340 or len(ao["ellipsoids"]) != 15:
            raise ValueError("Unsupported Genshin occlusion layout")
        model["occlusion"] = dict(capture=ao["capture"], event=ao["event"], source=path.name + ".genshin-ao.json")
        model["ellipsoids"] = ao["ellipsoids"]
        cone = path.parents[2] / "shader/GenshinCapture/ConeTracing30.dds"
        with Image.open(cone) as tex:
            tex.save(output / "cone.png")
        images["cone.png"] = dict(source="shader/GenshinCapture/ConeTracing30.dds", srgb=False)
    (output / "model.json").write_text(json.dumps(model, indent=2) + "\n", encoding="utf-8")
    print(f"{game}: {len(parts)} draws, {len(images)} textures, {len(geometry):,} geometry bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("peanut", type=Path, help="Root of the Peanut checkout")
    args = parser.parse_args()
    for game, asset in MODELS.items():
        export(game, args.peanut / "Peanut/Assets/model" / asset)
