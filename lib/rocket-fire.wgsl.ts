
export const ROCKET_FIRE_WGSL = /* wgsl */ `

struct CameraUniforms {
  viewProjection: mat4x4f,
}

struct ModelUniforms {
  model: mat4x4f,
}

struct FireParams {
  boundsMin: vec3f,
  _pad0: f32,
  boundsMax: vec3f,
  _pad1: f32,
  cameraLocal: vec3f,
  time: f32,
  leadingColor: vec4f,
  trailingColor: vec4f,
  jetAxis: vec3f,
  _pad2: f32,
  brightnessExponent: f32,
  brightnessMultiplier: f32,
  coneOffset: f32,
  cones: f32,
  throttle: f32,
  turbulenceFactor: f32,
  _pad3: f32,
  _pad4: f32,
}

@group(0) @binding(0) var<uniform> camera: CameraUniforms;
@group(0) @binding(1) var<uniform> model: ModelUniforms;
@group(0) @binding(2) var<uniform> fire: FireParams;


struct VertexInput {
  @location(0) position: vec3f,
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) localPosition: vec3f,
}

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.localPosition = input.position;
  out.position = camera.viewProjection * model.model * vec4f(input.position, 1.0);
  return out;
}


const cRadianceScale: f32 = 0.45;
const cVolumeDensityScale: f32 = 3.2;
const cAlphaAbsorption: f32 = 1.15;
override MARCH_STEPS: u32 = 24u;
const cFbm6HalfInvNorm: f32 = 1.015873016; // 1 / (0.5+0.25+0.125+0.0625+0.03125+0.015625)


var<private> gInvSize: vec3f;
var<private> gLoc: vec3f;
var<private> gThrottleSat: f32;
var<private> gToMinMap2: f32;
var<private> gScrollY: f32;
var<private> gTurbScroll: f32;
var<private> gConesSafe: f32;
var<private> gConeOffsetDiv5: f32;
var<private> gIsX: f32;
var<private> gIsY: f32;
var<private> gIsZ: f32;


fn saturate(v: f32) -> f32 { return clamp(v, 0.0, 1.0); }

fn inverseLerp(a: f32, b: f32, v: f32) -> f32 {
  return clamp((v - a) / max(b - a, 0.0001), 0.0, 1.0);
}

fn piecewise3(x: f32, p0: vec2f, p1: vec2f, p2: vec2f) -> f32 {
  if (x <= p1.x) { return mix(p0.y, p1.y, inverseLerp(p0.x, p1.x, x)); }
  return mix(p1.y, p2.y, inverseLerp(p1.x, p2.x, x));
}

fn mixVec3(a: vec3f, b: vec3f, t: f32) -> vec3f {
  return a * (1.0 - t) + b * t;
}
fn mixVec4(a: vec4f, b: vec4f, t: f32) -> vec4f {
  return a * (1.0 - t) + b * t;
}


fn mod289_3(x: vec3f) -> vec3f {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}
fn mod289_4(x: vec4f) -> vec4f {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}
fn permute4(x: vec4f) -> vec4f {
  return mod289_4(((x * 34.0) + vec4f(1.0)) * x);
}
fn taylorInvSqrt4(r: vec4f) -> vec4f {
  return vec4f(1.79284291400159) - vec4f(0.85373472095314) * r;
}

fn snoise(v: vec3f) -> f32 {
  let C = vec2f(1.0/6.0, 1.0/3.0);
  let D = vec4f(0.0, 0.5, 1.0, 2.0);
  var i: vec3f = floor(v + dot(v, vec3f(C.y, C.y, C.y)));
  var x0: vec3f = v - i + dot(i, vec3f(C.x, C.x, C.x));
  let g = step(vec3f(x0.y, x0.z, x0.x), x0);
  let l = vec3f(1.0) - g;
  let i1 = min(g, vec3f(l.z, l.x, l.y));
  let i2 = max(g, vec3f(l.z, l.x, l.y));
  let x1 = x0 - i1 + vec3f(C.x, C.x, C.x);
  let x2 = x0 - i2 + vec3f(C.y, C.y, C.y);
  let x3 = x0 - vec3f(D.y, D.y, D.y);
  i = mod289_3(i);
  var p: vec4f = permute4(permute4(permute4(
      vec4f(i.z, i.z, i.z, i.z) + vec4f(0.0, i1.z, i2.z, 1.0))
      + vec4f(i.y, i.y, i.y, i.y) + vec4f(0.0, i1.y, i2.y, 1.0))
      + vec4f(i.x, i.x, i.x, i.x) + vec4f(0.0, i1.x, i2.x, 1.0));
  let n_ = 0.142857142857;
  let ns = vec3f(n_ * D.w, n_ * D.y, n_ * D.z) - vec3f(D.x, D.z, D.x);
  var j: vec4f = p - 49.0 * floor(p * ns.z * ns.z);
  var x_ : vec4f = floor(j * ns.z);
  var y_ : vec4f = floor(j - 7.0 * x_);
  var x: vec4f = x_ * ns.x + vec4f(ns.y, ns.y, ns.y, ns.y);
  var y: vec4f = y_ * ns.x + vec4f(ns.y, ns.y, ns.y, ns.y);
  var h: vec4f = vec4f(1.0) - abs(x) - abs(y);
  var b0: vec4f = vec4f(x.x, x.y, y.x, y.y);
  var b1: vec4f = vec4f(x.z, x.w, y.z, y.w);
  var s0: vec4f = floor(b0) * 2.0 + vec4f(1.0);
  var s1: vec4f = floor(b1) * 2.0 + vec4f(1.0);
  var sh: vec4f = -step(h, vec4f(0.0));
  let a0 = vec4f(b0.x, b0.z, b0.y, b0.w) + vec4f(s0.x, s0.z, s0.y, s0.w) * vec4f(sh.x, sh.x, sh.y, sh.y);
  let a1 = vec4f(b1.x, b1.z, b1.y, b1.w) + vec4f(s1.x, s1.z, s1.y, s1.w) * vec4f(sh.z, sh.z, sh.w, sh.w);
  var p0: vec3f = vec3f(a0.x, a0.y, h.x);
  var p1_: vec3f = vec3f(a0.z, a0.w, h.y);
  var p2: vec3f = vec3f(a1.x, a1.y, h.z);
  var p3: vec3f = vec3f(a1.z, a1.w, h.w);
  let norm = taylorInvSqrt4(vec4f(dot(p0,p0), dot(p1_,p1_), dot(p2,p2), dot(p3,p3)));
  p0 = p0 * norm.x;
  p1_ = p1_ * norm.y;
  p2 = p2 * norm.z;
  p3 = p3 * norm.w;
  var m: vec4f = max(vec4f(0.6) - vec4f(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), vec4f(0.0));
  m = m * m;
  return 42.0 * dot(m * m, vec4f(dot(p0,x0), dot(p1_,x1), dot(p2,x2), dot(p3,x3)));
}

fn snoise01(p: vec3f) -> f32 { return snoise(p) * 0.5 + 0.5; }

fn fbm2(p: vec3f, roughness: f32) -> f32 {
  var v: f32 = 0.0; var n: f32 = 0.0; var a: f32 = 0.5; var f: f32 = 1.0;
  v = v + a * snoise01(p * f); n = n + a; f = f * 2.0; a = a * roughness;
  v = v + a * snoise01(p * f); n = n + a;
  return v / max(n, 1e-4);
}

fn fbm15RoughHalf(p: vec3f) -> f32 {
  var v: f32 = 0.0; var a: f32 = 0.5; var f: f32 = 1.0;
  for (var i: u32 = 0u; i < 6u; i++) {
    v = v + a * (snoise(p * f) * 0.5 + 0.5);
    f = f * 2.0; a = a * 0.5;
  }
  return v * cFbm6HalfInvNorm;
}

fn fbm15(p: vec3f, roughness: f32) -> f32 {
  var v: f32 = 0.0; var a: f32 = 0.5; var f: f32 = 1.0; var n: f32 = 0.0;
  for (var i: u32 = 0u; i < 8u; i++) {
    v = v + a * snoise01(p * f); n = n + a; f = f * 2.0; a = a * roughness;
  }
  return v / max(n, 1e-4);
}

fn intersectBox(rayOrigin: vec3f, rayDirection: vec3f, boxMin: vec3f, boxMax: vec3f) -> vec2f {
  let invDir = vec3f(1.0) / rayDirection;
  let t0 = (boxMin - rayOrigin) * invDir;
  let t1 = (boxMax - rayOrigin) * invDir;
  let tsmaller = min(t0, t1);
  let tbigger = max(t0, t1);
  let tNear = max(max(tsmaller.x, tsmaller.y), tsmaller.z);
  let tFar = min(min(tbigger.x, tbigger.y), tbigger.z);
  return vec2f(tNear, tFar);
}

fn sampleConeSpacingCurve(x: f32) -> f32 {
  if (x <= 0.5054547786712646) {
    return mix(0.6000000238418579, 1.0, clamp(x / 0.5054547786712646, 0.0, 1.0));
  }
  return mix(1.0, 0.6000000238418579, clamp((x - 0.5054547786712646) / 0.4945452213287354, 0.0, 1.0));
}

fn sampleNoiseRamp(x: f32) -> f32 {
  let s0: f32 = 0.06545454263687134;
  let s1: f32 = 0.29636386036872864;
  let s2: f32 = 0.6618185043334961;
  let c1: f32 = 0.284343421459198;
  if (x <= s0) { return 1.0; }
  if (x <= s1) { return mix(1.0, c1, smoothstep(s0, s1, x)); }
  if (x <= s2) { return mix(c1, 0.0, smoothstep(s1, s2, x)); }
  return 0.0;
}

fn sampleConeBand(x: f32) -> f32 {
  let s0: f32 = 0.01454545371234417;
  let s1: f32 = 0.04727290943264961;
  let s2: f32 = 0.08363701403141022;
  if (x <= s0) { return 0.0; }
  if (x <= s1) { return smoothstep(s0, s1, x); }
  if (x <= s2) { return 1.0 - smoothstep(s1, s2, x); }
  return 0.0;
}

fn sampleInverseConeScale(coneBell: f32) -> f32 {
  let b = clamp(coneBell, 0.0, 1.0);
  let eased = smoothstep(0.0, 1.0, b);
  return mix(0.23000001907348633, 2.6500000953674316, 1.0 - eased);
}

fn sampleOuterScale(coneSpacing: f32) -> f32 {
  let t = clamp(coneSpacing / 0.9309091567993164, 0.0, 1.0);
  return max(mix(1.0, 0.0001, t), 0.0001);
}

fn sampleColorRamp003Factor(t: f32) -> f32 {
  let u = clamp((t - 0.09090905636548996) / max(0.410909503698349 - 0.09090905636548996, 0.0001), 0.0, 1.0);
  return smoothstep(0.0, 1.0, u);
}

fn sampleFloatCurve001(x: f32) -> f32 {
  if (x <= 0.7563633918762207) {
    return mix(0.0, 0.23000018298625946, clamp(x / 0.7563633918762207, 0.0, 1.0));
  }
  return mix(0.23000018298625946, 1.0, clamp((x - 0.7563633918762207) / 0.2436366081237793, 0.0, 1.0));
}

fn gradientQuadraticSphereFactor(p: vec3f) -> f32 {
  let d2 = dot(p, p);
  if (d2 >= 0.999998) { return 0.0; }
  var r: f32 = 0.999999 - sqrt(d2);
  r = max(r, 0.0);
  return r * r;
}

fn mapping001FromVector(v: vec3f) -> vec3f {
  let scaled = v * vec3f(2.0, 1.0, 2.0);
  let rotated = vec3f(scaled.y, -scaled.x, scaled.z);
  return rotated + gLoc;
}

fn sampleFlame(point: vec3f) -> vec4f {
  let gen = (point - fire.boundsMin) * gInvSize;

  var genFlipped = gen;
  genFlipped.x = mix(gen.x, 1.0 - gen.x, gIsX);
  genFlipped.y = mix(gen.y, 1.0 - gen.y, gIsY);
  genFlipped.z = mix(gen.z, 1.0 - gen.z, gIsZ);

  let gX = vec3f(genFlipped.y, genFlipped.x, genFlipped.z);
  let gZ = vec3f(genFlipped.x, genFlipped.z, genFlipped.y);
  var g = genFlipped;
  g = mixVec3(g, gX, gIsX);
  g = mixVec3(g, gZ, gIsZ);

  let gxRaw = clamp(g.y, 0.0, 1.0);

  let cr4 = 1.0 - gxRaw;
  let fc1 = sampleFloatCurve001(cr4);
  let nozzleT = gxRaw;
  let nozzleExp = exp(-pow(nozzleT * 3.8, 1.35)); // 1.0 at nozzle -> 0.45 at 0.2 -> 0.08 at 0.5 -> 0.006 at 1.0
  let coreBoost = 1.0 + gThrottleSat * 0.32 * nozzleExp;
  let intensityFalloff = mix(fc1, nozzleExp, 0.62) * 9.0 * gThrottleSat * coreBoost;
  if (intensityFalloff == 0.0) { return vec4f(0.0, 0.0, 0.0, 0.0); }

  let coneFactor = fract(abs(gxRaw + gConeOffsetDiv5) * gConesSafe);
  let coneBell = sampleConeSpacingCurve(clamp(coneFactor, 0.0, 1.0));

  let gScrollDelta = vec3f(gIsX * gScrollY, -gIsY * gScrollY, gIsZ * gScrollY);
  let gScrolled = g + gScrollDelta;
  let gScrolled3 = gScrolled * 3.0;

  var n1: vec3f;
  n1.x = fbm2(gScrolled3, 0.7133333683013916);
  n1.y = fbm2(gScrolled3 + vec3f(5.2, 1.3, 0.0), 0.7133333683013916);
  n1.z = fbm2(gScrolled3 + vec3f(0.0, 9.7, 2.8), 0.7133333683013916);
  let distortedCoord = mixVec3(gScrolled, n1, 0.5400000214576721);
  let mapped5 = distortedCoord * vec3f(1.0, 0.28, 1.0) + vec3f(0.0, 0.99, 0.0);

  let turbLocal = gen * vec3f(1.0, 1.38, 1.0) + vec3f(0.0, gTurbScroll, 0.0);
  var turbFlipped = turbLocal;
  turbFlipped.x = mix(turbLocal.x, 1.0 - turbLocal.x, gIsX);
  turbFlipped.y = mix(turbLocal.y, 1.0 - turbLocal.y, gIsY);
  turbFlipped.z = mix(turbLocal.z, 1.0 - turbLocal.z, gIsZ);
  let tX = vec3f(turbFlipped.y, turbFlipped.x, turbFlipped.z);
  let tZ = vec3f(turbFlipped.x, turbFlipped.z, turbFlipped.y);
  var turbIn = turbFlipped;
  turbIn = mixVec3(turbIn, tX, gIsX);
  turbIn = mixVec3(turbIn, tZ, gIsZ);
  let turb8 = turbIn * 8.0;

  var n2: vec3f;
  n2.x = fbm15RoughHalf(turb8 + vec3f(0.0, gTurbScroll * 0.35, 0.1));
  n2.y = fbm15RoughHalf(turb8 + vec3f(9.2, 3.1, gTurbScroll * 0.2));
  n2.z = fbm15RoughHalf(turb8 + vec3f(2.2, 8.4, gTurbScroll * 0.15));

  let gradForMix004 = clamp(1.0 - g.y, 0.0, 1.0);
  let mix4factor = mix(gToMinMap2, 1.0, clamp(gradForMix004, 0.0, 1.0));
  let mix4 = mixVec3(n2, g, mix4factor);
  let reroute004 = mapping001FromVector(mix4);

  let invConeBell = 1.0 / max(coneBell, 0.0001);
  let vMappedCone = reroute004 * vec3f(1.0, invConeBell, invConeBell);
  let qsCone = gradientQuadraticSphereFactor(vMappedCone);
  let coneSphereBand = sampleConeBand(qsCone) * 18.799999237060547;

  let outerRamp = sampleOuterScale(coneBell);
  let m13 = 1.0 / max(outerRamp, 0.0001);
  let vMappedOuter = reroute004 * vec3f(1.0, m13, m13);
  let g4fac = gradientQuadraticSphereFactor(vMappedOuter);

  if (coneSphereBand == 0.0 && g4fac == 0.0) { return vec4f(0.0, 0.0, 0.0, 0.0); }

  let noiseMask = clamp(fbm15(mapped5 * 17.35999870300293, 0.4866666793823242), 0.0, 1.0);
  let noiseRamp = sampleNoiseRamp(noiseMask);
  if (noiseRamp == 0.0) { return vec4f(0.0, 0.0, 0.0, 0.0); }

  let inverseConeScale = sampleInverseConeScale(coneBell);
  let math003 = inverseConeScale * coneSphereBand;
  let math006 = math003 * 2.0 * intensityFalloff;

  let math010 = coneSphereBand * 0.10000000149011612;
  let math019 = g4fac * 75.0;
  let math012 = math010 + math019;
  let math015 = pow(max(math012, 0.0), 1.6699999570846558);
  let math016 = math015 * intensityFalloff;
  let math014 = math006 + math016;
  let math011 = math014 * noiseRamp;

  var math021: f32;
  if (abs(fire.brightnessExponent - 1.0) < 0.0005) {
    math021 = max(math011, 0.0);
  } else {
    math021 = pow(max(math011, 0.0), fire.brightnessExponent);
  }
  var emissionStrength = math021 * fire.brightnessMultiplier;

  let colorMix = sampleColorRamp003Factor(gxRaw);
  var emissionColor = mixVec3(fire.leadingColor.xyz, fire.trailingColor.xyz, colorMix);

  let nozzleDense = 1.0 + nozzleExp * 0.7;
  var density = emissionStrength * cVolumeDensityScale * nozzleDense;
  let alphaBoost = 1.0 + nozzleExp * 0.32;
  density = density * alphaBoost;
  return vec4f(emissionColor * emissionStrength, density);
}

fn ACESFilmic(x: vec3f) -> vec3f {
  var y: vec3f = x * 0.6;
  let a: f32 = 2.51; let b: f32 = 0.03; let c: f32 = 2.43; let d: f32 = 0.59; let e: f32 = 0.14;
  return clamp((y * (a * y + vec3f(b))) / (y * (c * y + vec3f(d)) + vec3f(e)), vec3f(0.0), vec3f(1.0));
}

fn linearToSRGB(c: vec3f) -> vec3f {
  let lo = c * 12.92;
  let hi = 1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0/2.4)) - vec3f(0.055);
  let isHi = step(vec3f(0.0031308), c);
  return vec3f(
    mix(lo.x, hi.x, isHi.x),
    mix(lo.y, hi.y, isHi.y),
    mix(lo.z, hi.z, isHi.z)
  );
}

@fragment
fn fs_main(@location(0) localPosition: vec3f) -> @location(0) vec4f {
  let size = max(fire.boundsMax - fire.boundsMin, vec3f(0.0001));
  gInvSize = vec3f(1.0) / size;
  gThrottleSat = clamp(fire.throttle, 0.0, 1.0);
  gLoc = vec3f(1.0 - gThrottleSat, 1.0, -1.0);
  gToMinMap2 = mix(1.0, 0.5, clamp(fire.turbulenceFactor, 0.0, 1.0));
  gScrollY = fire.time * -9.5;
  gTurbScroll = fire.time * -18.0;
  gConesSafe = max(fire.cones, 0.001);
  gConeOffsetDiv5 = fire.coneOffset * 0.2;
  gIsX = step(0.5, fire.jetAxis.x);
  gIsZ = step(0.5, fire.jetAxis.z);
  gIsY = 1.0 - gIsX - gIsZ;

  let rayDirection = normalize(localPosition - fire.cameraLocal);
  let hit = intersectBox(fire.cameraLocal, rayDirection, fire.boundsMin, fire.boundsMax);
  var tNear: f32 = max(hit.x, 0.0);
  var tFar: f32 = hit.y;
  if (tFar <= tNear) { discard; }
  let marchLength = tFar - tNear;
  if (marchLength <= 0.0) { discard; }
  let stepSize = marchLength / f32(MARCH_STEPS);
  var accumColor: vec3f = vec3f(0.0);
  var accumTau: f32 = 0.0;
  var travel: f32 = tNear;
  for (var i: u32 = 0u; i < MARCH_STEPS; i++) {
    let samplePoint = fire.cameraLocal + rayDirection * (travel + stepSize * 0.5);
    let flame = sampleFlame(samplePoint);
    accumColor = accumColor + flame.xyz * stepSize;
    accumTau = accumTau + flame.w * stepSize;
    travel = travel + stepSize;
    if (accumTau * cAlphaAbsorption > 8.0) { break; }
    if (travel >= tFar) { break; }
  }
  if (dot(accumColor, accumColor) < 1e-12) { discard; }
  var alpha = 1.0 - exp(-accumTau * cAlphaAbsorption);
  if (alpha < 0.008) { discard; }
  let hdr = accumColor * cRadianceScale;
  let mapped = ACESFilmic(hdr);
  let lo = mapped * 12.92;
  let hi = 1.055 * pow(max(mapped, vec3f(0.0)), vec3f(1.0/2.4)) - vec3f(0.055);
  let isHi = step(vec3f(0.0031308), mapped);
  let srgb = vec3f(
    mix(lo.x, hi.x, isHi.x),
    mix(lo.y, hi.y, isHi.y),
    mix(lo.z, hi.z, isHi.z)
  );
  let lum = dot(srgb, vec3f(0.2126, 0.7152, 0.0722));
  alpha = alpha * clamp(lum * 2.4, 0.0, 1.0);
  alpha = min(alpha, lum * 1.9 + 0.08);
  if (alpha < 0.008) { discard; }
  return vec4f(srgb, clamp(alpha, 0.0, 1.0));
}
`;