"""Browser regression checks for the generated local site. No uploads."""
import argparse
import functools
import io
import json
import re
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright


class LocalHandler(SimpleHTTPRequestHandler):
    def handle(self):
        try:
            super().handle()
        except ConnectionError:
            # Changing character cancels pending texture transfers.
            pass

    def log_message(self, *args):
        pass


def snapshot(page):
    canvas = page.locator(".peanut canvas")
    page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
    page.wait_for_selector(".peanut:not([data-loading]):not([data-refining])")
    return Image.open(io.BytesIO(canvas.screenshot())).convert("RGB")


def difference(a, b):
    return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3


def check_article_copy(root):
    # Inspect the generated articles, including alt text, shared preview captions
    # and diagrams. Source metadata belongs in the asset manifests.
    section = root / "2026/09/27"
    pages = list(section.glob("*rendering-analysis*/index.html"))
    assert len(pages) >= 4
    diagrams = (root / "images/rendering-analysis").rglob("*.svg")
    provenance = re.compile(r"截帧|抓帧|回放|原帧|本帧|事件\s*[#：:]?\s*\d+|RenderDoc|\.rdc\b|"
                            r"\b(?:eid|event(?:\s*id)?)\s*[#：:]?\s*\d+|/scene-capture-comparison/", re.I)
    for path in [*pages, *diagrams]:
        hit = provenance.search(path.read_text(encoding="utf-8"))
        assert not hit, (path, hit.group())


def check_assets(root):
    for game in ["genshin", "zzz", "endfield"]:
        folder = root / "peanut-data" / game
        model = json.loads((folder / "model.json").read_text(encoding="utf-8"))
        textures, parts = model["textures"], model["parts"]
        post = model["post"]
        assert post["exposure"] > 0 and 0 < post["historyWeight"] < 1
        if game != "genshin":
            assert (folder / "grade.f16").stat().st_size == 1024 * 32 * 8
            assert textures["grade.f16"]["srgb"] is False
        if game == "zzz":
            assert "bloom" not in post
        else:
            assert len(post["bloom"]["scatter"]) == (4 if game == "genshin" else 8)
        for file in textures:
            assert (folder / file).is_file(), file
        for part in parts:
            for slot, file in part["maps"].items():
                assert file in textures
                if slot == "color":
                    assert textures[file]["srgb"], file
                if slot in ("normal", "control"):
                    assert not textures[file]["srgb"], file
        if game == "genshin":
            assert len(model["ellipsoids"]) == 15
            assert model["camera"]["fov"] == 30
            assert abs(model["camera"]["distance"] - 2.875234) < 1e-5
            pupil = next(p for p in parts if p["name"] == "pupil")
            assert len(set(pupil["maps"].values())) == 8
            assert all(textures[file]["srgb"] for file in pupil["maps"].values())
            assert pupil["eye"]["PrimaryDecalTransform"][2] == 0
            # Both normal iris and glint-shell triangles must have a color stream.
            offset = pupil["attributes"][7]
            mesh = (folder / "mesh.bin").read_bytes()
            indices = memoryview(mesh)[pupil["indices"]:][:4*pupil["count"]].cast("I")
            assert {mesh[offset + i * 4] for i in indices} == {0, 255}
        elif game == "zzz":
            assert sum(bool(p.get("shadowOnly")) for p in parts) == 8
            # An extra X reflection puts the fringe and accessory on opposite sides.
            for part in parts:
                m = part["matrix"]
                det = (m[0] * (m[5]*m[10] - m[6]*m[9]) - m[4] * (m[1]*m[10] - m[2]*m[9])
                       + m[8] * (m[1]*m[6] - m[2]*m[5]))
                assert det > 0, part["name"]
                if not part.get("shadowOnly"):
                    assert part["frontCounterClockwise"] == (part["name"] != "zzz_eye")
            assert all(textures[p["maps"]["color"]]["source"].endswith(".dds")
                       for p in parts if not p.get("shadowOnly"))
            assert (folder / "character.f16").stat().st_size == 1024 * 32 * 8
        else:
            assert model["capture"] == "终末地洛熙.rdc"
            assert textures["grade.f16"]["source"].endswith("1055/color_lut_28244.dds")
            assert post["bloom"]["prefilter"] == post["bloom"]["threshold"]
            assert next(p for p in parts if p["event"] == 477)["lightingEvent"] == 701


def check_remielle_display(page):
    # A constant linear LUT isolates the e12209 output transfer. With half
    # coverage, the canvas must contain premultiplied display-space RGB.
    pixels = page.evaluate("""async () => {
      const {programFor} = await import('/peanut/renderer.js');
      const {screenVertex, composite} = await import('/peanut/post-shaders.js');
      const gl = new OffscreenCanvas(1, 1).getContext('webgl2', {antialias: false});
      const program = programFor(gl, 'zzz', screenVertex, composite);
      gl.useProgram(program);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
                    new Uint8Array([46, 128, 200, 128]));
      for (const name of ['range', 'exposure']) gl.uniform1f(gl.getUniformLocation(program, name), 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const out = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return [...out];
    }""")
    assert all(abs(a - b) <= 1 for a, b in zip(pixels, [59, 94, 115, 128])), pixels


def check_marionette_camera(page):
    # Read the character program directly, without a subsequent composite draw.
    effects = page.locator('[name="postprocess"]')
    effects.uncheck()
    for frame in ["roster", "full", "portrait", "face", "eyes", "zoom"]:
        selector = '[data-action="in"]' if frame == "zoom" else f'[data-framing="{frame}"]'
        page.locator(selector).click()
        position, fov = page.locator(".peanut canvas").evaluate("""async canvas => {
          await new Promise(done => requestAnimationFrame(done));
          const gl = canvas.getContext('webgl2'), p = gl.getParameter(gl.CURRENT_PROGRAM);
          const read = name => gl.getUniform(p, gl.getUniformLocation(p, name));
          const d = read('cameraDistance'), view = read('view');
          const position = read('center').map((x, i) => x + view[i] * d);
          return [[...position], 2 * Math.atan(1 / (read('scale')[1] * d)) * 180 / Math.PI];
        }""")
        assert all(abs(a - b) < 1e-5 for a, b in zip(position, [0, 1.116741, 3.031426])), frame
        if frame == "roster":
            assert abs(fov - 30) < 1e-4
    effects.check()


def check_eyes(page, output):
    page.locator('[data-framing="roster"]').click()
    roster = snapshot(page)
    page.locator('[data-framing="eyes"]').click()
    front = snapshot(page)
    w, h = front.size
    # Visible blue iris and bright cyan glints on both sides. A plain iris
    # texture or an unmasked second iris layer loses one of these features.
    for side in (0, 1):
        box = (side*w//2, h//3, (side+1)*w//2, 2*h//3)
        region = front.crop(box)
        pixels = region.get_flattened_data() if hasattr(region, "get_flattened_data") else region.getdata()
        assert sum(b > 140 and b > r + 90 and b > g + 50 for r, g, b in pixels) > 80
        assert sum(b > 205 and g > 190 and b > r + 60 for r, g, b in pixels) > 8
    page.locator(".peanut canvas").press("ArrowRight")
    turned = snapshot(page)
    assert difference(front, turned) > 1
    if output:
        roster.save(output / "genshin-roster.png")
        front.save(output / "genshin-eyes.png")
        turned.save(output / "genshin-eyes-turned.png")
    page.locator('[data-action="reset"]').click()


def check(page, url, output):
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_selector(".peanut:not([data-loading])")
    assert page.locator("main h1").count() == 1
    assert page.locator(".peanut canvas").get_attribute("aria-label")
    assert page.locator(".peanut button").evaluate_all(
        "buttons => buttons.every(b => b.textContent.trim() || b.getAttribute('aria-label'))")
    for width in [320, 390, 461, 820, 940, 1180, 1440, 1720]:
        page.set_viewport_size({"width": width, "height": 920})
        assert page.evaluate("""() => document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('.peanut-controls, .peanut-copy, .viewport-tools')].every(
            el => el.scrollWidth <= el.clientWidth + 1)"""), (url, width)
    if url.endswith("/#peanut"):
        assert page.locator("article h2#peanut").count() == 1
        assert page.locator('.post-toc [href="#peanut"]').count() == 1
        assert page.locator(".peanut-section figcaption").count() == 1
        game = page.locator(".peanut").get_attribute("data-model")
        assert game in url
        page.locator(".peanut-section summary").click()
        target = "#luoxi" if game == "endfield" else "#character-textures"
        assert page.locator(".peanut-section details a").get_attribute("href") == target
        assert page.locator(target).count() == 1
        if game == "genshin":
            page.set_viewport_size({"width": 320, "height": 844})
            check_eyes(page, None)
        return
    for game in ["zzz", "genshin", "endfield"]:
        page.locator(f'button[data-game="{game}"]').click()
        page.wait_for_selector(f'.peanut[data-model="{game}"]:not([data-loading])')
        assert game in page.locator(".read-analysis:visible").get_attribute("href")
        label = {"genshin": "局部遮蔽", "zzz": "角色投影", "endfield": "自阴影"}[game]
        assert page.get_by_role("checkbox", name=label).is_checked() == (game == "endfield")
        for frame in ["roster", "eyes"]:
            assert page.locator(f'[data-framing="{frame}"]').is_visible() == (game == "genshin")
        if game == "genshin":
            check_marionette_camera(page)
            check_eyes(page, output)
        slider = page.locator(".sun input")
        angle = slider.input_value()
        assert angle == {"genshin": "73", "zzz": "132", "endfield": "2"}[game]
        page.locator('[data-framing="face"]').click()
        effects = page.get_by_role("checkbox", name="后处理")
        assert effects.is_checked()
        shaded = snapshot(page)
        effects.uncheck()
        raw = snapshot(page)
        post_change = difference(shaded, raw)
        assert post_change > 0.5, (game, post_change)
        if output:
            raw.save(output / f"{game}-post-off.png")
        page.locator('[data-mode="1"]').click()
        assert slider.is_disabled() and effects.is_disabled()
        base = snapshot(page)
        page.locator('[data-mode="0"]').click()
        effects.check()
        # A fresh accumulation must not contain the previous view or the raw pass.
        assert difference(shaded, snapshot(page)) < 0.15
        page.locator('[data-mode="1"]').click()
        assert difference(base, snapshot(page)) < 0.01
        page.locator('[data-mode="2"]').click()
        normals = snapshot(page)
        assert difference(shaded, base) > 1
        assert difference(normals, base) > 8
        page.locator('[data-mode="0"]').click()
        page.locator('[name="shadows"]').click()
        shadow_change = difference(shaded, snapshot(page))
        assert shadow_change > 0.02
        page.locator('[name="shadows"]').click()
        lit = []
        for degrees in [-90, 90]:
            slider.fill(str(degrees))
            lit.append(snapshot(page))
            if output:
                lit[-1].save(output / f"{game}-{degrees}.png")
        assert difference(*lit) > 2
        # At the front view the screen-left half should brighten under left light.
        w, h = lit[0].size
        for side in (0, 1):
            box = (w * side // 2, 0, w * (side + 1) // 2, h)
            assert ImageStat.Stat(lit[side].crop(box).convert("L")).mean[0] > (
                ImageStat.Stat(lit[1 - side].crop(box).convert("L")).mean[0]), game
        if output:
            shaded.save(output / f"{game}-face.png")
            base.save(output / f"{game}-base.png")
        canvas = page.locator(".peanut canvas")
        canvas.press("ArrowRight")
        assert difference(lit[-1], snapshot(page)) > 1
        page.locator('[data-action="reset"]').click()
        assert slider.input_value() == angle
        assert page.locator('[data-framing="portrait"]').get_attribute("aria-pressed") == "true"
        assert page.evaluate("document.querySelector('canvas').getContext('webgl2').getError()") == 0
        print(game, "OK", "post", round(post_change, 2), "shaded/base", round(difference(shaded, base), 2),
              "left/right", round(difference(*lit), 2), "shadow", round(shadow_change, 2))

    page.evaluate("""() => ['zzz', 'genshin', 'endfield', 'genshin'].forEach(
      id => document.querySelector('[data-game=' + id + ']').click())""")
    page.wait_for_selector('.peanut[data-model="genshin"]:not([data-loading])')
    page.locator('[data-action="fullscreen"]').click()
    page.wait_for_function("() => !!document.fullscreenElement")
    page.locator('[data-action="fullscreen"]').click()
    page.wait_for_function("() => !document.fullscreenElement")


def run(channel, output):
    root = Path(__file__).resolve().parents[1] / "public"
    check_assets(root)
    check_article_copy(root)
    handler = functools.partial(LocalHandler, directory=str(root))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        origin = f"http://127.0.0.1:{server.server_port}"
        browser = pw.chromium.launch(channel=channel)
        page = browser.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("response", lambda response: errors.append(response.url) if response.status >= 400 else None)
        page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
        check(page, origin + "/", output)
        check_remielle_display(page)
        for game in ["genshin", "zzz", "endfield"]:
            check(page, origin + f"/2026/09/27/{game}-rendering-analysis/#peanut", output)
        page.set_viewport_size({"width": 390, "height": 844})
        for path in ["intro/", "intro/page/2/", "intro/page/3/", "archives/", "tags/", "2024/09/16/FFT%20&%20NTT/"]:
            page.goto(origin + "/" + path, wait_until="load")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), path
        assert not errors, errors
        # A dropped transfer should retry automatically. Persistent failure keeps the article usable.
        page.route("**/endfield/mesh.bin", lambda route: route.abort(), times=1)
        page.goto(origin + "/2026/09/27/endfield-rendering-analysis/", wait_until="domcontentloaded")
        page.wait_for_selector('.peanut[data-model="endfield"]:not([data-loading]):not([data-refining])')
        assert not page.locator('[data-action="retry"]').is_visible()
        page.route("**/endfield/mesh.bin", lambda route: route.abort(), times=3)
        page.goto(origin + "/2026/09/27/endfield-rendering-analysis/", wait_until="domcontentloaded")
        page.wait_for_selector('[data-action="retry"]:visible')
        assert page.locator('article #frame').count() == 1
        page.locator('[data-action="retry"]').click()
        page.wait_for_selector(".peanut:not([data-loading])")
        # Exercise the 8-bit fallback on WebGL 2 devices without float attachments.
        fallback = browser.new_page(viewport={"width": 390, "height": 844})
        fallback.add_init_script("""
          const ext = WebGL2RenderingContext.prototype.getExtension;
          WebGL2RenderingContext.prototype.getExtension = function (name) {
            if (name === 'EXT_color_buffer_float' || name === 'EXT_color_buffer_half_float') return null;
            return ext.call(this, name);
          };
        """)
        fallback.on("pageerror", lambda error: errors.append(str(error)))
        before = len(errors)
        fallback.goto(origin + "/", wait_until="domcontentloaded")
        for game in ["zzz", "genshin", "endfield"]:
            fallback.locator(f'button[data-game="{game}"]').click()
            fallback.wait_for_selector(f'.peanut[data-model="{game}"]:not([data-loading])')
            filtered = snapshot(fallback)
            fallback.locator('[name="postprocess"]').uncheck()
            assert difference(filtered, snapshot(fallback)) > 0.5
            assert fallback.evaluate("document.querySelector('canvas').getContext('webgl2').getError()") == 0
        assert len(errors) == before, errors[before:]
        browser.close()
        server.shutdown()
        print("Navigation, layout, keyboard, fullscreen and retry OK")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--channel", default="chrome")
    parser.add_argument("--output", type=Path, help="Optional local directory for comparison screenshots")
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(exist_ok=True, parents=True)
    run(args.channel, args.output)
