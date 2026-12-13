import { screenVertex, temporal, prefilter, downsample, upsample, composite } from './post-shaders.js';

// Same 16-sample, zero-mean Halton cycle as Peanut/TemporalAA.h.
function radicalInverse(n, base) {
  let value = 0, scale = 1;
  while (n) {
    scale /= base;
    value += n % base * scale;
    n = Math.floor(n / base);
  }
  return value;
}
const sequence = Array.from({ length: 16 }, (_, i) => [radicalInverse(i + 1, 2), radicalInverse(i + 1, 3)]);
const mean = axis => sequence.reduce((sum, p) => sum + p[axis], 0) / sequence.length;
const offsets = [[0, 0], ...sequence.map(([x, y]) => [mean(0) - x, y - mean(1)])];

export function createPostProcess(gl, game, settings, textures, programFor, cleanups) {
  // Half-float color attachments are optional in WebGL 2. On 8-bit devices
  // store half radiance, preserving blending and highlights up to 2.0.
  const floatBuffers = gl.getExtension('EXT_color_buffer_float');
  const hdr = floatBuffers || gl.getExtension('EXT_color_buffer_half_float');
  const colorFormat = hdr ? gl.RGBA16F : gl.RGBA8;
  const bloomFormat = floatBuffers && game === 'endfield' ? gl.R11F_G11F_B10F : colorFormat;
  const range = hdr ? 1 : 2;
  const bloom = settings.bloom;

  function pass(shader) {
    const program = programFor(gl, game, screenVertex, shader);
    cleanups.push(() => gl.deleteProgram(program));
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(program, i);
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    gl.useProgram(program);
    gl.uniform1f(uniforms.range, range);
    return { program, u: uniforms };
  }

  const resolve = pass(temporal);
  gl.uniform1f(resolve.u.sharpness, settings.sharpness || 0);
  let filter, down, up;
  if (bloom) {
    filter = pass(prefilter);
    if (game === 'endfield') {
      gl.uniform4fv(filter.u.threshold, bloom.prefilter);
      gl.uniform1f(filter.u.exposure, bloom.exposure);
    } else {
      const t = bloom.threshold, k = Math.max(1e-5, t * bloom.softKnee);
      gl.uniform4f(filter.u.threshold, t, t - k, 2 * k, 0.25 / k);
    }
    down = pass(downsample);
    up = pass(upsample);
  }
  const final = pass(composite);
  gl.uniform1f(final.u.exposure, settings.exposure);
  if (bloom) gl.uniform1f(final.u.intensity, bloom.intensity);
  if (game === 'endfield') {
    gl.uniform1f(final.u.sharpness, settings.sharpness);
    gl.uniform1f(final.u.lutScale, settings.lutScale);
    gl.uniform4fv(final.u.vignetteCenter, settings.vignetteCenter);
    gl.uniform4fv(final.u.vignetteShape, settings.vignetteShape);
    gl.uniform3fv(final.u.vignetteColor, settings.vignetteColor);
    gl.uniform3fv(final.u.bloomTint, bloom.tint);
    gl.uniform4fv(final.u.threshold, bloom.threshold);
    gl.uniform1f(final.u.attenuation, bloom.attenuation);
  }

  const targets = [];
  let scene, history, levels, step = 0, frameKey, jitter;
  function release() {
    for (const { fbo, texture, depth } of targets.splice(0)) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(texture);
      if (depth) gl.deleteRenderbuffer(depth);
    }
    scene = null;
    frameKey = null;
  }
  cleanups.push(release);

  function target(w, h, geometry = false, format = colorFormat) {
    const item = { w, h, fbo: gl.createFramebuffer(), texture: gl.createTexture() };
    targets.push(item);
    gl.bindFramebuffer(gl.FRAMEBUFFER, item.fbo);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, item.texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, item.texture, 0);
    if (geometry) {
      item.depth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, item.depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, item.depth);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Incomplete character post-processing target');
    }
    return item;
  }

  function resize(w, h) {
    release();
    scene = target(w, h, true);
    history = [target(w, h), target(w, h)];
    levels = [];
    if (!bloom) return;
    for (let i = 0; i <= bloom.scatter.length; i++) {
      const divisor = 2 ** (i + 1);
      const x = Math.max(1, Math.round(w / divisor)), y = Math.max(1, Math.round(h / divisor));
      // The captured levels use R11G11B10F, but the horizontal filter
      // results stay in shared float memory until the vertical pass.
      const fine = target(x, y, false, bloomFormat);
      const up = i < bloom.scatter.length ? target(x, y, false, bloomFormat) : null;
      const scratch = game === 'endfield' && i > 0 ? target(x, y) : null;
      levels.push({ fine, up, scratch });
      if (x === 1 && y === 1) break;
    }
  }

  function bind(p, name, texture, unit) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(p.u[name], unit);
  }
  function draw(p, src, dest, setup) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest ? dest.fbo : null);
    gl.viewport(0, 0, dest ? dest.w : scene.w, dest ? dest.h : scene.h);
    gl.useProgram(p.program);
    bind(p, 'source', src.texture, 0);
    if (p.u.texel) gl.uniform2f(p.u.texel, 1 / src.w, 1 / src.h);
    setup?.();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return dest;
  }

  function bloomPyramid(resolved) {
    let coarse = draw(filter, resolved, levels[0].fine);
    for (let i = 1; i < levels.length; i++) {
      const level = levels[i];
      if (game === 'endfield') {
        coarse = draw(down, coarse, level.scratch, () => gl.uniform2f(down.u.axis, 1 / level.fine.w, 0));
        coarse = draw(down, coarse, level.fine, () => gl.uniform2f(down.u.axis, 0, 1 / level.fine.h));
      } else {
        coarse = draw(down, coarse, level.fine);
      }
    }
    for (let i = levels.length - 2; i >= 0; i--) {
      coarse = draw(up, coarse, levels[i].up, () => {
        gl.uniform1f(up.u.scatter, bloom.scatter[bloom.scatter.length - i - 1]);
        bind(up, 'fine', levels[i].fine.texture, 1);
      });
    }
    return coarse;
  }

  // Invalidate on every interaction. The first centered frame responds
  // immediately. Refine a stationary pose for one cycle, then stop drawing.
  function begin(w, h, key) {
    if (scene?.w !== w || scene.h !== h) resize(w, h);
    if (frameKey !== key) {
      step = 0;
      frameKey = key;
    }
    const [x, y] = offsets[step];
    jitter = [x / w, y / h];
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo);
    return jitter;
  }

  function present(resolved, bright) {
    draw(final, resolved, null, () => {
      if (bright) bind(final, 'bloom', bright.texture, 1);
      if (final.u.lut) bind(final, 'lut', textures.get('grade.f16'), 2);
      if (final.u.spatial) gl.uniform1i(final.u.spatial, step === 0);
    });
  }

  function finish() {
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    const resolved = draw(resolve, scene, history[step % 2], () => {
      bind(resolve, 'previous', history[1 - step % 2].texture, 1);
      gl.uniform2fv(resolve.u.jitter, jitter);
      gl.uniform1f(resolve.u.weight, Math.min(settings.historyWeight, step / (step + 1)));
    });
    present(resolved, bloom && bloomPyramid(resolved));
    if (step === offsets.length - 1) return false;
    step++;
    return true;
  }
  function bypass() {
    frameKey = null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  return { begin, finish, present, bypass, range };
}
