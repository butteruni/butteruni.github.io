// Static pose of GenshinEyeSemanticPixelShader. The two original draws
// (muou_light 10567 and muou_all_resource 1036) share the iris calculations.
// Work in capture UVs throughout. The eight unpacked PNGs have inverted rows.
export const marionetteEye = `
struct EyeMaterial {
  vec4 EyeOrigin, EyeDownAxis, EyeForwardAxis;
  vec4 IrisCenter, IrisShape, IrisDepthProfile, IrisUvScale, IrisUvOffset;
  vec4 IrisSpecularCenter, IrisSpecularShape, IrisSpecularColor, IrisSpecularFloor;
  vec4 IrisSpecularControls, IrisCompositeControls, IrisKeyLightOffset;
  vec4 IrisNormalFlip, IrisNormalControls, IrisMatcapTint, IrisMatcapRemap;
  vec4 PrimaryDecalBlend, PrimaryDecalTint, PrimaryDecalRampDirection, PrimaryDecalRampControls;
  vec4 SecondaryDecalBlend, SecondaryDecalTint, SecondaryDecalRampDirection, SecondaryDecalRampControls;
  vec4 TertiaryDecalBlend, TertiaryDecalTint, TertiaryDecalRampControls;
  vec4 SparkleTint, SparkleControls, SparkleUvControls, SparkleFeatureFlags;
};
uniform EyeMaterial eye;

vec4 eyeSample(sampler2D tex, vec2 p) {
  return texture(tex, vec2(p.x, 1. - p.y));
}

float irisHeight(vec2 p) {
  vec2 disc = (p - eye.IrisCenter.xy) / eye.IrisShape.x;
  return pow(min(dot(disc, disc), 1.), 0.5 * eye.IrisDepthProfile.z);
}

vec2 traceIris(vec2 p, vec2 slope, float cosine) {
  // Bracket the intersection in 4-16 steps, then refine up to three times.
  int count = int(ceil(16. - 12. * min(abs(cosine), 1.)));
  float stepSize = 1. / float(count);
  vec2 ray = -eye.IrisShape.z * slope;
  float depth = 1., residual = 1. - irisHeight(p), previous = residual;
  vec2 hit = p;
  for (int i = 0; i < count; ++i) {
    if (residual < 0.) break;
    previous = residual;
    depth -= stepSize;
    hit = p + (1. - depth) * ray;
    residual = depth - irisHeight(hit);
  }
  float nearDepth = depth + stepSize;
  for (int i = 0; i < 3; ++i) {
    if (abs(residual - previous) < 1e-7) break;
    float root = (nearDepth * residual - previous * depth) / (residual - previous);
    vec2 q = p + (1. - root) * ray;
    float error = root - irisHeight(q);
    if (abs(error) <= .01) return q;
    if (error < 0.) { depth = root; residual = error; }
    else { nearDepth = root; previous = error; }
  }
  return hit;
}

vec3 decal(vec3 base, vec4 layer, vec4 tint, float strength, float coverage) {
  return mix(base, layer.rgb * tint.rgb * strength, clamp(layer.a * strength, 0., 1.) * coverage);
}
vec3 decalRamp(vec2 p, vec2 direction, float row) {
  float u = clamp(0.5 + dot(p - 0.5, normalize(direction)), 0., 1.);
  return eyeSample(rampMap, vec2(u, row)).rgb;
}

vec3 eyeGlint(vec2 p) {
  // COLOR_0.r marks the separate front shell. Its empty area must not
  // write depth or hide the iris. This material has no UV oscillation.
  float angle = eye.SparkleControls.z;
  float c = cos(angle), s = sin(angle);
  vec2 pivot = eye.SparkleUvControls.xy;
  vec2 rotated = pivot + mat2(c, -s, s, c) * (p - pivot);
  float amount = eyeSample(sparkleMap, rotated).r - eye.SparkleControls.y;
  if (amount <= 0.) discard;
  float u = clamp(amount / max(.01, eye.SparkleFeatureFlags.w), 0., 1.);
  return eye.SparkleControls.x * eye.SparkleTint.rgb * eyeSample(packedRampMap, vec2(u, .875)).rgb;
}

vec3 iris(vec2 p, vec3 n) {
  vec2 q = p - eye.IrisCenter.xy;
  float r2 = eye.IrisShape.x * eye.IrisShape.x;
  float coverage = eyeSample(matcapMap, p).a *
      (1. - smoothstep((1. - eye.IrisShape.y) * r2, r2, dot(q, q)));
  vec3 base = eyeSample(baseMap, p).rgb;
  if (coverage <= .01) return base;

  vec3 up = -eye.EyeDownAxis.xyz;
  vec3 axis = cross(up, eye.EyeForwardAxis.xyz);
  bool positive = dot(world - eye.EyeOrigin.xyz, axis) > 0.;
  vec3 vertical = normalize(up - dot(up, n) * n);
  vec3 horizontal = normalize(cross(vertical, n)) * (positive ? 1. : -1.);
  vec3 ray = normalize(center + cameraDistance * view - world);
  float cosine = dot(n, ray);
  vec2 slope = vec2(dot(horizontal, ray) * (positive ? -1. : 1.), dot(vertical, ray))
             / max(cosine, 0.00001);
  vec2 lens = traceIris(p, slope, cosine);
  vec4 refracted = eyeSample(baseMap, (lens - eye.IrisCenter.xy) * eye.IrisUvScale.xy + eye.IrisUvOffset.xy);

  vec3 key = normalize(light + eye.IrisKeyLightOffset.xyz);
  float nl = clamp(dot(n, key), -1., 1.);
  vec4 shape = eye.IrisSpecularShape;
  float transition = smoothstep(-shape.w, shape.w, nl);
  float grazing = pow(1. - abs(nl), shape.y) * transition;
  vec2 disc = (lens - eye.IrisSpecularCenter.xy) * vec2(positive ? -1. : 1., 1.);
  vec2 projected = -vec2(dot(horizontal, key), dot(vertical, key));
  float focus = max(0., dot(disc, projected) / max(length(disc) * length(projected), .000001));
  float spec = max(eye.IrisSpecularFloor.x * (1. - transition),
                   mix(1., pow(focus, shape.x) * grazing, shape.z));
  spec = mix(spec, step(eye.IrisSpecularControls.y, spec), eye.IrisSpecularControls.x);
  vec3 color = refracted.rgb + eye.IrisSpecularColor.xyz * spec * refracted.a;

  // Neutral rotation, unit UV scales and the three normal-blend modes of
  // pupil.mat.json. The second layer's 1.95 scales both opacity and color.
  vec2 shift = slope * coverage;
  vec4 gear = eyeSample(maskMap, p - eye.IrisCompositeControls.w * shift);
  gear.rgb *= decalRamp(p, eye.PrimaryDecalRampDirection.xy, .875);
  color = decal(color, gear, eye.PrimaryDecalTint, eye.PrimaryDecalBlend.x, coverage);
  vec4 inner = eyeSample(iris4Map, p - eye.PrimaryDecalRampControls.z * shift);
  inner.rgb *= decalRamp(p, eye.SecondaryDecalRampDirection.xy, .625);
  color = decal(color, inner, eye.SecondaryDecalTint, eye.SecondaryDecalBlend.x, coverage);
  vec4 pupil = eyeSample(detailMap, p - eye.SecondaryDecalRampControls.z * shift);
  color = decal(color, pupil, eye.TertiaryDecalTint, eye.TertiaryDecalBlend.x, coverage);
  color = mix(base, color, coverage);

  vec2 xy = (1. - 2. * step(vec2(.5), eye.IrisNormalFlip.xy)) * q / eye.IrisShape.x;
  vec3 capNormal = n;
  if (dot(xy, xy) <= 1.) {
    vec3 local = xy.x * axis + xy.y * up + sqrt(max(0., 1. - dot(xy, xy))) * cross(axis, up);
    capNormal = normalize(mix(n, normalize(local), eye.IrisNormalControls.x));
  }
  vec2 capUv = (camera * capNormal).xy * .5 + .5;
  vec3 cap = eyeSample(matcapMap, capUv).rgb * eye.IrisMatcapTint.rgb;
  float value = dot(cap, vec3(.0396819152, .45802179, .00609653955));
  vec3 remap = eye.IrisMatcapRemap.xyz;
  cap = mix(cap, vec3(smoothstep(remap.x - .5 * remap.y, remap.x + .5 * remap.y, value)), remap.z);
  return color + mix(cap, color * cap, eye.TertiaryDecalRampControls.z) * eye.TertiaryDecalRampControls.w;
}

vec3 eyeRadiance(vec3 n, bool shell) {
  vec2 p = vec2(uv.x, 1. - uv.y);
  vec3 surface;
  if (shell) surface = eyeGlint(p);
  else surface = iris(p, n);
  // In this preset the tint is white and roughness energy is always > .01.
  // Decode the primary target as in PSMain. Tone mapping is a later pass.
  vec3 primary = surface / max(1., max(surface.x, max(surface.y, surface.z)));
  return pow(max(primary, vec3(0.)), vec3(2.2)) * lightColor;
}
`;
