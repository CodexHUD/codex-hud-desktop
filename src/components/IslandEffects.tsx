import { useEffect, useRef } from "react";
import type { IslandProgressEffect } from "../preferences";

export type ActivityVisualState =
  | "standby"
  | "thinking"
  | "working"
  | "awaitingConfirmation"
  | "completed"
  | "error";

type Vec3 = [number, number, number];

interface OrbProfile {
  primary: Vec3;
  secondary: Vec3;
  accent: Vec3;
  speed: number;
  speedFloor: number;
  motionCycle: number;
  tempo: number;
  energy: number;
  turbulence: number;
  pulse: number;
  desaturation: number;
  volume: number;
  refraction: number;
}

const ORB_PROFILES: Record<ActivityVisualState, OrbProfile> = {
  standby: {
    primary: [0.12, 0.23, 0.42],
    secondary: [0.25, 0.35, 0.58],
    accent: [0.44, 0.56, 0.75],
    speed: 0.045,
    speedFloor: 0.28,
    motionCycle: 16.0,
    tempo: 0.58,
    energy: 0.5,
    turbulence: 0.12,
    pulse: 0.05,
    desaturation: 0.18,
    volume: 0.44,
    refraction: 0.5,
  },
  thinking: {
    primary: [0.2, 0.12, 0.68],
    secondary: [0.5, 0.23, 0.88],
    accent: [0.34, 0.57, 1.0],
    speed: 0.14,
    speedFloor: 0.22,
    motionCycle: 11.0,
    tempo: 0.82,
    energy: 0.86,
    turbulence: 0.34,
    pulse: 0.18,
    desaturation: 0,
    volume: 0.76,
    refraction: 0.74,
  },
  working: {
    primary: [0.04, 0.3, 0.78],
    secondary: [0.02, 0.65, 0.9],
    accent: [0.28, 0.94, 0.84],
    speed: 0.24,
    speedFloor: 0.18,
    motionCycle: 8.5,
    tempo: 1.05,
    energy: 1.02,
    turbulence: 0.58,
    pulse: 0.22,
    desaturation: 0,
    volume: 0.94,
    refraction: 0.84,
  },
  awaitingConfirmation: {
    primary: [0.55, 0.21, 0.02],
    secondary: [0.95, 0.46, 0.05],
    accent: [1.0, 0.78, 0.22],
    speed: 0.075,
    speedFloor: 0.18,
    motionCycle: 12.0,
    tempo: 0.72,
    energy: 0.92,
    turbulence: 0.2,
    pulse: 0.46,
    desaturation: 0,
    volume: 0.68,
    refraction: 0.82,
  },
  completed: {
    primary: [0.06, 0.46, 0.34],
    secondary: [0.16, 0.76, 0.52],
    accent: [0.44, 0.96, 0.74],
    speed: 0.055,
    speedFloor: 0.2,
    motionCycle: 13.0,
    tempo: 0.55,
    energy: 0.82,
    turbulence: 0.12,
    pulse: 0.12,
    desaturation: 0,
    volume: 0.62,
    refraction: 0.68,
  },
  error: {
    primary: [0.55, 0.01, 0.05],
    secondary: [0.92, 0.08, 0.14],
    accent: [1.0, 0.36, 0.22],
    speed: 0.13,
    speedFloor: 0.22,
    motionCycle: 8.0,
    tempo: 0.92,
    energy: 0.96,
    turbulence: 0.62,
    pulse: 0.28,
    desaturation: 0,
    volume: 0.82,
    refraction: 0.62,
  },
};

interface SmokeProfile {
  deep: Vec3;
  mid: Vec3;
  highlight: Vec3;
  fieldSpeed: number;
  turbulence: number;
  pulse: number;
  energy: number;
  diffusion: number;
  diffusionSpeed: number;
  diffusionSpeedVariation: number;
}

const SMOKE_PROFILES: Record<ActivityVisualState, SmokeProfile> = {
  standby: {
    deep: [0.13, 0.17, 0.24],
    mid: [0.28, 0.34, 0.44],
    highlight: [0.48, 0.57, 0.7],
    fieldSpeed: 0.22,
    turbulence: 0.12,
    pulse: 0.08,
    energy: 0.5,
    diffusion: 0.38,
    diffusionSpeed: 0.45,
    diffusionSpeedVariation: 0.04,
  },
  thinking: {
    deep: [0.2, 0.12, 0.68],
    mid: [0.5, 0.23, 0.88],
    highlight: [0.34, 0.57, 1.0],
    fieldSpeed: 0.75,
    turbulence: 0.34,
    pulse: 0.18,
    energy: 0.86,
    diffusion: 0.82,
    diffusionSpeed: 1.35,
    diffusionSpeedVariation: 0.22,
  },
  working: {
    deep: [0.06, 0.34, 0.46],
    mid: [0.14, 0.54, 0.68],
    highlight: [0.32, 0.86, 0.82],
    fieldSpeed: 1.0,
    turbulence: 0.58,
    pulse: 0.22,
    energy: 1.0,
    diffusion: 1.0,
    diffusionSpeed: 1.65,
    diffusionSpeedVariation: 0.28,
  },
  awaitingConfirmation: {
    deep: [0.55, 0.21, 0.02],
    mid: [0.95, 0.46, 0.05],
    highlight: [1.0, 0.78, 0.22],
    fieldSpeed: 0.48,
    turbulence: 0.2,
    pulse: 0.46,
    energy: 0.9,
    diffusion: 0.55,
    diffusionSpeed: 1.45,
    diffusionSpeedVariation: 0.24,
  },
  completed: {
    deep: [0.1, 0.42, 0.34],
    mid: [0.22, 0.68, 0.52],
    highlight: [0.43, 0.92, 0.78],
    fieldSpeed: 0.18,
    turbulence: 0.12,
    pulse: 0.12,
    energy: 0.7,
    diffusion: 0.3,
    diffusionSpeed: 0.75,
    diffusionSpeedVariation: 0,
  },
  error: {
    deep: [0.55, 0.01, 0.05],
    mid: [0.92, 0.08, 0.14],
    highlight: [1.0, 0.36, 0.22],
    fieldSpeed: 1.1,
    turbulence: 0.62,
    pulse: 0.28,
    energy: 0.98,
    diffusion: 0.92,
    diffusionSpeed: 1.95,
    diffusionSpeedVariation: 0.4,
  },
};

const FULLSCREEN_VERTEX_300 = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  gl_Position = vec4(pos[gl_VertexID], 0.0, 1.0);
  vUv = pos[gl_VertexID] * 0.5 + 0.5;
}
`;

// 1:1 移植 QuotaView ActivityOrbMetalView.swift 体积光球片元着色器
const ORB_FRAGMENT_300 = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;
uniform float uMotionPhase;
uniform float uTempo;
uniform float uEnergy;
uniform float uTurbulence;
uniform float uPulse;
uniform float uDesaturation;
uniform float uVolume;
uniform float uRefraction;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;

const float PI = 3.14159265359;

float softBand(float dist, float width) {
  float n = dist / max(width, 0.0001);
  return exp(-n * n);
}

vec2 rotate2D(vec2 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(v.x * c - v.y * s, v.x * s + v.y * c);
}

vec3 rotateVolume(vec3 v, float t) {
  v.xz = rotate2D(v.xz, t * 0.31 + 0.42);
  v.xy = rotate2D(v.xy, -t * 0.23 - 0.18);
  v.yz = rotate2D(v.yz, t * 0.17 + 0.28);
  return v;
}

float fluidField(vec3 pt, float t, float turb) {
  vec3 w = pt;
  w.x += sin(pt.y * 3.2 + t * 1.10) * (0.10 + turb * 0.10);
  w.y += sin(pt.z * 3.8 - t * 0.84) * (0.09 + turb * 0.12);
  w.z += cos(pt.x * 4.1 + t * 0.72) * (0.08 + turb * 0.11);
  float broad = sin(w.x * 3.8 + t * 0.55) + sin(w.y * 4.4 - t * 0.47) + sin(w.z * 4.0 + t * 0.38);
  float detail = sin((w.x + w.y) * 7.2 - t * 0.92) + cos((w.y - w.z) * 6.1 + t * 0.68);
  return broad * 0.30 + detail * 0.13;
}

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  p.x *= uResolution.x / max(uResolution.y, 1.0);

  float rotationTime = uMotionPhase * 1.15;
  float fluidTime = uMotionPhase * 1.65;
  float surfaceTime = uMotionPhase * 1.45;
  float radius = length(p);
  float angle = atan(p.y, p.x);

  float breathing = sin(uTime * uTempo) * (0.006 + uPulse * 0.010);
  float sphereRadius = 0.78 + breathing;
  float sphereDist = abs(radius - sphereRadius);

  if (radius > sphereRadius + 0.18) {
    fragColor = vec4(0.0);
    return;
  }

  float normR = radius / max(sphereRadius, 0.001);
  float inside = 1.0 - step(1.0, normR);
  float zExtent = sqrt(max(0.0, 1.0 - normR * normR));
  vec3 normal = normalize(vec3(p / max(sphereRadius, 0.001), zExtent));

  float fresnel = pow(clamp(1.0 - max(normal.z, 0.0), 0.0, 1.0), 2.25);
  float rim = smoothstep(0.10, 0.96, fresnel);
  vec3 keyLight = normalize(vec3(-0.48, 0.64, 0.82));
  float specular = pow(clamp(dot(normal, keyLight), 0.0, 1.0), 38.0);

  vec3 volumeColor = vec3(0.0);
  float volumeAlpha = 0.0;
  for (int i = 0; i < 16; ++i) {
    float pos = (float(i) + 0.5) / 16.0;
    float sz = mix(-zExtent, zExtent, pos);
    vec3 sp = vec3(p / max(sphereRadius, 0.001), sz);
    sp = rotateVolume(sp, rotationTime * (0.72 + uTurbulence * 0.42));
    float field = fluidField(sp * (1.16 + uTurbulence * 0.22), fluidTime, uTurbulence);
    float ribbon = exp(-abs(field) * (5.6 - uVolume * 1.8));
    float filament = exp(-abs(field + sin(sp.x * 6.0 - sp.z * 4.0 + fluidTime) * 0.20) * 12.0);
    float depthFade = 0.46 + 0.54 * sin(pos * PI);
    float density = (ribbon * 0.62 + filament * 0.52) * depthFade * (0.022 + uVolume * 0.024);
    float cPhase = fract(pos * 0.78 + field * 0.15 + angle / (2.0 * PI) - fluidTime * 0.035);
    vec3 sCol = cPhase < 0.5
      ? mix(uPrimary, uSecondary, cPhase * 2.0)
      : mix(uSecondary, uAccent, (cPhase - 0.5) * 2.0);
    float rem = 1.0 - volumeAlpha;
    volumeColor += rem * sCol * density * (1.65 + uEnergy * 1.12);
    volumeAlpha += rem * density;
  }
  volumeColor *= inside;
  volumeAlpha *= inside;

  float nx = p.x / max(sphereRadius, 0.001);
  float ny = p.y / max(sphereRadius, 0.001);
  float waveA = ny - sin(nx * (4.2 + uTurbulence * 1.8) + surfaceTime * 1.55 + zExtent * 2.1) * (0.17 + uTurbulence * 0.08);
  float waveB = nx + cos(ny * (4.8 + uTurbulence * 1.2) - surfaceTime * 1.12 - zExtent * 1.7) * (0.15 + uTurbulence * 0.07);
  float ribA = softBand(waveA, 0.065 + uTurbulence * 0.020);
  float ribB = softBand(waveB, 0.080 + uTurbulence * 0.018);
  float projectedRibbon = inside * (ribA * 0.72 + ribB * 0.44) * (0.38 + zExtent * 0.62);
  float projectedPhase = 0.5 + 0.5 * sin(angle * 2.4 - surfaceTime * 1.3 + zExtent * 3.4);
  vec3 projectedColor = mix(mix(uPrimary, uSecondary, projectedPhase), uAccent, clamp(ribB * 0.44, 0.0, 1.0));

  float cR = softBand(abs(radius - sphereRadius - 0.006 * uRefraction), 0.012 + uRefraction * 0.005);
  float cG = softBand(abs(radius - sphereRadius), 0.011);
  float cB = softBand(abs(radius - sphereRadius + 0.008 * uRefraction), 0.014 + uRefraction * 0.004);
  vec3 chromaticRim = vec3(cR, cG, cB) * mix(uPrimary, uAccent, 0.5 + 0.5 * sin(angle * 2.0 - surfaceTime * 1.2));

  float caustic = pow(max(0.0, 0.5 + 0.5 * cos(angle * 1.4 - surfaceTime * 1.8 - 0.7)), 18.0) * softBand(sphereDist, 0.026);
  float halo = exp(-sphereDist * (12.0 - uEnergy * 1.8));

  float glassTint = inside * (0.035 + rim * 0.14 + specular * 0.24);
  vec3 glassColor = mix(uPrimary, uAccent, fresnel) * glassTint + vec3(0.72, 0.86, 1.0) * specular * 0.54;

  vec3 color =
    volumeColor * (1.28 + uVolume * 0.78) +
    projectedColor * projectedRibbon * (0.48 + uVolume * 0.72) +
    mix(uPrimary, uSecondary, projectedPhase) * inside * zExtent * 0.045 * uVolume +
    glassColor +
    chromaticRim * (0.42 + uRefraction * 0.56) +
    uAccent * caustic * (0.68 + uEnergy * 0.76) +
    mix(uPrimary, uSecondary, 0.5) * halo * 0.085 * uEnergy;

  float luma = dot(color, vec3(0.299, 0.587, 0.114));
  color = mix(color, vec3(luma), clamp(uDesaturation, 0.0, 1.0));

  float alpha =
    volumeAlpha * (0.82 + uVolume * 0.42) +
    projectedRibbon * (0.18 + uVolume * 0.28) +
    rim * inside * (0.24 + uRefraction * 0.30) +
    specular * inside * 0.48 +
    max(max(cR, cG), cB) * 0.64 +
    halo * 0.10 * uEnergy;

  alpha *= 1.0 - smoothstep(sphereRadius + 0.12, sphereRadius + 0.18, radius);
  color *= 0.94 + 0.06 * sin(uTime * uTempo * 0.78) * uPulse;
  alpha = clamp(alpha, 0.0, 1.0);
  fragColor = vec4(max(color, 0.0) * alpha, alpha);
}
`;

// 1:1 移植 QuotaView CodexActivityStateSmokeShader.txt（状态烟雾 / 量子噪点 / 液态涌浪）
const PROGRESS_FRAGMENT_300 = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform float uDpr;
uniform float uFrontPosition;
uniform float uPulse;
uniform float uFieldTime;
uniform float uEffectTime;
uniform float uTurbulence;
uniform float uEnergy;
uniform float uDiffusion;
uniform float uDiffusionSpeed;
uniform float uDiffusionSpeedVariation;
uniform float uEffectStyle; // 0 = stateSmoke, 2 = dropField (quantum noise), 3 = sloshFlow
uniform vec4 uQuantumWeights; // x: thinking, y: working, z: compacting, w: waiting
uniform vec4 uQuantumClock;   // xy: drift, z: phase, w: error
uniform vec3 uDeepColor;
uniform vec3 uMidColor;
uniform vec3 uHighlightColor;

float hash21(vec2 p0) {
  uvec2 p = uvec2(ivec2(floor(p0 * 16.0)));
  uint h = p.x * 0x9e3779b9u ^ p.y * 0x85ebca6bu;
  h ^= h >> 16u;
  h *= 0x7feb352du;
  h ^= h >> 15u;
  h *= 0x846ca68bu;
  h ^= h >> 16u;
  return float(h >> 8u) * (1.0 / 16777216.0);
}

float valueNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(cell), hash21(cell + vec2(1.0, 0.0)), w.x),
    mix(hash21(cell + vec2(0.0, 1.0)), hash21(cell + vec2(1.0, 1.0)), w.x),
    w.y
  );
}

float fbm(vec2 p0) {
  float value = 0.0;
  float amp = 0.5;
  vec2 p = p0;
  for (int i = 0; i < 4; ++i) {
    value += amp * valueNoise(p);
    p = p * 2.03 + 11.7;
    amp *= 0.5;
  }
  return value;
}

float reverseSmoothstep(float edge0, float edge1, float value) {
  float amount = clamp((value - edge0) / (edge1 - edge0), 0.0, 1.0);
  return amount * amount * (3.0 - 2.0 * amount);
}

float quantumPulseCenter(float phase) {
  float cycle = fract(phase * 0.24);
  float eased = cycle * cycle * cycle * (cycle * (cycle * 6.0 - 15.0) + 10.0);
  return mix(-0.28, 1.28, eased);
}

float quantumTransportPulse(vec2 pixel, vec2 resolution, float front, float phase) {
  float pos = pixel.x / max(resolution.x * front, 1.0);
  float height = pixel.y / resolution.y;
  float bend = 0.065 * sin(height * 7.0 + phase * 0.6) + 0.035 * sin(height * 19.0 - phase * 0.35);
  float width = 0.080 + 0.025 * sin(height * 11.0 + phase * 0.4);
  float cycle = fract(phase * 0.24);
  float gate = smoothstep(0.04, 0.16, cycle) * (1.0 - smoothstep(0.84, 0.96, cycle));
  return exp(-0.5 * pow((pos - quantumPulseCenter(phase) - bend) / width, 2.0)) * gate;
}

float quantumFrontCoverage(vec2 pixel, vec2 resolution, float front) {
  if (front <= 0.0) return 0.0;
  float x = pixel.x / resolution.x;
  float y = pixel.y / resolution.y;
  float minFeather = min(48.0 / resolution.x, 0.18);
  float feather = clamp(front * 0.70, minFeather, 0.18);
  float retreat = feather * (0.10 + 0.05 * sin(y * 7.0) + 0.025 * sin(y * 19.0));
  float edge = max(front, minFeather) - retreat;
  float cov = 1.0 - smoothstep(max(0.0, edge - feather), edge, x);
  return cov * smoothstep(0.0, 0.005, front);
}

float quantumGrain(vec2 point, out vec2 cell, out float seed) {
  // 按逻辑像素缩放晶胞（约 3.8pt），避免 Retina 2x 屏上颗粒过细过密
  float cellSize = 3.8 * max(uDpr, 1.0);
  vec2 coord = point / cellSize;
  cell = floor(coord);
  cell -= floor(cell / 4096.0) * 4096.0;
  seed = hash21(cell + 31.0);
  vec2 jitter = vec2(hash21(cell + 47.0), hash21(cell + 83.0)) - 0.5;
  vec2 local = fract(coord) - 0.5 - jitter * 0.24;
  float r = mix(0.20, 0.34, seed);
  float d = length(local);
  float microDrop = 1.0 - smoothstep(r, r + 0.11, d);
  float microBloom = exp(-max(d - r, 0.0) * 10.5);
  float occupancy = step(1.0 - 0.84, hash21(cell + 151.0));
  return (microDrop + microBloom * 0.10) * occupancy;
}

float quantumMotionDensity(vec2 pixel, vec2 resolution, float front) {
  vec4 mode = uQuantumWeights;
  float phase = uQuantumClock.z;
  float failure = uQuantumClock.w;
  vec2 point = pixel + uQuantumClock.xy;
  point.x += mode.x * sin(pixel.y * 0.044 + phase * 1.2) * 7.0;
  point.y += mode.x * sin(pixel.x * 0.023 + phase * 1.5) * 6.0;

  vec2 cell;
  float seed;
  float particle = quantumGrain(point, cell, seed);
  float activation = quantumFrontCoverage(pixel, resolution, front);
  float packet = quantumTransportPulse(pixel, resolution, front, phase);
  float restingWeight = max(0.0, 1.0 - dot(mode, vec4(1.0)) - failure);
  float groupSeed = hash21(floor(cell / 7.0) + 263.0);
  float twinkleRate = mix(2.4, 4.0, hash21(cell + 197.0));
  float wave = 0.5 + 0.5 * sin(phase * twinkleRate + seed * 6.2831853);
  float sparkle = min((0.22 + wave * 0.62 + pow(wave, 5.0) * 0.16) * 1.10, 1.0);
  float threshold = hash21(cell + 347.0) * 0.60;
  float dissolve = smoothstep(threshold, threshold + 0.40, activation);

  float thinking = sparkle;
  float working = sparkle * (0.84 + 0.50 * packet);
  float waiting = sparkle;
  float interrupted = sparkle * (0.90 + 0.16 * (0.5 + 0.5 * sin(phase * 5.3 + groupSeed * 6.283185)));
  float intensity = restingWeight * 0.70 + mode.x * thinking + mode.y * working + mode.w * waiting + failure * interrupted;
  return clamp(particle * intensity * dissolve * pow(activation, 0.55), 0.0, 1.0);
}

vec3 quantumMotionColor(float density) {
  vec3 tint = mix(uMidColor, uHighlightColor, 0.26);
  tint /= max(max(tint.r, max(tint.g, tint.b)), 0.001);
  float minimum = min(tint.r, min(tint.g, tint.b));
  float chromatic = smoothstep(0.12, 0.45, 1.0 - minimum);
  float neutral = minimum * 0.85 * chromatic;
  tint = max((tint - neutral) / max(1.0 - neutral, 0.001), vec3(0.0));
  float lum = dot(tint, vec3(0.2126, 0.7152, 0.0722));
  float target = 0.54;
  tint = lum < target
    ? mix(tint, vec3(1.0), (target - lum) / max(1.0 - lum, 0.001))
    : tint * target / max(lum, 0.001);
  tint = pow(tint, vec3(mix(1.0, 1.50, chromatic)));
  float light = pow(max(density, 0.0), 0.78) * smoothstep(0.03, 0.18, density);
  float exposure = mix(1.51, 1.78, chromatic) * (1.0 + uQuantumClock.w * 0.12);
  vec3 enhanced = tint * light * exposure;

  float breathing = 1.0 + (uPulse - 0.5) * 0.18;
  vec3 refColor =
    uDeepColor * density * 0.72 * uEnergy +
    uMidColor * pow(density, 2.2) * 0.68 * uEnergy +
    uHighlightColor * pow(density, 7.0) * 0.55 * breathing * uEnergy;
  return mix(enhanced, refColor, clamp(uQuantumWeights.w, 0.0, 1.0));
}

float sloshDensity(vec2 uv, float front, float t, float pulse, float turb) {
  float vPhase = (uv.y - 0.5) * 6.2831853;
  float w1 = sin(vPhase * 1.10 - t * 1.40) * 0.026;
  float w2 = sin(vPhase * 2.30 + t * 0.82 + 1.7) * 0.012;
  float localPulse = (pulse - 0.5) * 0.012;
  float boundary = front + (w1 + w2 + localPulse) * (0.72 + turb * 0.28);
  float fill = 1.0 - smoothstep(boundary - 0.055, boundary + 0.018, uv.x);
  float frontDist = abs(uv.x - boundary);
  float crest = exp(-frontDist * 42.0);
  float echo1 = exp(-abs(uv.x - (boundary - 0.082)) * 31.0);
  float echo2 = exp(-abs(uv.x - (boundary - 0.164)) * 23.0);
  float fluid = fbm(vec2(uv.x * 4.2 - t * 0.22, uv.y * 3.4 + t * 0.10));
  float caustic = smoothstep(0.34, 0.68, fluid);
  float body = fill * (0.50 + caustic * 0.38);
  return clamp(body + crest * (0.76 + pulse * 0.20) + echo1 * fill * 0.34 + echo2 * fill * 0.18, 0.0, 1.0);
}

void main() {
  vec2 resolution = max(uResolution, vec2(1.0));
  vec2 pixel = floor(vUv * resolution) + 0.5;
  vec2 uv = pixel / resolution;
  float aspect = resolution.x / resolution.y;
  vec2 p = vec2(uv.x * aspect, uv.y);

  float boundedFront = clamp(uFrontPosition, 0.0, 0.95);
  float front = aspect * boundedFront;
  float frontDist = p.x - front;

  float density = 0.0;
  if (uEffectStyle >= 1.5 && uEffectStyle < 2.5) {
    density = quantumMotionDensity(pixel, resolution, boundedFront);
  } else if (uEffectStyle >= 2.5) {
    density = sloshDensity(uv, boundedFront, uFieldTime, uPulse, uTurbulence);
  } else {
    vec2 sp = vec2(p.x * 1.3 - uFieldTime * 0.12, uv.y * 2.0 + uFieldTime * 0.035);
    float warp = fbm(sp * 1.7);
    float noise = fbm(sp + vec2(warp * (0.95 + uTurbulence)));
    density = reverseSmoothstep(0.62, 0.05, frontDist * 1.4 + (0.5 - noise) * (1.15 + uTurbulence * 0.65));
    float diffPhase = uFieldTime * (1.25 + uDiffusion * 0.55);
    float diffClock = uFieldTime * uDiffusionSpeed + sin(diffPhase) * uDiffusionSpeedVariation;
    float broad = fbm(vec2(frontDist * (0.62 + uDiffusion * 0.15) - diffClock * 0.28, uv.y * (1.15 + uDiffusion * 0.35) + diffClock * 0.07) + vec2(2.7, -1.9) + warp * 0.32);
    float fine = fbm(vec2(frontDist * (1.35 + uDiffusion * 0.50) - diffClock * 0.62, uv.y * (3.10 + uDiffusion * 0.45) - diffClock * 0.18) + vec2(-1.4, 3.6) + noise * 0.28);
    float modFront = (broad - 0.5) * 0.11 * uDiffusion;
    float plumeGate = smoothstep(-0.055, 0.075, frontDist + modFront);
    float spreadPulse = 0.78 + 0.22 * sin(diffClock * 2.4 + broad * 6.2831853);
    float plumeEnv = exp(-max(frontDist, 0.0) * (2.35 - uDiffusion * 0.75) / max(spreadPulse, 0.50));
    float wisps = smoothstep(0.38, 0.72, broad * 0.58 + fine * 0.42 + noise * 0.16);
    float terminalDiff = plumeGate * plumeEnv * wisps * (0.14 + uDiffusion * 0.66);
    density = clamp(max(density, terminalDiff), 0.0, 1.0);
  }

  float breathing = 1.0 + (uPulse - 0.5) * 0.18;
  vec3 color;
  float alpha;

  if (uEffectStyle >= 1.5 && uEffectStyle < 2.5) {
    color = quantumMotionColor(density);
    alpha = clamp(density * 1.05, 0.0, 0.95);
  } else {
    color =
      uDeepColor * density * 0.72 * uEnergy +
      uMidColor * pow(density, 2.2) * 0.68 * uEnergy +
      uHighlightColor * pow(density, 7.0) * 0.55 * breathing * uEnergy;
    float relX = clamp(uv.x / max(boundedFront, 0.01), 0.0, 1.0);
    float horizFade = mix(0.88, 0.72, relX);
    alpha = clamp(density * horizFade * 0.92, 0.0, 0.9);
  }

  fragColor = vec4(max(color, 0.0) * alpha, alpha);
}
`;

function compileProgram(
  gl: WebGL2RenderingContext,
  vertexSrc: string,
  fragmentSrc: string,
): WebGLProgram | null {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!vs || !fs) return null;
  gl.shaderSource(vs, vertexSrc);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.shaderSource(fs, fragmentSrc);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/**
 * 工作中动态圆圈 Logo（移植自 QuotaView ActivityOrbMetalView）
 */
export function ActivityOrb({
  state,
  size = 20,
  playback = true,
  reduceMotion = false,
  className = "",
}: {
  state: ActivityVisualState;
  size?: number;
  playback?: boolean;
  reduceMotion?: boolean;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(size * dpr));
    canvas.height = Math.max(1, Math.round(size * dpr));

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: "low-power",
    });
    if (!gl) return;

    const program = compileProgram(gl, FULLSCREEN_VERTEX_300, ORB_FRAGMENT_300);
    if (!program) return;

    const uRes = gl.getUniformLocation(program, "uResolution");
    const uTime = gl.getUniformLocation(program, "uTime");
    const uPhase = gl.getUniformLocation(program, "uMotionPhase");
    const uTempo = gl.getUniformLocation(program, "uTempo");
    const uEnergy = gl.getUniformLocation(program, "uEnergy");
    const uTurb = gl.getUniformLocation(program, "uTurbulence");
    const uPulse = gl.getUniformLocation(program, "uPulse");
    const uDesat = gl.getUniformLocation(program, "uDesaturation");
    const uVol = gl.getUniformLocation(program, "uVolume");
    const uRefr = gl.getUniformLocation(program, "uRefraction");
    const uPrimary = gl.getUniformLocation(program, "uPrimary");
    const uSecondary = gl.getUniformLocation(program, "uSecondary");
    const uAccent = gl.getUniformLocation(program, "uAccent");

    let cur = { ...ORB_PROFILES[stateRef.current] };
    let phase = 0;
    let elapsed = 0;
    let lastTs = performance.now();
    let raf = 0;

    const draw = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      const target = ORB_PROFILES[stateRef.current];
      const f = Math.min(1, dt * 6);
      cur = {
        primary: lerpVec3(cur.primary, target.primary, f),
        secondary: lerpVec3(cur.secondary, target.secondary, f),
        accent: lerpVec3(cur.accent, target.accent, f),
        speed: lerp(cur.speed, target.speed, f),
        speedFloor: lerp(cur.speedFloor, target.speedFloor, f),
        motionCycle: lerp(cur.motionCycle, target.motionCycle, f),
        tempo: lerp(cur.tempo, target.tempo, f),
        energy: lerp(cur.energy, target.energy, f),
        turbulence: lerp(cur.turbulence, target.turbulence, f),
        pulse: lerp(cur.pulse, target.pulse, f),
        desaturation: lerp(cur.desaturation, target.desaturation, f),
        volume: lerp(cur.volume, target.volume, f),
        refraction: lerp(cur.refraction, target.refraction, f),
      };

      if (!reduceMotion && playback) {
        elapsed += dt;
        const pos = (elapsed % Math.max(cur.motionCycle, 0.1)) / Math.max(cur.motionCycle, 0.1);
        const env = 0.5 - 0.5 * Math.cos(pos * 2 * Math.PI);
        const mult = cur.speedFloor + (1 - cur.speedFloor) * env;
        phase += dt * cur.speed * 10 * mult;
      }

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, elapsed);
      gl.uniform1f(uPhase, phase);
      gl.uniform1f(uTempo, cur.tempo);
      gl.uniform1f(uEnergy, cur.energy);
      gl.uniform1f(uTurb, cur.turbulence);
      gl.uniform1f(uPulse, cur.pulse);
      gl.uniform1f(uDesat, cur.desaturation);
      gl.uniform1f(uVol, cur.volume);
      gl.uniform1f(uRefr, cur.refraction);
      gl.uniform3fv(uPrimary, cur.primary);
      gl.uniform3fv(uSecondary, cur.secondary);
      gl.uniform3fv(uAccent, cur.accent);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (!reduceMotion && playback) {
        raf = requestAnimationFrame(draw);
      }
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      gl.deleteProgram(program);
    };
  }, [size, playback, reduceMotion]);

  return (
    <span
      className={`island-orb is-${state} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <canvas
        ref={canvasRef}
        className="island-orb-canvas"
        style={{ width: size, height: size }}
      />
    </span>
  );
}

/**
 * 已完成任务左侧绿色发光动态脉冲徽章（对齐用户截图第二张卡片左侧）
 */
export function CompletedOrbBadge({ size = 20 }: { size?: number }) {
  return (
    <span
      className="island-completed-orb"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 20 20" width={size} height={size}>
        <defs>
          <radialGradient id="islandCompletedGrad" cx="38%" cy="32%" r="72%">
            <stop offset="0%" stopColor="#6ee7b7" stopOpacity="0.95" />
            <stop offset="48%" stopColor="#10b981" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#052e22" stopOpacity="0.9" />
          </radialGradient>
        </defs>
        <circle
          cx="10"
          cy="10"
          r="8.8"
          fill="url(#islandCompletedGrad)"
          stroke="rgba(110, 231, 183, 0.72)"
          strokeWidth="0.9"
        />
        <path
          d="M5.6 10.6L8.7 13.4L14.5 7.1"
          fill="none"
          stroke="#ecfdf5"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

/**
 * 任务进度背景动效：状态烟雾 / 量子噪点 / 液态涌浪（移植自 QuotaView StateSmokeMetalView）
 */
export function TaskProgressEffect({
  effect,
  state,
  progress = 0.56,
  active = true,
  reduceMotion = false,
}: {
  effect: IslandProgressEffect;
  state: ActivityVisualState;
  progress?: number;
  active?: boolean;
  reduceMotion?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef({ effect, state, progress, active, reduceMotion });
  propsRef.current = { effect, state, progress, active, reduceMotion };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
      powerPreference: "low-power",
    });
    if (!gl) return;

    const program = compileProgram(gl, FULLSCREEN_VERTEX_300, PROGRESS_FRAGMENT_300);
    if (!program) return;

    const loc = {
      res: gl.getUniformLocation(program, "uResolution"),
      dpr: gl.getUniformLocation(program, "uDpr"),
      front: gl.getUniformLocation(program, "uFrontPosition"),
      pulse: gl.getUniformLocation(program, "uPulse"),
      fieldTime: gl.getUniformLocation(program, "uFieldTime"),
      effectTime: gl.getUniformLocation(program, "uEffectTime"),
      turb: gl.getUniformLocation(program, "uTurbulence"),
      energy: gl.getUniformLocation(program, "uEnergy"),
      diff: gl.getUniformLocation(program, "uDiffusion"),
      diffSpeed: gl.getUniformLocation(program, "uDiffusionSpeed"),
      diffVar: gl.getUniformLocation(program, "uDiffusionSpeedVariation"),
      style: gl.getUniformLocation(program, "uEffectStyle"),
      qWeights: gl.getUniformLocation(program, "uQuantumWeights"),
      qClock: gl.getUniformLocation(program, "uQuantumClock"),
      deep: gl.getUniformLocation(program, "uDeepColor"),
      mid: gl.getUniformLocation(program, "uMidColor"),
      high: gl.getUniformLocation(program, "uHighlightColor"),
    };

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);

    let fieldTime = 0;
    let effectTime = 0;
    let phase = 0;
    let driftX = 0;
    let driftY = 0;
    let frontPos = propsRef.current.progress;
    let lastTs = performance.now();
    let raf = 0;

    const draw = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      const { effect: eff, state: st, progress: targetProg, active: isAct, reduceMotion: red } =
        propsRef.current;
      const prof = SMOKE_PROFILES[st];

      if (!red && isAct) {
        fieldTime = (fieldTime + dt * Math.max(0.15, prof.fieldSpeed)) % 256;
        effectTime = (effectTime + dt) % 256;
        phase = (phase + dt * (st === "working" ? 1.35 : st === "thinking" ? 1.05 : 0.72)) % 256;
        driftX = (driftX + dt * (st === "working" ? 14 : 6)) % 4096;
        driftY = (driftY + dt * 3.2) % 4096;
      }
      frontPos = lerp(frontPos, targetProg, Math.min(1, dt * 3.5));

      const styleVal = eff === "stateSmoke" ? 0.0 : eff === "dropField" ? 2.0 : 3.0;
      const qx = st === "thinking" ? 1 : 0;
      const qy = st === "working" ? 1 : 0;
      const qw = st === "awaitingConfirmation" ? 1 : 0;
      const qErr = st === "error" ? 1 : 0;
      const pulseWave = 0.5 + 0.5 * Math.sin(effectTime * (1.8 + prof.pulse * 2.5));

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.uniform2f(loc.res, canvas.width, canvas.height);
      gl.uniform1f(loc.dpr, Math.min(window.devicePixelRatio || 1, 2));
      gl.uniform1f(loc.front, frontPos);
      gl.uniform1f(loc.pulse, pulseWave);
      gl.uniform1f(loc.fieldTime, fieldTime);
      gl.uniform1f(loc.effectTime, effectTime);
      gl.uniform1f(loc.turb, prof.turbulence);
      gl.uniform1f(loc.energy, prof.energy);
      gl.uniform1f(loc.diff, prof.diffusion);
      gl.uniform1f(loc.diffSpeed, prof.diffusionSpeed);
      gl.uniform1f(loc.diffVar, prof.diffusionSpeedVariation);
      gl.uniform1f(loc.style, styleVal);
      gl.uniform4f(loc.qWeights, qx, qy, 0, qw);
      gl.uniform4f(loc.qClock, driftX, driftY, phase, qErr);
      gl.uniform3fv(loc.deep, prof.deep);
      gl.uniform3fv(loc.mid, prof.mid);
      gl.uniform3fv(loc.high, prof.highlight);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (!red && isAct) {
        raf = requestAnimationFrame(draw);
      }
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      gl.deleteProgram(program);
    };
  }, [effect, state, active, reduceMotion]);

  return (
    <canvas
      ref={canvasRef}
      className={`island-progress-canvas is-${state} is-effect-${effect}`}
      aria-hidden="true"
    />
  );
}
