import { vertex, fragment, depthVertex, depthFragment, materialId } from './shaders.js';
import { createPostProcess } from './postprocess.js';

const slots = ['color', 'normal', 'mask', 'detail', 'ramp', 'iris4', 'matcap', 'sparkle', 'packedRamp', 'control', 'specular', 'pattern'];
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const cameras = {
  zzz: { face: [0, 1.48, 0.26], height: 1.69, pitch: -8 },
  genshin: { face: [0, 1.40, 0.14], height: 1.64, pitch: 0 },
  endfield: { face: [0.03, 1.31, 0.21], height: 1.59, pitch: -16 }
};

export function programFor(gl, game, vs, fs) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source.replace('#version 300 es', '#version 300 es\n#define ' + game.toUpperCase()));
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader);
      gl.deleteProgram(program);
      throw new Error(message);
    }
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(message);
  }
  return program;
}

function createDepthPass(gl, game, casters, textures, cleanups) {
  const depthProgram = programFor(gl, game, depthVertex, depthFragment);
  cleanups.push(() => gl.deleteProgram(depthProgram));
  const shadowSize = 2048;
  const shadow = gl.createTexture();
  const fbo = gl.createFramebuffer();
  cleanups.push(() => {
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(shadow);
  });
  gl.bindTexture(gl.TEXTURE_2D, shadow);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, shadowSize, shadowSize);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error('Shadow map framebuffer unavailable');
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const depth = Object.fromEntries(['model', 'lightSpace', 'kind', 'baseMap', 'maskMap'].map(
    name => [name, gl.getUniformLocation(depthProgram, name)]));

  // The fixed pose lets camera changes reuse the light's depth buffer.
  function drawShadow(lightSpace) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, shadowSize, shadowSize);
    gl.useProgram(depthProgram);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 2);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix3fv(depth.lightSpace, false, lightSpace);
    gl.uniform1i(depth.baseMap, 0);
    gl.uniform1i(depth.maskMap, 1);
    for (const part of casters) {
      gl.uniformMatrix4fv(depth.model, false, part.matrix || identity);
      if (game === 'endfield') {
        gl.uniform1i(depth.kind, part.kind);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, textures.get(part.maps.color));
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, textures.get(part.maps.mask || part.maps.color));
      }
      gl.bindVertexArray(part.vao);
      gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, 0);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  return { shadow, drawShadow };
}

export async function loadModel(canvas, game, signal) {
  const gl = canvas.getContext('webgl2', { antialias: true, stencil: true, alpha: true });
  if (!gl || !gl.getContextAttributes()?.stencil) throw new Error('WebGL 2 unavailable');
  const folder = (canvas.dataset.assets || '/peanut-data/') + game + '/';
  async function get(file, type) {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      const timeout = new AbortController();
      const request = AbortSignal.any ? AbortSignal.any([signal, timeout.signal]) : signal;
      let response, timer;
      const progress = () => {
        clearTimeout(timer);
        timer = setTimeout(() => timeout.abort(), 45000);
      };
      try {
        // A large mesh can take minutes on a slow connection. Only time out stalls.
        if (request !== signal) progress();
        response = await fetch(folder + file, { signal: request });
        if (!response.ok) throw new Error(file + ' HTTP ' + response.status);
        if (request === signal || !response.body || typeof TransformStream === 'undefined') {
          clearTimeout(timer);
          return await response[type]();
        }
        const body = response.body.pipeThrough(new TransformStream({
          transform(chunk, stream) { progress(); stream.enqueue(chunk); }
        }));
        return await new Response(body, { headers: response.headers })[type]();
      } catch (error) {
        signal.throwIfAborted();
        // Retry a dropped connection, including a failure partway through the body.
        const transient = !response || response.status >= 500 || response.status === 429
          || (response.ok && (error instanceof TypeError || request.aborted));
        if (!transient || attempt >= 2) throw error;
      } finally {
        clearTimeout(timer);
      }
      await new Promise(resolve => setTimeout(resolve, 400 * 2 ** attempt));
    }
  }
  const [{ parts, light: keyLight, camera: lens, ellipsoids, characterGrade, textures: sources, post }, bytes] = await Promise.all([
    get('model.json', 'json'), get('mesh.bin', 'arrayBuffer')
  ]);
  signal.throwIfAborted();
  const program = programFor(gl, game, vertex, fragment);
  const cleanups = [];
  const dispose = () => {
    gl.useProgram(null);
    for (const release of cleanups.splice(0)) release();
    gl.deleteProgram(program);
  };
  signal.addEventListener('abort', dispose, { once: true });
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
    const { name } = gl.getActiveUniform(program, i);
    u[name] = gl.getUniformLocation(program, name);
  }
  gl.useProgram(program);
  slots.forEach((slot, i) => {
    const name = (slot === 'color' ? 'base' : slot) + 'Map';
    if (u[name]) gl.uniform1i(u[name], i);
  });
  function buffer(target, data) {
    const b = gl.createBuffer();
    cleanups.push(() => gl.deleteBuffer(b));
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, gl.STATIC_DRAW);
  }

  buffer(gl.ARRAY_BUFFER, bytes);
  for (const part of parts) {
    if (!part.shadowOnly) part.kind = materialId(part.name);
    part.vao = gl.createVertexArray();
    cleanups.push(() => gl.deleteVertexArray(part.vao));
    gl.bindVertexArray(part.vao);
    buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(bytes, part.indices, part.count));
    part.attributes.forEach((offset, i) => {
      if (offset === null) return;
      gl.enableVertexAttribArray(i);
      const unorm = i === 7 && game === 'genshin';
      gl.vertexAttribPointer(i, [3, 3, 4, 2, 2, 2, 2, 4][i], unorm ? gl.UNSIGNED_BYTE : gl.FLOAT, unorm, 0, offset);
    });
  }
  gl.bindVertexArray(null);
  const textures = new Map();
  const files = Object.keys(sources);
  async function upload(file) {
    const blob = await get(file, 'blob');
    // Transparent texels may carry RGB payloads even with alpha zero.
    const half = file.endsWith('.f16');
    const bitmap = half ? new Uint16Array(await blob.arrayBuffer())
      : await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    try {
      signal.throwIfAborted();
      const tex = gl.createTexture();
      cleanups.push(() => gl.deleteTexture(tex));
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (half) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 1024, 32, 0, gl.RGBA, gl.HALF_FLOAT, bitmap);
      } else {
        const format = sources[file].srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
        gl.texImage2D(gl.TEXTURE_2D, 0, format, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, half ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
      if (half || bitmap.height <= 32 || file === 'cone.png') {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      if (!half) gl.generateMipmap(gl.TEXTURE_2D);
      textures.set(file, tex);
    } finally {
      if (!half) bitmap.close();
    }
  }
  // Keep only a few decoded 2K bitmaps in flight on mobile devices.
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (files.length && !signal.aborted) await upload(files.pop());
  }));
  signal.throwIfAborted();

  const visible = parts.filter(p => !p.shadowOnly);
  const casters = game === 'zzz' ? parts.filter(p => p.shadowOnly) : visible;
  const depthPass = ellipsoids ? null : createDepthPass(gl, game, casters, textures, cleanups);
  if (ellipsoids) {
    // Row-vector HLSL transforms become column-vector GLSL transforms when
    // the source rows are uploaded as columns without a CPU transpose.
    gl.uniformMatrix4fv(u['worldToSphere[0]'], false, new Float32Array(ellipsoids.flat(2)));
    const { eye } = visible.find(p => p.name === 'pupil');
    for (const [field, value] of Object.entries(eye)) {
      const location = u['eye.' + field];
      if (location) gl.uniform4fv(location, value);
    }
  }
  const effects = createPostProcess(gl, game, post, textures, programFor, cleanups);
  let lastLight;

  function draw(part, outline = false) {
    const { name, maps } = part;
    const fringe = name === 'zzz_hair_shadow_blend';
    const eye = name === 'zzz_eye';
    const sheer = name.endsWith('_transparent');
    // Remielle uses separate coverage for the opaque fringe and its eye overlay.
    gl.stencilMask(0);
    gl.stencilFunc(gl.ALWAYS, 0, 1);
    if (game === 'zzz' && !outline) {
      if (['zzz_face_secondary', 'zzz_face_detail'].includes(name)) {
        gl.stencilMask(1);
        gl.stencilFunc(gl.ALWAYS, 1, 1);
      } else if (name === 'zzz_hair_shadow' || fringe) {
        gl.stencilFunc(fringe ? gl.EQUAL : gl.NOTEQUAL, 1, 1);
      }
    }
    gl.depthMask(!sheer && !eye);
    if (sheer || fringe || eye) gl.enable(gl.BLEND);
    else gl.disable(gl.BLEND);
    if (part.doubleSided && !outline) gl.disable(gl.CULL_FACE);
    else gl.enable(gl.CULL_FACE);
    gl.frontFace(part.frontCounterClockwise ? gl.CCW : gl.CW);
    gl.cullFace(outline ? gl.FRONT : gl.BACK);
    if (part.palette) {
      gl.uniform3fv(u['palette[0]'], part.palette);
      gl.uniform1fv(u['bandWidths[0]'], part.bandWidths);
      gl.uniform1f(u.shadowOffset, part.shadowOffset);
    }
    if (part.faceTint) gl.uniform4fv(u.faceTint, part.faceTint);
    if (part.terminator) {
      gl.uniform4fv(u.terminator, part.terminator);
      gl.uniform4fv(u.metalOverride, part.metalOverride);
    }
    gl.uniform1i(u.hasControl, !!maps.control);
    gl.uniform1i(u.kind, part.kind);
    gl.uniform1i(u.outline, outline);
    gl.uniform1i(u.blendFringe, fringe);
    gl.uniform1i(u.hasNormal, !!maps.normal);
    gl.uniformMatrix4fv(u.model, false, part.matrix || identity);
    slots.forEach((slot, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, textures.get(maps[slot] || maps.color));
    });
    gl.bindVertexArray(part.vao);
    gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, 0);
  }

  function render({ yaw, pitch, zoom, pan, light, mode, framing, outline, shadows = game === 'endfield', postprocess = true }) {
    const enabled = postprocess && mode === 0;
    // Limit the memory used by the scene, history pair and bloom pyramid in fullscreen.
    const area = Math.max(canvas.clientWidth * canvas.clientHeight, 1);
    const dpr = Math.min(Math.max(devicePixelRatio, 1.5), 2, Math.sqrt(3200000 / area));
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const rad = Math.PI / 180;
    // Peanut uses LookAtLH. At the front view (+Z) screen-right is -X.
    // The slider measures the surface-to-source azimuth, not ray propagation.
    const elevation = keyLight.elevation * rad;
    const c = Math.cos(light * rad), s = -Math.sin(light * rad);
    const up = Math.sin(elevation), horiz = Math.cos(elevation);
    const lightSpace = [c, -s*up, -s*horiz, 0, horiz, -up, -s, -c*up, -c*horiz];
    if (depthPass && mode === 0 && shadows && lastLight !== light) {
      depthPass.drawShadow(lightSpace);
      lastLight = light;
    }
    let jitter = [0, 0];
    if (enabled) {
      const key = [yaw, pitch, zoom, pan, light, framing, outline, shadows, dpr].join('/');
      jitter = effects.begin(w, h, key);
    } else {
      effects.bypass();
    }
    gl.viewport(0, 0, w, h);
    gl.useProgram(program);
    gl.uniform2fv(u.jitter, jitter);
    gl.uniform1i(u.postEnabled, enabled);
    gl.uniform1f(u.sceneRange, effects.range);
    gl.stencilMask(0xff);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.STENCIL_TEST);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const { face, height, pitch: tilt } = cameras[game];
    const [x, y, z] = face;
    const full = framing === 'full';
    const eyes = framing === 'eyes';
    const close = framing === 'face';
    const a = -yaw * rad, b = (pitch + (full ? 0 : tilt)) * rad;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    const fit = Math.min(1, w / h * 1.35);
    let extent;
    if (game === 'genshin') {
      // e1036: crop the roster camera's image plane instead of moving the
      // camera into the face. Rotate around the selected detail, keeping
      // its offset along camera-up so the pupil shader sees the same eye ray.
      const [cx, cy, cz] = lens.target;
      const gate = 2 * lens.distance * Math.tan(lens.fov * rad / 2);
      const roster = framing === 'roster';
      const pivotY = roster ? cy : full ? height / 2 : eyes ? 1.411 : close ? y : y - 0.135;
      const offset = pivotY - cy;
      gl.uniform3f(u.center, cx + sa * sb * offset, pivotY - cb * offset, cz + ca * sb * offset);
      gl.uniform1f(u.cropY, offset + pan);
      gl.uniform1f(u.cameraDistance, lens.distance);
      const span = full ? height * 1.09 : gate / (close ? 3 : 2);
      extent = (roster ? gate : eyes ? Math.max(gate / 16, 0.17 * h / w) : span / fit) / zoom;
    } else {
      const span = full ? height * 1.09 : close ? 0.47 : (game === 'endfield' ? 0.89 : 0.78);
      extent = span / fit / zoom;
      const targetY = full ? height / 2 : y - (close ? 0.025 : 0.135);
      gl.uniform3f(u.center, full ? 0 : x, targetY + pan, full ? z / 2 : z);
    }
    gl.uniformMatrix3fv(u.camera, false, [-ca, -sa*sb, sa*cb, 0, cb, sb, sa, -ca*sb, ca*cb]);
    gl.uniform3f(u.view, sa * cb, sb, ca * cb);
    gl.uniform2f(u.scale, 2 * h / w / extent, 2 / extent);
    gl.uniform2f(u.pixel, 1.8 * dpr / w, 1.8 * dpr / h);
    gl.uniform3f(u.light, s * horiz, up, c * horiz);
    gl.uniform3fv(u.lightColor, keyLight.color);
    gl.uniformMatrix3fv(u.lightSpace, false, lightSpace);
    gl.activeTexture(gl.TEXTURE0 + slots.length);
    gl.bindTexture(gl.TEXTURE_2D, depthPass ? depthPass.shadow : textures.get('cone.png'));
    gl.uniform1i(depthPass ? u.shadowMap : u.coneMap, slots.length);
    if (game === 'zzz') {
      gl.activeTexture(gl.TEXTURE0 + slots.length + 1);
      gl.bindTexture(gl.TEXTURE_2D, textures.get('character.f16'));
      gl.uniform1i(u.characterLut, slots.length + 1);
      gl.uniform1f(u.characterGrade, characterGrade);
    }
    gl.uniform1i(u.mode, mode);
    gl.uniform1i(u.shadows, shadows);
    for (const part of visible) draw(part);
    if (outline && !mode) {
      for (const part of visible) {
        if (game === 'endfield' ? part.name === 'endfield_luoxi_e501'
          : !/eye|pupil|brow|detail|secondary|blend|transparent/.test(part.name)) draw(part, true);
      }
    }
    gl.bindVertexArray(null);
    return enabled && effects.finish();
  }
  return { render, light: keyLight };
}
