import { marionetteEye } from './marionette-eye.js';
import { grade, displayTransfer } from './post-shaders.js';

// These are forward WebGL adaptations of Peanut's character passes.
// Names match the static glTF materials, not the scene's generic PBR slots.
const materials = {
  body: ['ob_body', 'ob_dress', 'ob_dress01', 'zzz_body_map1', 'zzz_body_map2',
    ...[464, 468, 472, 487, 491, 496].map(n => 'endfield_luoxi_e' + n)],
  crystal: ['ob_body01'],
  hair: ['ob_hair', 'hair2', 'zzz_hair', 'endfield_luoxi_e501'],
  hairB: ['endfield_luoxi_e506'],
  skin: ['endfield_luoxi_e482'],
  face: ['lower_face', 'zzz_face_main', 'endfield_luoxi_e477'],
  upper: ['upper_face'],
  detail: ['brow', 'zzz_face_secondary', 'zzz_face_detail', 'endfield_luoxi_e453'],
  eye: ['pupil', 'zzz_eye', 'endfield_luoxi_e458'],
  fringe: ['zzz_hair_shadow', 'zzz_hair_shadow_blend'],
  wings: ['zzz_wings'],
  sheer: ['zzz_body_map1_transparent', 'zzz_body_map2_transparent']
};

const kinds = Object.keys(materials);
export function materialId(name) {
  const id = kinds.findIndex(key => materials[key].includes(name));
  if (id < 0) throw new Error('Unknown Peanut material: ' + name);
  return id;
}

const common = `
precision highp float;
precision highp int;
${kinds.map((key, i) => 'const int ' + key.toUpperCase() + ' = ' + i + ';').join('\n')}
uniform int kind;
uniform bool outline;
uniform vec3 view, center;
uniform float cameraDistance;
uniform mat3 lightSpace;
vec3 shadowPosition(vec3 world) {
  return lightSpace * (world - vec3(0., 0.84, 0.14));
}
`;

export const depthVertex = `#version 300 es
${common}
layout(location = 0) in vec3 position;
layout(location = 3) in vec2 uv0;
uniform mat4 model;
out vec2 uv;
void main() {
  uv = uv0;
  gl_Position = vec4(shadowPosition((model * vec4(position, 1.)).xyz), 1.);
}`;

export const depthFragment = `#version 300 es
${common}
in vec2 uv;
uniform sampler2D baseMap, maskMap;
void main() {
  #ifdef ENDFIELD
    if (kind == HAIRB && (texture(maskMap, uv).r < .3 || texture(baseMap, uv).a < .4)) discard;
  #endif
}`;

export const vertex = `#version 300 es
${common}
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec4 tangent;
layout(location = 3) in vec2 uv0;
layout(location = 4) in vec2 uv1;
layout(location = 5) in vec2 uv2;
layout(location = 6) in vec2 uv3;
layout(location = 7) in vec4 color0;
out vec4 faceControls;
#ifdef GENSHIN
out float vertexRed;
#endif
uniform mat4 model;
uniform mat3 camera;
uniform vec2 scale;
uniform vec2 pixel, jitter;
#ifdef GENSHIN
uniform float cropY;
#endif
out vec3 N, world;
out vec4 T;
out vec2 uv;
out vec2 colorUV;
void main() {
  N = normalize(mat3(model) * normal);
  T = vec4(mat3(model) * tangent.xyz, tangent.w);
  vec3 local = position;
  // GenshinFaceVertexShader: discard the neutral expression occluder.
  if (kind == UPPER && uv2.x > 0.05) local = vec3(0.);
  world = (model * vec4(local, 1.)).xyz;
  vec3 p = camera * (world - center);
  #ifdef GENSHIN
    float w = 1. - p.z / cameraDistance;
    float near = .01, far = cameraDistance + 3.;
    float z = ((far + near) * w - 2. * far * near / cameraDistance) / (far - near);
    gl_Position = vec4((p.xy - vec2(0., cropY * w)) * scale, z, w);
  #else
    gl_Position = vec4(p.xy * scale, -p.z * 0.5, 1.);
  #endif
  gl_Position.xy += 2. * jitter * gl_Position.w;
  if (outline) {
    gl_Position.xy += (camera * N).xy * pixel * gl_Position.w;
    gl_Position.z += 0.001 * gl_Position.w;
  }
  #ifdef GENSHIN
    vertexRed = color0.r;
  #endif
  int flags = int(color0.b * 255. + 0.5);
  faceControls = vec4(uv3.x, 1. - uv3.y, float((flags & 16) != 0), float(flags & 3));
  uv = uv0;
  colorUV = kind == UPPER ? uv1 : uv0;
  #if defined(GENSHIN) || defined(ZZZ)
    uv.y = 1. - uv.y;
    colorUV.y = 1. - colorUV.y;
  #endif
}`;

export const fragment = `#version 300 es
${common}
in vec3 N, world;
in vec4 T;
in vec2 uv;
in vec2 colorUV;
uniform sampler2D baseMap, normalMap, maskMap, detailMap, rampMap;
uniform sampler2D controlMap, iris4Map, matcapMap, sparkleMap, packedRampMap;
#ifdef GENSHIN
in float vertexRed;
uniform vec4 terminator, metalOverride, faceTint;
uniform sampler2D specularMap;
uniform mat4 worldToSphere[15];
uniform sampler2D coneMap;
#else
uniform highp sampler2DShadow shadowMap;
#endif
uniform mat3 camera;
uniform vec3 light, lightColor;
uniform int mode;
uniform bool hasNormal, hasControl, shadows;
in vec4 faceControls;
#ifdef ZZZ
uniform mat4 model;
uniform vec3 palette[15];
uniform float bandWidths[5], shadowOffset, characterGrade;
uniform highp sampler2D characterLut;
uniform sampler2D patternMap;
${grade}
#endif
uniform bool blendFringe, postEnabled;
uniform float sceneRange;
out vec4 frag;

vec3 surfaceNormal() {
  vec3 n = normalize(N);
  if (hasNormal) {
    vec3 t = normalize(T.xyz - n * dot(T.xyz, n));
    vec3 b = cross(n, t) * T.w;
    vec2 xy = texture(normalMap, uv).rg * 2. - 1.;
    #ifdef ZZZ
      xy -= 0.004;
    #endif
    float z = sqrt(max(0., 1. - dot(xy, xy)));
    n = normalize(t * xy.x + b * xy.y + n * z);
  }
  return n;
}

${displayTransfer}

vec3 sceneColor(vec3 radiance) {
  // A branch here fails FXC's dynamic shader compilation after the glint discard.
  vec3 c = max(radiance, vec3(0.));
  return mix(displayColor(c), c / sceneRange, float(postEnabled));
}

#ifdef GENSHIN
// muou_light e11340. Evaluate Peanut's ellipsoid visibility at the fragment
// itself, without the desktop half-resolution AO and bilateral reconstruction.
float proxyVisibility(vec3 normal) {
  vec3 bent = normal + vec3(0., 0.5 * light.y, 0.);
  bent += normal.y * (light - bent);
  float ao = 1.;
  for (int i = 0; i < 15; ++i) {
    vec3 p = (worldToSphere[i] * vec4(world, 1.)).xyz;
    float d2 = dot(p, p);
    float falloff = max(1. - d2 * 0.017777778, 0.);
    if (falloff == 0.) continue;
    vec3 n = normalize(mat3(worldToSphere[i]) * bent);
    float inv = inversesqrt(max(d2, 1e-20));
    float radius = 0.5 * inv;
    float visible = textureLod(coneMap, vec2(dot(n, -p * inv), radius), 0.).a;
    ao *= 1. + falloff * falloff * ((1. - radius * radius) * visible - 1.);
  }
  return clamp(ao, 0., 1.);
}
#elif defined(ENDFIELD)
// LuoxiBodyLightingPS e688. Pair the 5x5 tent taps into 3x3 bilinear
// comparison samples. The web renderer uses a local tile, not the scene atlas.
void tentAxis(float k, out vec3 weight, out vec3 offset) {
  float lo = min(k, 0.), hi = max(k, 0.);
  float a = 0.5 * (k + 0.5) * (k + 0.5);
  vec3 right = 0.16 * vec3(1. - k, 2. + k - hi * hi, a);
  weight = right + 0.16 * vec3(a - k, 2. - k - lo * lo, 1. + k);
  offset = right / weight + vec3(-2.5, -0.5, 1.5);
}

float luoxiVisibility() {
  vec3 tc = shadowPosition(world + normalize(N) * 0.0014) * 0.5 + 0.5;
  vec2 size = vec2(textureSize(shadowMap, 0));
  vec2 center = floor(tc.xy * size + 0.5);
  vec2 k = tc.xy * size - center;
  vec3 wx, wy, dx, dy;
  tentAxis(k.x, wx, dx);
  tentAxis(k.y, wy, dy);
  float v = 0.;
  for (int j = 0; j < 3; ++j)
    for (int i = 0; i < 3; ++i) {
      vec2 tap = (center + vec2(dx[i], dy[j])) / size;
      v += wx[i] * wy[j] * texture(shadowMap, vec3(tap, tc.z - 0.00035));
    }
  return clamp(v, 0., 1.);
}
#else
// e7367 compares the center and eight samples on a circle of radius sqrt(2).
float remielleVisibility(vec3 normal) {
  vec3 tc = shadowPosition(world + normal * shadowOffset) * 0.5 + 0.5;
  vec2 stepUV = 1. / vec2(textureSize(shadowMap, 0));
  float sum = 0.;
  for (int y = -1; y <= 1; ++y)
    for (int x = -1; x <= 1; ++x) {
      float stride = (x == 0 || y == 0) ? 1.414214 : 1.;
      sum += texture(shadowMap, tc + vec3(vec2(x,y) * stride * stepUV, -0.00035));
    }
  return sum / 9.;
}

#endif

#ifdef GENSHIN

${marionetteEye}
#endif

float faceBand(float width) {
  vec2 coord = vec2(light.x > 0. ? 1. - uv.x : uv.x, uv.y);
  float forward = normalize(light.xz).y;
  #ifdef GENSHIN
    // The two halves of FaceSDF occupy red and alpha, with inverted V.
    vec2 sdf = texture(maskMap, vec2(coord.x, 1. - coord.y)).ra;
    float d = 0.5 * (sdf.y > 0.0001 ? 1. + sdf.y : sdf.x);
    float threshold = 0.5 - 0.5 * forward;
    return 1. / (1. + exp(-100. * (d - clamp(threshold, 0.03, 0.97))));
  #elif defined(ZZZ)
    // Remielle's head frame and mirrored side differ from Marionette's.
    vec2 plane = light.xz + 0.5 * abs(dot(normalize(model[0].xyz), light)) * normalize(model[1].xyz).xz;
    vec2 local = vec2(dot(plane, model[2].xz), dot(plane, model[1].xz));
    float angle = atan(abs(local.x), local.y) / 3.141593;
    bool flip = local.x < 0.;
    float sampled = texture(maskMap, vec2(flip ? 1. - uv.x : uv.x, uv.y)).r;
    float d = faceControls.z > 0.5 ? sampled : (flip ? faceControls.y : faceControls.x);
    float edge = 0.6 + (1.2 * d - 0.6) / (4. * width + 1.);
    return smoothstep(angle, angle + width, edge);
  #else
    // Luoxi event 701 stores two directional thresholds in RG.
    vec2 rg = texture(maskMap, vec2(light.x > 0. ? uv.x : 1. - uv.x, uv.y)).rg;
    float limit = clamp(0.5 - 0.5 * forward, 0.001, 0.999);
    float weight = smoothstep(max(2. * limit - 1., 0.), min(2. * limit, 1.), dot(rg, vec2(0.5)));
    return clamp(weight + max(0., 0.5 * forward), 0., 1.);
  #endif
}

void main() {
  vec4 color = texture(baseMap, colorUV);
  vec4 mask = texture(maskMap, uv);
  #ifdef ENDFIELD
    if (kind == HAIRB && (mask.r < 0.30 || color.a < 0.40)) discard;
  #endif
  if (outline) {
    vec3 ink = displayColor(color.rgb) * 0.38 + vec3(0.05, 0.035, 0.07);
    frag = vec4(sceneColor(pow(ink, vec3(2.2))), 1.);
    return;
  }
  vec3 n = surfaceNormal();
  float alpha = kind == SHEER ? color.a * 0.68 : (blendFringe ? 0.55 : 1.);
  #ifdef ZZZ
    // Straight alpha here is premultiplied by the WebGL SRC_ALPHA blend factor.
    if (kind == EYE) alpha = color.a;
  #endif
  #ifdef GENSHIN
    if (kind == EYE) {
      if (mode == 0) {
        vec3 eyeColor = eyeRadiance(n, vertexRed > 0.5);
        frag = vec4(sceneColor(eyeColor), 1.);
        return;
      }
      if (vertexRed > 0.5) discard;
    }
  #endif
  if (mode == 1) { frag = vec4(displayColor(color.rgb), alpha); return; }
  if (mode == 2) { frag = vec4(n * 0.5 + 0.5, alpha); return; }

  bool isHair = kind == HAIR || kind == HAIRB || kind == FRINGE;
  bool isFace = kind == FACE || kind == UPPER;
  float nl = dot(n, light);
  float nh = max(0., dot(n, normalize(view + light)));
  float rim = pow(1. - clamp(dot(n, view), 0., 1.), 3.);
  float band = smoothstep(-0.13, 0.02, nl);
  vec3 shade = vec3(0.59, 0.55, 0.71);
  float spec = 0., width = 0.05;
  vec3 highlight = vec3(1.);
  #ifdef ZZZ
    int region = (isFace || kind == DETAIL || kind == EYE)
      ? int(clamp(round(faceControls.w), 0., 2.)) : 4 - min(4, int(5. * mask.r));
    width = max(bandWidths[region], 0.00001);
  #endif
  if (isFace) {
    band = faceBand(width);
    shade = vec3(0.82, 0.57, 0.60);
    rim = 0.;
  } else if (kind == EYE || kind == DETAIL) {
    band = 1.;
    rim = 0.;
  } else {
    #ifdef GENSHIN
      // ILM.a selects one of five regions. G is occlusion, B gates specular.
      float region = mask.a >= 0.8 ? 1. : mask.a >= 0.6 ? 4. :
                     mask.a >= 0.4 ? 2. : mask.a >= 0.2 ? 3. : 0.;
      float centered = mask.g - 0.5;
      float ao = vertexRed * (2. * centered * abs(centered) + 0.5);
      float combined = 0.5 * (ao + nl * 0.4975 + 0.5);
      if (ao < 0.05 || ao > 0.95) combined = step(0.95, ao);
      // EvaluateIlmTerminator and SampleBodyShadowRamp. PNG rows run top down.
      float depth = (terminator.x - combined) / terminator.x;
      float rampX = clamp(1. - depth / terminator.y, 0.002, 0.998);
      float row = 0.05 + 0.1 * region;
      vec3 day = textureLod(rampMap, vec2(rampX, row), 0.).rgb;
      vec3 night = textureLod(rampMap, vec2(rampX, row + 0.5), 0.).rgb;
      shade = mix(night, day, terminator.z);
      band = step(terminator.x, combined);
      if (mask.r > 0.9) {
        highlight = nh > metalOverride.w ? metalOverride.rgb
          : textureLod(specularMap, vec2(nh, 0.5), 0.).rgb;
        spec = mask.b * max(nl, 0.);
      } else {
        spec = pow(nh, 54.) * mask.b * 0.26;
      }
      if (kind == CRYSTAL) spec += rim * texture(normalMap, uv).b * 0.48;
    #elif defined(ZZZ)
      // The packed normal's blue channel offsets N.L, not the auxiliary texture.
      float offset = texture(normalMap, uv).b * 2. - 1.;
      float response = nl + 2. * offset;
      band = smoothstep(-0.3333 - 0.5 * width, -0.3333 + 0.5 * width, response);
      highlight = palette[region + 10];
      spec = pow(nh, mix(12., 85., mask.g)) * mask.b;
      if (kind == WINGS) {
        vec3 pattern = texture(patternMap, uv).rgb;
        color.rgb = mix(color.rgb, pattern, rim * texture(detailMap, uv).g);
      }
    #else
      band = smoothstep(-0.12, 0.07, nl);
    #endif
    #ifndef ENDFIELD
    if (isHair) {
      float streak = dot(n, normalize(view + light));
      spec += 0.13 * smoothstep(0.925, 0.98, streak) + 0.04 * smoothstep(0.8, 0.86, streak);
    }
    #endif
  }
  float direct = 1.;
  #ifdef ZZZ
    if (shadows && kind != EYE && kind != DETAIL) direct = remielleVisibility(n);
  #elif defined(ENDFIELD)
    if (shadows) direct = luoxiVisibility();
  #endif
  vec3 illumination = vec3(1.);
  #ifdef ENDFIELD
    vec4 control = texture(controlMap, uv);
    float rampX = clamp(0.5 + 0.5 * nl, 0.005, 0.995);
    if (isFace) rampX = mix(band, rampX, control.g);
    vec4 response = textureLod(rampMap, vec2(rampX, 0.5), 0.);
    if (kind == BODY) {
      // BodyLightingPS reads metallic from R, roughness from B and the
      // auxiliary mask from 1-A. The last outfit draw uses a constant material.
      if (!hasControl) control = vec4(0., 1., 0.6, 0.5);
      float metal = control.r;
      float rough = clamp(control.b, 0.12, 0.98);
      vec3 lookup = texture(detailMap, vec2(clamp(nh, 0.001, 0.999), rough)).rgb;
      vec3 f0 = mix(vec3(0.04 * control.g), color.rgb, metal);
      illumination = mix(vec3(0.32, 0.34, 0.45), response.rgb, 0.76);
      illumination += lookup * f0 * (0.12 + 0.22 * rim) * (1. - rough);
      spec = pow(nh, mix(108., 9., rough)) * (1. - rough) *
             (0.12 + 0.68 * metal) * (0.55 + 0.45 * control.a);
      band = response.a;
    } else if (isHair) {
      vec3 halfLight = normalize(view + light);
      vec3 strand = normalize(cross(n, T.xyz) * T.w + n * (control.g - 0.5) * 0.28);
      float along = dot(strand, halfLight);
      float lobe = pow(max(0., 1. - along * along), 45.);
      vec3 lookup = texture(detailMap, vec2(clamp(nh, 0.001, 0.999), clamp(control.b, 0.01, 0.99))).rgb;
      spec = (lobe * control.a * 0.76 + lookup.g * 0.22) * smoothstep(0., 0.6, nl);
      illumination = mix(vec3(0.55, 0.45, 0.46), response.rgb, 0.56);
      band = smoothstep(-0.16, 0.26, nl);
    } else {
      illumination = mix(vec3(0.69, 0.46, 0.43), response.rgb, 0.57);
      shade = vec3(0.78, 0.54, 0.53);
      if (kind == EYE) {
        illumination = vec3(1.);
        spec = texture(detailMap, uv).r * 0.47;
      }
    }
  #endif
  // All color samplers have already been decoded into scene-linear space.
  // Each game maps direct visibility to its own material response.
  vec3 lit;
  #if defined(GENSHIN)
    if (isFace || kind == DETAIL) {
      vec3 faceShade = mix(faceTint.rgb, vec3(1.), band);
      lit = color.rgb * mix(faceShade, vec3(faceTint.a), band);
    } else {
      lit = color.rgb * mix(shade, vec3(terminator.w), band) + spec * highlight;
    }
    if (shadows) {
      float ao = proxyVisibility(n);
      float diffuseAO = mix(ao, 1., 0.8 * color.a);
      lit *= mix(0.785398, 1., diffuseAO);
    }
  #elif defined(ZZZ)
    // Fold the material-dependent character LUT (e10165) into the draw.
    // The general LUT runs after temporal resolve, once per covered pixel.
    vec3 diffuse = mix(palette[region + 5], palette[region], band * direct);
    lit = (color.rgb * diffuse + highlight * spec * direct) * lightColor;
    float bypass = 0.;
    if (kind == HAIR || kind == FRINGE || kind == BODY || kind == WINGS)
      bypass = texture(detailMap, uv).b * 0.3333;
    if (postEnabled && characterGrade > 0.)
      lit = mix(grade(characterLut, lit * characterGrade), lit, bypass);
  #else
    if (kind == EYE || kind == DETAIL) direct = 1.;
    vec3 energy = kind == EYE ? vec3(1.12) : lightColor * 0.61;
    vec3 diffuse = color.rgb * illumination * mix(shade, vec3(1.), band);
    lit = energy * diffuse * mix(vec3(0.52, 0.48, 0.57), vec3(1.), direct)
          + spec * direct * vec3(1., 0.9, 0.87);
  #endif
  frag = vec4(sceneColor(lit), alpha);
}`;
