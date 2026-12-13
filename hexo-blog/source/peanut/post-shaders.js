// WebGL 2 full-screen passes. Scene and history textures store premultiplied
// linear RGB and coverage. The blog background stays outside this graph.
export const screenVertex = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(uv * 2. - 1., 0., 1.);
}`;

const header = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 uv;
out vec4 outputColor;
uniform sampler2D source;
uniform float range;
uniform vec2 texel;
float peak(vec3 c) { return max(c.r, max(c.g, c.b)); }
const vec3 luma = vec3(.212672904, .715152204, .072175004);
vec3 readColor(vec2 p, vec3 fallback) {
  vec4 v = textureLod(source, p, 0.);
  return v.a > .0001 ? v.rgb * (range / v.a) : fallback;
}
`;

// The viewer has a fixed pose. Reuse history only at an unchanged camera,
// lighting and framing. This is the zero-motion case of the three resolves.
export const temporal = header + `
uniform sampler2D previous;
uniform vec2 jitter;
uniform float weight, sharpness;
vec3 toYCoCg(vec3 v) {
  return vec3(dot(v, vec3(.25, .5, .25)), (v.r - v.b) * .5, (-v.r + 2. * v.g - v.b) * .25);
}
vec3 toRGB(vec3 v) {
  return max(vec3(0.), vec3(v.x + v.y - v.z, v.x + v.z, v.x - v.y - v.z));
}
vec3 compressRGB(vec3 x) { return x / (1. + peak(x)); }
void main() {
  vec2 q = uv + jitter;
  vec4 src = textureLod(source, q, 0.);
  if (weight <= 0.) { outputColor = src; return; }
  vec4 old = textureLod(previous, uv, 0.);
  float alpha = mix(src.a, old.a, weight);
  if (alpha < .0001) { outputColor = vec4(0.); return; }
  if (min(src.a, old.a) < .0001) {
    outputColor = mix(src, old, weight);
    return;
  }
  vec3 current = src.rgb * (range / src.a);
  vec3 history = old.rgb * (range / old.a);
  vec3 result;
  #ifdef ZZZ
    // Remielle e11966. Five-tap sharpen and compressed RGB history clipping.
    vec2 d = texel * .5;
    vec3 a = readColor(q - d, current);
    vec3 b = readColor(q + d, current);
    vec3 corners = a + b + readColor(q + vec2(-d.x, d.y), current)
                         + readColor(q + vec2(d.x, -d.y), current);
    vec3 sharp = clamp(current + (current - .25 * corners) * sharpness, 0., 65472.);
    vec3 avg = compressRGB(max(((a + b) * 4. - current * 2. + sharp) / 7., vec3(0.)));
    a = compressRGB(a);
    b = compressRGB(b);
    vec3 c = compressRGB(sharp);
    float expand = 4. * abs(dot(avg - c, luma));
    vec3 center = (a + b) * .5;
    vec3 delta = compressRGB(history) - center;
    vec3 ratios = (.5 * abs(b - a) + expand) / max(abs(delta), vec3(.0001));
    vec3 clipped = center + delta * min(1., min(ratios.r, min(ratios.g, ratios.b)));
    vec3 resolved = mix(c, clipped, weight);
    result = resolved / max(.0001, 1. - peak(resolved));
  #else
    // NativeTAA and Luoxi e966 both use neighborhood statistics in YCoCg.
    vec3 low = vec3(65504.), high = -low, sum = vec3(0.), squared = vec3(0.);
    for (int y = -1; y <= 1; ++y)
      for (int x = -1; x <= 1; ++x) {
        vec3 sampleColor = toYCoCg(readColor(q + vec2(x,y) * texel, current));
        low = min(low, sampleColor);
        high = max(high, sampleColor);
        sum += sampleColor;
        squared += sampleColor * sampleColor;
      }
    vec3 mean = sum / 9.;
    vec3 sigma = sqrt(max(squared / 9. - mean * mean, vec3(0.)));
    #ifdef ENDFIELD
      vec3 bounds = (1.25 - .7 * smoothstep(vec3(20.), vec3(40.), 4. * sigma)) * sigma;
      vec3 c = toYCoCg(current);
      vec3 h = clamp(toYCoCg(history), min(mean - bounds, c), max(mean + bounds, c));
      vec3 normalized = mix(c / (1. + 4. * c.x), h / (1. + 4. * h.x), weight);
      result = toRGB(normalized / max(1. - 4. * normalized.x, .001));
    #else
      vec3 h = clamp(toYCoCg(history), max(low, mean - 1.25 * sigma), min(high, mean + 1.25 * sigma));
      result = mix(current, toRGB(h), weight);
    #endif
  #endif
  outputColor = vec4(result * (alpha / range), alpha);
}`;

const filtering = header + `
vec3 safeColor(vec2 p) {
  return clamp(textureLod(source, p, 0.).rgb * range, 0., 60000.);
}
vec3 tent(vec2 p, bool suppressFireflies) {
  vec3 sum = vec3(0.);
  float total = 0.;
  for (int y = -1; y <= 1; ++y)
    for (int x = -1; x <= 1; ++x) {
      vec3 c = safeColor(p + vec2(x,y) * texel);
      float w = (x == 0 ? 2. : 1.) * (y == 0 ? 2. : 1.);
      if (suppressFireflies) w /= 1. + dot(c, vec3(.2126, .7152, .0722));
      sum += c * w;
      total += w;
    }
  return sum / total;
}
`;

const knee = `
float highlightFraction(float value, vec4 threshold) {
  float amount = clamp(value - threshold.y, 0., threshold.z);
  return max(threshold.w * amount * amount, value - threshold.x) / max(value, .0001);
}
`;

export const prefilter = filtering + knee + `
uniform vec4 threshold;
uniform float exposure;
#ifdef ENDFIELD
// e971 uses top-down offsets. Keep its repeated (-1,1) sample.
const vec3 kernel[13] = vec3[13](
  vec3(0,0,4), vec3(-2,-2,1), vec3(2,-2,1), vec3(2,2,1), vec3(-2,2,1),
  vec3(-2,0,2), vec3(2,0,2), vec3(0,2,2), vec3(0,-2,2),
  vec3(-1,1,4), vec3(1,1,4), vec3(-1,-1,4), vec3(-1,1,4));
#endif
void main() {
  #ifdef ENDFIELD
    vec3 sum = vec3(0.);
    float total = 0.;
    for (int i = 0; i < 13; ++i) {
      vec3 c = safeColor(uv + kernel[i].xy * vec2(texel.x, -texel.y));
      c *= highlightFraction(peak(c), threshold) * exposure;
      float w = kernel[i].z / (1. + dot(c, luma));
      sum += c * w;
      total += w;
    }
    vec3 bright = sum / total;
  #else
    vec3 c = tent(uv, true);
    vec3 bright = c * highlightFraction(dot(c, vec3(.2126, .7152, .0722)), threshold);
  #endif
  outputColor = vec4(bright / range, 1.);
}`;

export const downsample = filtering + `
uniform vec2 axis;
void main() {
  #ifdef ENDFIELD
    // LuoxiBloomDownsampleCS: separable binomial filter on the lower grid.
    vec3 c = 70. * safeColor(uv);
    c += 56. * (safeColor(uv - axis) + safeColor(uv + axis));
    c += 28. * (safeColor(uv - 2. * axis) + safeColor(uv + 2. * axis));
    c += 8. * (safeColor(uv - 3. * axis) + safeColor(uv + 3. * axis));
    c += safeColor(uv - 4. * axis) + safeColor(uv + 4. * axis);
    c /= 256.;
  #else
    vec3 c = tent(uv, false);
  #endif
  outputColor = vec4(c / range, 1.);
}`;

export const upsample = filtering + `
uniform sampler2D fine;
uniform float scatter;
#ifdef ENDFIELD
// e1007-e1035. Four bilinear samples implement the 4x4 cubic B-spline.
vec3 cubic(vec2 p) {
  vec2 pos = p / texel + .5;
  vec2 base = floor(pos);
  vec2 f = fract(pos);
  vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6.;
  vec2 w1 = 2. / 3. + (f * .5 - 1.) * f * f;
  vec2 w3 = f * f * f / 6.;
  vec2 lo = w0 + w1, hi = 1. - lo;
  vec2 a = (base - 1.5 + w1 / lo) * texel;
  vec2 b = (base + .5 + w3 / hi) * texel;
  return mix(mix(safeColor(a), safeColor(vec2(b.x, a.y)), hi.x),
             mix(safeColor(vec2(a.x, b.y)), safeColor(b), hi.x), hi.y);
}
#endif
void main() {
  #ifdef ENDFIELD
    vec3 coarse = cubic(uv);
  #else
    vec3 coarse = tent(uv, false);
  #endif
  vec3 detailed = textureLod(fine, uv, 0.).rgb;
  outputColor = vec4(mix(detailed, coarse / range, scatter), 1.);
}`;

// Both captured LUTs store 32 blue slices of 32x32 texels, red varying fastest.
export const grade = `
vec3 grade(highp sampler2D lut, vec3 radiance) {
  vec3 logColor = log2(max(radiance * 5.555556 + .047996, vec3(1.e-20)));
  #ifdef ENDFIELD
    logColor = logColor * .30103 * .244161 + .386036;
  #else
    logColor = logColor * .073499784 + .386036;
  #endif
  vec3 coord = clamp(logColor, 0., 1.) * 31.;
  vec2 p = (vec2(32. * floor(coord.b) + coord.r, coord.g) + .5) / vec2(1024., 32.);
  vec3 lo = textureLod(lut, p, 0.).rgb;
  vec3 hi = textureLod(lut, p + vec2(1./32., 0.), 0.).rgb;
  return mix(lo, hi, fract(coord.b));
}
`;

export const displayTransfer = `
vec3 displayColor(vec3 linear) {
  linear = max(linear, vec3(0.));
  return mix(1.055 * pow(linear, vec3(1. / 2.4)) - 0.055, linear * 12.92,
             lessThanEqual(linear, vec3(0.0031308)));
}
`;

export const composite = header + grade + displayTransfer + knee + `
uniform sampler2D bloom, lut;
uniform float exposure, intensity, sharpness;
#ifdef GENSHIN
vec3 tone(vec2 p, vec3 fallback) {
  vec3 bright = textureLod(bloom, p, 0.).rgb * range;
  vec3 x = (readColor(p, fallback) + bright * intensity) * exposure;
  return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.);
}

// Peanut FXAA_PS works in tone-mapped space when temporal AA is inactive.
uniform bool spatial;
float brightness(vec3 v) { return dot(v, vec3(.299, .587, .114)); }
vec3 fxaa(vec3 raw, vec3 color) {
  vec2 dx = vec2(texel.x, 0.), dy = vec2(0., texel.y);
  float n = brightness(tone(uv + dy, raw)), s = brightness(tone(uv - dy, raw));
  float w = brightness(tone(uv - dx, raw)), e = brightness(tone(uv + dx, raw));
  float m = brightness(color);
  float low = min(m, min(min(n,s), min(w,e)));
  float high = max(m, max(max(n,s), max(w,e)));
  if (high - low < max(.0833, high * .125)) return color;
  vec2 dir = vec2(2. * m - (n + s), w + e - 2. * m);
  float reduce = max((n + s + w + e) * .03125, .0078125);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -8., 8.) * texel;
  vec3 a = .5 * (tone(uv - dir / 6., raw) + tone(uv + dir / 6., raw));
  vec3 b = .5 * a + .25 * (tone(uv - dir * .5, raw) + tone(uv + dir * .5, raw));
  float l = brightness(b);
  return l < low || l > high ? a : b;
}
#elif defined(ENDFIELD)
uniform vec4 vignetteCenter, vignetteShape, threshold;
uniform vec3 vignetteColor, bloomTint;
uniform float attenuation, lutScale;

float brightness(vec3 color) { return dot(color, vec3(.5, 1., .5)); }
vec3 sharpen(vec3 center) {
  vec2 dx = vec2(texel.x, 0.), dy = vec2(0., texel.y);
  vec3 n = readColor(uv + dy, center), s = readColor(uv - dy, center);
  vec3 w = readColor(uv - dx, center), e = readColor(uv + dx, center);
  vec3 low = min(min(n,s),min(w,e)), high = max(max(n,s),max(w,e));
  // Preserve the sign above 1.0. Bright HDR neighbors can all exceed white.
  vec3 lowerLimit = mix(-.25 * low / max(high, vec3(1.e-6)), vec3(-1.), equal(high, vec3(0.)));
  vec3 denominator = mix(low - 1., vec3(1.e-6), equal(low, vec3(1.)));
  vec3 upperLimit = .25 * (1. - high) / denominator;
  float limit = clamp(peak(max(lowerLimit, upperLimit)), -.1875, 0.);
  float m = brightness(center);
  vec4 l = vec4(brightness(n), brightness(w), brightness(e), brightness(s));
  float lMin = min(m, min(min(l.x,l.y), min(l.z,l.w)));
  float lMax = max(m, max(max(l.x,l.y), max(l.z,l.w)));
  float edge = clamp(abs(dot(l,vec4(.25)) - m) / max(1.e-6, lMax - lMin), 0., 1.);
  float k = limit * sharpness * (1. - .5 * edge);
  return (center + k * (n + w + s + e)) / (1. + 4. * k);
}

vec3 vignette(vec2 p) {
  float mode = vignetteCenter.w;
  float size = vignetteShape.x;
  float aspect = texel.y / texel.x;
  vec2 dist = abs(p - vignetteCenter.xy) * mix(size, 1., mode);
  dist.x *= mix(1., 1.5 * clamp(1.05 * size, 0., 1.), mode);
  dist.x *= mix(mix(1., aspect, vignetteShape.w), aspect * .5625, mode);
  dist.y = dist.y * mix(1., 2. * size, mode) + 5. * clamp(size - 2.8, 0., 1.);
  vec2 curve = pow(clamp(dist, 0., 1.), vignetteShape.zz);
  float amount = pow(clamp(1. - dot(curve, curve), 0., 1.), vignetteShape.y);
  return mix(vignetteColor, vec3(1.), amount);
}

vec3 luoxi(vec3 raw) {
  // LuoxiTonemapUberPostPS e1055: sharpen, exposure, bloom, vignette,
  // LUT, piecewise sRGB transfer and sub-code-value display dither.
  vec3 scene = sharpen(raw) * exposure;
  vec3 bright = textureLod(bloom, uv, 0.).rgb * range;
  vec3 curve = pow(max(bright, vec3(0.)), vec3(.33)) * 1.4938 - .7;
  bright = mix(bright, curve, greaterThan(bright * (1. - attenuation), vec3(.3)));
  float reduction = highlightFraction(peak(scene), threshold) * attenuation;
  vec3 hdr = mix(scene, scene * (1. - reduction) + bright * bloomTint, intensity);
  vec2 p = vec2(uv.x, 1. - uv.y);
  vec3 color = grade(lut, hdr * vignette(p) * lutScale);
  vec3 srgb = mix(1.055 * pow(abs(color), vec3(1./2.4)) - .055, color * 12.92,
                  lessThanEqual(color, vec3(.0031308)));
  float seed = dot(vec2(171.,231.), p / texel);
  return srgb + (fract(seed * vec3(1./103.,1./71.,1./97.)) - .5) * (.35/255.);
}
#endif
void main() {
  vec4 src = textureLod(source, uv, 0.);
  if (src.a < .0001) { outputColor = vec4(0.); return; }
  vec3 raw = src.rgb * (range / src.a);
  #ifdef GENSHIN
    vec3 color = tone(uv, raw);
    if (spatial) color = fxaa(raw, color);
    color = pow(max(color, vec3(0.)), vec3(1./2.2));
  #elif defined(ZZZ)
    // Event 12209 targets an sRGB RTV. Encode the final linear grade once,
    // before premultiplying coverage for the browser canvas.
    vec3 color = displayColor(grade(lut, raw * exposure));
  #else
    vec3 color = luoxi(raw);
  #endif
  outputColor = vec4(clamp(color, 0., 1.) * src.a, src.a);
}`;
