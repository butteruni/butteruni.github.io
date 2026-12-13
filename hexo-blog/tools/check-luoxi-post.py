"""Replay Luoxi e1055 locally and check the generated WebGL post passes against RT0."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
import traceback

WIDTH, HEIGHT = 3440, 1440


def extract(folder, capture):
    # This function runs inside qrenderdoc's embedded Python.
    import renderdoc as rd

    rd.InitialiseReplay(rd.GlobalEnvironment(), [])
    cap = rd.OpenCaptureFile()
    controller = None
    try:
        result = cap.OpenFile(capture, "", None)
        if result != rd.ResultCode.Succeeded:
            raise RuntimeError(str(result))
        result, controller = cap.OpenCapture(rd.ReplayOptions(), None)
        if not controller:
            raise RuntimeError(str(result))
        controller.SetFrameEvent(1055, False)
        state = controller.GetPipelineState()
        textures = {t.resourceId: t for t in controller.GetTextures()}

        def save(name, resource, width, height, fmt):
            t = textures[resource]
            if (t.width, t.height, t.format.Name()) != (width, height, fmt):
                raise ValueError("Unexpected Luoxi e1055 texture: " + name)
            data = controller.GetTextureData(resource, rd.Subresource(0, 0, 0))
            (folder / name).write_bytes(bytes(data))

        lut, scene, bloom = [r.descriptor.resource for r in state.GetReadOnlyResources(rd.ShaderStage.Pixel)]
        save("lut", lut, 1024, 32, "R16G16B16A16_FLOAT")
        save("scene", scene, WIDTH, HEIGHT, "R16G16B16A16_FLOAT")
        save("bloom", bloom, WIDTH // 2, HEIGHT // 2, "R11G11B10_FLOAT")
        save("final", state.GetOutputTargets()[0].resource, WIDTH, HEIGHT, "R8G8B8A8_UNORM")
    finally:
        if controller:
            controller.Shutdown()
        cap.Shutdown()
        rd.ShutdownReplay()


def replay(folder, capture, executable):
    env = dict(os.environ, PEANUT_REPLAY_DIR=str(folder), PEANUT_REPLAY_FILE=str(capture.resolve()))
    startup = None
    if os.name == "nt":
        startup = subprocess.STARTUPINFO()
        startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startup.wShowWindow = subprocess.SW_HIDE
    result = subprocess.run([str(executable), "--python", str(Path(__file__).resolve())],
                            env=env, startupinfo=startup, timeout=120)
    if (folder / "error").exists():
        raise RuntimeError((folder / "error").read_text(encoding="utf-8"))
    result.check_returncode()


# Use the production shaders and pass setup. Supply the captured temporal output
# directly so that shading and the history accumulated before e1055 are identical.
SETUP = """async ([w, h]) => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const gl = canvas.getContext('webgl2', {alpha: false, antialias: false});
  if (!gl?.getExtension('EXT_color_buffer_float')) throw Error('Float targets required for comparison');
  const {createPostProcess} = await import('/peanut/postprocess.js');
  const {programFor} = await import('/peanut/renderer.js');
  const model = await (await fetch('/peanut-data/endfield/model.json')).json();
  const scene = new Uint16Array(await (await fetch('/scene')).arrayBuffer());
  async function texture(path, width, height, format, channels, type, array) {
    const data = new array(await (await fetch(path)).arrayBuffer());
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, channels, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }
  const lut = await texture('/peanut-data/endfield/grade.f16', 1024, 32, gl.RGBA16F,
                            gl.RGBA, gl.HALF_FLOAT, Uint16Array);
  const bloom = await texture('/bloom', w/2, h/2, gl.R11F_G11F_B10F,
                              gl.RGB, gl.UNSIGNED_INT_10F_11F_11F_REV, Uint32Array);
  const post = createPostProcess(gl, 'endfield', model.post, new Map([['grade.f16', lut]]), programFor, []);
  window.render = async capturedBloom => {
    post.begin(w, h, String(capturedBloom));
    const hdr = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0,
                                                     gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME);
    gl.bindTexture(gl.TEXTURE_2D, hdr);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.HALF_FLOAT, scene);
    if (capturedBloom) post.present({texture: hdr, w, h}, {texture: bloom});
    else post.finish();
    const pixels = new Uint8Array(w*h*4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const err = gl.getError();
    if (err || gl.isContextLost()) throw Error('GL readback error ' + err);
    await fetch('/pixels', {method: 'POST', body: pixels});
  };
}"""


def compare(folder, root):
    import numpy as np
    from playwright.sync_api import sync_playwright
    from urllib.parse import urlparse

    if (root / "peanut-data/endfield/grade.f16").read_bytes() != (folder / "lut").read_bytes():
        raise ValueError("Generated LUT differs from Luoxi e1055. Re-export assets and rebuild.")
    scene = np.fromfile(folder / "scene", np.float16).reshape(HEIGHT, WIDTH, 4)
    scene[:, :, 3] = 1  # The viewer stores coverage where the game stores temporal confidence.
    bloom = np.fromfile(folder / "bloom", np.uint32).reshape(HEIGHT // 2, WIDTH // 2)
    expected = np.fromfile(folder / "final", np.uint8).reshape(HEIGHT, WIDTH, 4)
    pixels = None

    def respond(route):
        # Keep the capture in memory. No network requests leave this browser.
        nonlocal pixels
        path = urlparse(route.request.url).path
        if path == "/":
            route.fulfill(content_type="text/html", body='<!doctype html><link rel="icon" href="data:,">')
        elif path == "/scene":
            route.fulfill(body=scene[::-1].tobytes())
        elif path == "/bloom":
            route.fulfill(body=bloom[::-1].tobytes())
        elif path == "/pixels":
            pixels = np.frombuffer(route.request.post_data_buffer, np.uint8).reshape(HEIGHT, WIDTH, 4)[::-1]
            route.fulfill(status=204)
        elif path.startswith(("/peanut/", "/peanut-data/endfield/")):
            route.fulfill(path=root / path[1:])
        else:
            route.abort()

    results = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        page = browser.new_page()
        page.route("**/*", respond)
        page.goto("http://127.0.0.1/")
        page.evaluate(SETUP, [WIDTH, HEIGHT])
        for use_capture, key in [(True, "e1055CapturedBloom"), (False, "e971To1035WebBloomPlus1055")]:
            pixels = None
            page.evaluate("v => render(v)", use_capture)
            if pixels is None:
                raise RuntimeError("Missing WebGL readback")
            diff = np.abs(pixels[:, :, :3].astype(np.int16) - expected[:, :, :3])
            results[key] = dict(meanAbs=float(diff.mean()), max=int(diff.max()),
                                exactPercent=float((diff == 0).mean() * 100),
                                withinOnePercent=float((diff <= 1).mean() * 100))
        browser.close()
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    renderdoc = Path(os.getenv("ProgramFiles", ".")) / "RenderDoc/qrenderdoc.exe"
    parser.add_argument("--qrenderdoc", type=Path, default=renderdoc)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if not args.capture.is_file():
        parser.error("Missing capture: " + str(args.capture))
    root = Path(__file__).resolve().parents[1] / "public"
    with tempfile.TemporaryDirectory(prefix="peanut-luoxi-") as tmp:
        replay(Path(tmp), args.capture, args.qrenderdoc)
        results = compare(Path(tmp), root)
    passed = all(stats["max"] <= 1 for stats in results.values())
    report = dict(capture=args.capture.name, event=1055, width=WIDTH, height=HEIGHT, pixels=WIDTH * HEIGHT,
                  scope="RGB8 channel values of RT0, using captured HDR after TAA. Excludes alpha, geometry, lighting and TAA.",
                  lutByteIdentical=True, maxAllowed=1, passed=passed, **results)
    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.report:
        args.report.write_text(text + "\n", encoding="utf-8")
    print(text)
    if not passed:
        raise SystemExit("WebGL output differs by more than one 8-bit level")


if "PEANUT_REPLAY_DIR" in os.environ:
    output = Path(os.environ["PEANUT_REPLAY_DIR"])
    try:
        extract(output, os.environ["PEANUT_REPLAY_FILE"])
    except Exception:
        (output / "error").write_text(traceback.format_exc(), encoding="utf-8")
        os._exit(1)
    os._exit(0)  # Exit the dedicated replay process before its GUI event loop.
elif __name__ == "__main__":
    main()
