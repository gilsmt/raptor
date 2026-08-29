"use client";

import * as React from "react";
import * as THREE from "three";
import { Pane } from "tweakpane";
import type { Bundle, Draw, FrameLoopHandle, Gpu, Surface, Target } from "vgpu";
import {
    bundle,
    clock,
    draw,
    effect,
    frameLoop,
    geometry,
    init,
    sampler,
    surface,
    target,
} from "vgpu";
import type { OrbitControls, PerspectiveCamera } from "vgpu/scene";
import { orbitControls, perspectiveCamera } from "vgpu/scene";
import {
    createRocketEngineAudio,
    type RocketEngineAudioController,
} from "@/lib/rocket-engine-audio";
import { ROCKET_FIRE_WGSL } from "@/lib/rocket-fire.wgsl";

const GLTF_PATH = "/models/rocket-fire.gltf";
const leadingLinear = new THREE.Color("#406EFF");
const trailingLinear = new THREE.Color("#FE5F1E");
const throttleDefault = 1;

const FIRE_SPEED = 1.1;
const AFTERBURNER_EXTRA = 1.6; // extra when throttle ~1

const DEFAULTS = {
    brightnessExponential: 1,
    brightnessMultiplier: 7,
    coneOffset: 2.27,
    cones: 3.059_999_942_779_541,
    conesMax: 12,
    conesMin: 0.25,
    conesStep: 0.01,
    leadingColor: [
        leadingLinear.r,
        leadingLinear.g,
        leadingLinear.b,
        1,
    ] as const,
    throttle: throttleDefault,
    throttleMax: 1,
    throttleMin: 0,
    throttleStep: 0.01,
    trailingColor: [
        trailingLinear.r,
        trailingLinear.g,
        trailingLinear.b,
        1,
    ] as const,
    turbulenceFactor: 0.899_999_976_158_142_1,
} as const;

interface RGB {
    b: number;
    g: number;
    r: number;
}

interface DebugState {
    cones: number;
    engineAudioEnabled: boolean;
    leadingColor: RGB;
    throttle: number;
    trailingColor: RGB;
}

function createInitialDebugOptions(): DebugState {
    return {
        cones: DEFAULTS.cones,
        engineAudioEnabled: false,
        leadingColor: {
            b: DEFAULTS.leadingColor[2],
            g: DEFAULTS.leadingColor[1],
            r: DEFAULTS.leadingColor[0],
        },
        throttle: DEFAULTS.throttle,
        trailingColor: {
            b: DEFAULTS.trailingColor[2],
            g: DEFAULTS.trailingColor[1],
            r: DEFAULTS.trailingColor[0],
        },
    };
}

function cloneDebugOptions(state: DebugState): DebugState {
    return {
        cones: state.cones,
        engineAudioEnabled: state.engineAudioEnabled,
        leadingColor: {
            b: state.leadingColor.b,
            g: state.leadingColor.g,
            r: state.leadingColor.r,
        },
        throttle: state.throttle,
        trailingColor: {
            b: state.trailingColor.b,
            g: state.trailingColor.g,
            r: state.trailingColor.r,
        },
    };
}

function dominantAxisFromBoxSize(boxSize: THREE.Vector3): THREE.Vector3 {
    const sx = boxSize.x;
    const sy = boxSize.y;
    const sz = boxSize.z;
    if (sx >= sy && sx >= sz) {
        return new THREE.Vector3(1, 0, 0);
    }
    if (sy >= sz) {
        return new THREE.Vector3(0, 1, 0);
    }
    return new THREE.Vector3(0, 0, 1);
}

function jetAxisFromBounds(
    min: THREE.Vector3,
    max: THREE.Vector3
): THREE.Vector3 {
    return dominantAxisFromBoxSize(new THREE.Vector3().subVectors(max, min));
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const WORLD_Z = new THREE.Vector3(0, 0, 1);

function perpendicularCameraOffset(
    boxSize: THREE.Vector3,
    distance: number
): THREE.Vector3 {
    const longAxis = dominantAxisFromBoxSize(boxSize);
    const side = new THREE.Vector3().crossVectors(WORLD_UP, longAxis);
    if (side.lengthSq() < 1e-10) {
        side.crossVectors(WORLD_Z, longAxis);
    }
    return side.normalize().multiplyScalar(distance);
}

function isRocketFireMaterial(material: THREE.Material): boolean {
    const n = material.name.toLowerCase();
    return (
        n === "rocket fire shader" ||
        (n.includes("rocket") && n.includes("fire"))
    );
}

const OPAQUE_WGSL = /* wgsl */ `
struct Camera {
  viewProjection: mat4x4f,
}
struct Model {
  model: mat4x4f,
}
struct Material {
  color: vec3f,
  roughness: f32,
  metalness: f32,
}

@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<uniform> model: Model;
@group(0) @binding(2) var<uniform> material: Material;

struct VertexInput {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
}
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  @location(1) worldPos: vec3f,
}

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  let worldPos = (model.model * vec4f(input.position, 1.0)).xyz;
  out.position = camera.viewProjection * vec4f(worldPos, 1.0);
  out.normal = normalize((model.model * vec4f(input.normal, 0.0)).xyz);
  out.worldPos = worldPos;
  return out;
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4f {
  let N = normalize(input.normal);
  let lightDir0 = normalize(vec3f(5.5, 4.5, 6.0));
  let lightDir1 = normalize(vec3f(-5.0, 1.5, -4.0));
  let lightDir2 = normalize(vec3f(0.0, 7.0, 2.0));
  let ndl0 = max(dot(N, lightDir0), 0.0);
  let ndl1 = max(dot(N, lightDir1), 0.0) * 0.35;
  let ndl2 = max(dot(N, lightDir2), 0.0) * 0.18;
  let diffuse = ndl0 * 1.0 + ndl1 * 0.45 + ndl2 * 0.22;
  var base = material.color * 1.04;
  base = base * (0.18 + 0.82 * diffuse);
  let spec = pow(max(dot(N, normalize(lightDir0 + vec3f(0.0, 0.0, 1.0))), 0.0), 32.0) * material.metalness * 0.12;
  base = base + vec3f(spec);
  return vec4f(base, 1.0);
}
`;

const PRESENT_WGSL = /* wgsl */ `
@group(0) @binding(0) var sceneTex: texture_2d<f32>;
@group(0) @binding(1) var sceneSamp: sampler;

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  return textureSample(sceneTex, sceneSamp, uv);
}
`;

interface FireEntry {
    boundsMax: THREE.Vector3;
    boundsMin: THREE.Vector3;
    cameraLocal: THREE.Vector3;
    draw: Draw;
    geometry: ReturnType<typeof geometry>;
    jetAxis: THREE.Vector3;
    modelMatrix: THREE.Matrix4;
    modelMatrixInv: THREE.Matrix4;
}

interface OpaqueEntry {
    draw: Draw;
    geometry: ReturnType<typeof geometry>;
    modelMatrix: THREE.Matrix4;
}

function threeGeometryToVgpu(
    gpu: Gpu,
    src: THREE.BufferGeometry,
    label?: string
) {
    const posAttr = src.getAttribute("position") as
        | THREE.BufferAttribute
        | undefined;
    const normalAttr = src.getAttribute("normal") as
        | THREE.BufferAttribute
        | undefined;
    if (!posAttr) {
        throw new Error(`Geometry ${label ?? ""} missing position`);
    }

    const posData = new Float32Array(
        posAttr.array as unknown as ArrayLike<number>
    );
    const buffers: Array<{
        data: Float32Array;
        attributes: Record<string, GPUVertexFormat>;
    }> = [{ attributes: { position: "float32x3" }, data: posData }];
    if (normalAttr) {
        buffers.push({
            attributes: { normal: "float32x3" },
            data: new Float32Array(
                normalAttr.array as unknown as ArrayLike<number>
            ),
        });
    } else {
        const count = posAttr.count;
        const dummy = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            dummy[i * 3 + 1] = 1; // (0,1,0)
        }
        buffers.push({ attributes: { normal: "float32x3" }, data: dummy });
    }

    const indexAttr = src.getIndex();
    const indices = indexAttr
        ? new Uint32Array(indexAttr.array as unknown as ArrayLike<number>)
        : undefined;

    return geometry(gpu, {
        buffers: buffers.map((b) => ({
            attributes: b.attributes,
            data: b.data as unknown as ArrayBufferView,
        })),
        ...(indices ? { indices } : {}),
        label: label ?? "gltf-mesh",
    } as unknown as Parameters<typeof geometry>[1]);
}

function DebugPanel(props: {
    debug: DebugState;
    onDebugChange: (next: DebugState) => void;
}) {
    const { debug, onDebugChange } = props;
    const rootRef = React.useRef<HTMLDivElement>(null);
    const paneRef = React.useRef<Pane | null>(null);
    const paramsRef = React.useRef<DebugState>(createInitialDebugOptions());

    const emitChange = React.useCallback(() => {
        onDebugChange(cloneDebugOptions(paramsRef.current));
    }, [onDebugChange]);

    React.useEffect(() => {
        const root = rootRef.current;
        if (root === null) {
            return;
        }
        const pane = new Pane({ container: root, title: "Scene (vgpu)" });
        paneRef.current = pane;
        const p = paramsRef.current;
        const colorOpts = { color: { type: "float" as const } };

        pane.addBinding(p, "throttle", {
            label: "Throttle",
            max: DEFAULTS.throttleMax,
            min: DEFAULTS.throttleMin,
            step: DEFAULTS.throttleStep,
        }).on("change", emitChange);
        pane.addBinding(p, "engineAudioEnabled", { label: "Engine audio" }).on(
            "change",
            emitChange
        );
        pane.addBinding(p, "leadingColor", {
            ...colorOpts,
            label: "Leading color",
        }).on("change", emitChange);
        pane.addBinding(p, "trailingColor", {
            ...colorOpts,
            label: "Trailing color",
        }).on("change", emitChange);
        pane.addBinding(p, "cones", {
            label: "Cones",
            max: DEFAULTS.conesMax,
            min: DEFAULTS.conesMin,
            step: DEFAULTS.conesStep,
        }).on("change", emitChange);

        return () => {
            pane.dispose();
            paneRef.current = null;
        };
    }, [emitChange]);

    React.useEffect(() => {
        const p = paramsRef.current;
        p.throttle = debug.throttle;
        p.engineAudioEnabled = debug.engineAudioEnabled;
        p.cones = debug.cones;
        p.leadingColor.r = debug.leadingColor.r;
        p.leadingColor.g = debug.leadingColor.g;
        p.leadingColor.b = debug.leadingColor.b;
        p.trailingColor.r = debug.trailingColor.r;
        p.trailingColor.g = debug.trailingColor.g;
        p.trailingColor.b = debug.trailingColor.b;
        paneRef.current?.refresh();
    }, [debug]);

    return (
        <div
            className="pointer-events-auto fixed top-3 right-3 z-1000 w-[min(18rem,calc(100vw-1.5rem))]"
            ref={rootRef}
        />
    );
}

export function Scene() {
    const canvasRef = React.useRef<HTMLCanvasElement>(null);
    const [debug, setDebug] = React.useState<DebugState>(() =>
        createInitialDebugOptions()
    );
    const debugRef = React.useRef(debug);
    debugRef.current = debug;

    const onDebugChange = React.useCallback(
        (next: DebugState) => setDebug(next),
        []
    );
    const engineAudioRef = React.useRef<RocketEngineAudioController | null>(
        null
    );

    React.useLayoutEffect(() => {
        const audio = createRocketEngineAudio();
        engineAudioRef.current = audio;
        return () => {
            audio.dispose();
            engineAudioRef.current = null;
        };
    }, []);

    React.useEffect(() => {
        const audio = engineAudioRef.current;
        if (audio === null) {
            return;
        }
        audio.setThrottle(debug.throttle);
        audio.setEnabled(debug.engineAudioEnabled);
    }, [debug.engineAudioEnabled, debug.throttle]);

    React.useEffect(() => {
        const canvas = canvasRef.current;
        if (canvas === null) {
            return;
        }
        let disposed = false;
        let gpu: Gpu | undefined;
        let canvasSurface: Surface | undefined;
        let sceneTarget: Target | undefined;
        let frameHandle: FrameLoopHandle | undefined;
        let controls: OrbitControls | undefined;
        let cam: PerspectiveCamera | undefined;
        let unsubResize: (() => void) | undefined;
        const fireEntries: FireEntry[] = [];
        const opaqueEntries: OpaqueEntry[] = [];
        const geometries: Array<ReturnType<typeof geometry>> = [];

        let fallbackFireGeo: ReturnType<typeof geometry> | undefined;
        let fallbackFireDraw: Draw | undefined;

        void (async () => {
            try {
                gpu = await init();
            } catch (e) {
                console.error("[vgpu] init failed — WebGPU unavailable", e);
                return;
            }
            if (disposed) {
                gpu.dispose();
                return;
            }

            const SCENE_SCALE = 0.7;
            canvasSurface = surface(gpu, canvas, { dpr: [1, 1] });
            const initialSize: [number, number] = [
                Math.max(
                    1,
                    canvas.clientWidth * (globalThis.devicePixelRatio ?? 1)
                ),
                Math.max(
                    1,
                    canvas.clientHeight * (globalThis.devicePixelRatio ?? 1)
                ),
            ];
            const w = Math.max(1, Math.floor(initialSize[0]));
            const h = Math.max(1, Math.floor(initialSize[1]));
            const sw = Math.max(1, Math.floor(w * SCENE_SCALE));
            const sh = Math.max(1, Math.floor(h * SCENE_SCALE));
            sceneTarget = target(gpu, { depth: true, size: [sw, sh] });

            cam = perspectiveCamera({
                aspect: w / h,
                far: 100,
                fov: 45,
                near: 0.1,
                position: [1.65, 0.26, 0],
                target: [0, 0, 0],
            });

            controls = orbitControls(cam, {
                damping: 0,
                distance: { max: 5, min: 3 },
                element: canvas,
                pitch: { max: Math.PI * 0.92 },
            });

            unsubResize = canvasSurface.onResize(({ width, height }) => {
                if (disposed || !cam || !sceneTarget) {
                    return;
                }
                const nw = Math.max(1, width);
                const nh = Math.max(1, height);
                sceneTarget.resize([
                    Math.max(1, Math.floor(nw * SCENE_SCALE)),
                    Math.max(1, Math.floor(nh * SCENE_SCALE)),
                ]);
                cam.set({ aspect: nw / nh });
            });

            const present = effect(gpu, PRESENT_WGSL, {
                label: "present",
                set: {
                    sceneSamp: sampler(gpu, {
                        magFilter: "linear",
                        minFilter: "linear",
                    }),
                    sceneTex: sceneTarget.color,
                },
            });

            const fallbackBoundsMin = new THREE.Vector3(-0.25, -0.8, -0.25);
            const fallbackBoundsMax = new THREE.Vector3(0.25, 0.8, 0.25);

            function buildBoundsBoxGeometry(
                g: Gpu,
                min: THREE.Vector3,
                max: THREE.Vector3
            ) {
                const sx = min.x,
                    sy = min.y,
                    sz = min.z;
                const ex = max.x,
                    ey = max.y,
                    ez = max.z;
                const positions = new Float32Array([
                    sx,
                    sy,
                    sz,
                    ex,
                    sy,
                    sz,
                    ex,
                    ey,
                    sz,
                    sx,
                    ey,
                    sz, // -Z
                    sx,
                    sy,
                    ez,
                    ex,
                    sy,
                    ez,
                    ex,
                    ey,
                    ez,
                    sx,
                    ey,
                    ez, // +Z
                ]);
                const indices = new Uint32Array([
                    0,
                    1,
                    2,
                    0,
                    2,
                    3, // -Z
                    4,
                    6,
                    5,
                    4,
                    7,
                    6, // +Z (winding)
                    0,
                    4,
                    5,
                    0,
                    5,
                    1, // -Y
                    2,
                    6,
                    7,
                    2,
                    7,
                    3, // +Y
                    0,
                    3,
                    7,
                    0,
                    7,
                    4, // -X
                    1,
                    5,
                    6,
                    1,
                    6,
                    2, // +X
                ]);
                return geometry(g, {
                    buffers: [
                        {
                            attributes: { position: "float32x3" },
                            data: positions,
                        },
                    ],
                    indices,
                    label: "fire-bounds-box",
                });
            }

            fallbackFireGeo = buildBoundsBoxGeometry(
                gpu,
                fallbackBoundsMin,
                fallbackBoundsMax
            );
            geometries.push(fallbackFireGeo);
            const jetAxisFallback = jetAxisFromBounds(
                fallbackBoundsMin,
                fallbackBoundsMax
            );
            fallbackFireDraw = draw(gpu, {
                blend: "alpha",
                constants: { MARCH_STEPS: 16 },
                cull: "none",
                depth: { compare: "less-equal", write: false },
                geometry: fallbackFireGeo,
                label: "rocket-fire-fallback",
                set: {
                    camera: { viewProjection: cam.viewProjection },
                    fire: {
                        boundsMax: [
                            fallbackBoundsMax.x,
                            fallbackBoundsMax.y,
                            fallbackBoundsMax.z,
                        ],
                        boundsMin: [
                            fallbackBoundsMin.x,
                            fallbackBoundsMin.y,
                            fallbackBoundsMin.z,
                        ],
                        brightnessExponent: DEFAULTS.brightnessExponential,
                        brightnessMultiplier: DEFAULTS.brightnessMultiplier,
                        cameraLocal: [1.65, 0.26, 0],
                        coneOffset: DEFAULTS.coneOffset,
                        cones: DEFAULTS.cones,
                        jetAxis: [
                            jetAxisFallback.x,
                            jetAxisFallback.y,
                            jetAxisFallback.z,
                        ],
                        leadingColor: [...DEFAULTS.leadingColor],
                        throttle: DEFAULTS.throttle,
                        time: 0,
                        trailingColor: [...DEFAULTS.trailingColor],
                        turbulenceFactor: DEFAULTS.turbulenceFactor,
                    },
                    model: {
                        model: new Float32Array([
                            1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
                        ]),
                    },
                },
                shader: ROCKET_FIRE_WGSL,
            });

            try {
                const { GLTFLoader } = await import(
                    "three/addons/loaders/GLTFLoader.js"
                );
                const loader = new GLTFLoader();
                const gltf: { scene: THREE.Group } = await new Promise(
                    (resolve, reject) => {
                        loader.load(
                            GLTF_PATH,
                            resolve as never,
                            undefined,
                            reject as never
                        );
                    }
                );
                if (disposed || !gpu || !cam) {
                    return;
                }

                const cloned = gltf.scene.clone(true);
                cloned.traverse((child) => {
                    if (!(child instanceof THREE.Mesh)) {
                        return;
                    }
                    const mats = Array.isArray(child.material)
                        ? child.material
                        : [child.material];
                    for (const m of mats) {
                        if (isRocketFireMaterial(m as THREE.Material)) {
                            continue;
                        }
                        if (
                            !(
                                m instanceof THREE.MeshStandardMaterial ||
                                m instanceof THREE.MeshPhysicalMaterial
                            )
                        ) {
                            continue;
                        }
                        (m as THREE.MeshStandardMaterial).color.multiplyScalar(
                            1.04
                        );
                        (m as THREE.MeshStandardMaterial).metalness = Math.max(
                            (m as THREE.MeshStandardMaterial).metalness,
                            0.96
                        );
                        (m as THREE.MeshStandardMaterial).roughness =
                            THREE.MathUtils.clamp(
                                (m as THREE.MeshStandardMaterial).roughness *
                                    0.62,
                                0.12,
                                0.24
                            );
                    }
                });

                const fireBox = new THREE.Box3();
                const anyBox = new THREE.Box3();
                cloned.traverse((child) => {
                    if (!(child instanceof THREE.Mesh)) {
                        return;
                    }
                    child.geometry.computeBoundingBox();
                    const b = child.geometry.boundingBox;
                    if (!b) {
                        return;
                    }
                    child.updateWorldMatrix(true, false);
                    const worldBox = b.clone().applyMatrix4(child.matrixWorld);
                    anyBox.union(worldBox);
                    const mats = Array.isArray(child.material)
                        ? child.material
                        : [child.material];
                    if (
                        !mats.some((m) =>
                            isRocketFireMaterial(m as THREE.Material)
                        )
                    ) {
                        return;
                    }
                    fireBox.union(worldBox);
                });
                const boxForCam = fireBox.isEmpty() ? anyBox : fireBox;
                if (!boxForCam.isEmpty()) {
                    const center = new THREE.Vector3();
                    const size = new THREE.Vector3();
                    boxForCam.getCenter(center);
                    boxForCam.getSize(size);
                    const distance = size.length() * 0.9; // match Bounds margin 0.9
                    if (
                        size.x > Number.EPSILON ||
                        size.y > Number.EPSILON ||
                        size.z > Number.EPSILON
                    ) {
                        const offset = perpendicularCameraOffset(
                            size,
                            distance
                        );
                        const camPos = center.clone().add(offset);
                        cam.set({ position: [camPos.x, camPos.y, camPos.z] });
                        cam.lookAt([center.x, center.y, center.z]);
                        try {
                            controls?.set({
                                target: [center.x, center.y, center.z],
                            });
                        } catch {}
                    }
                }

                cloned.traverse((child) => {
                    if (!(child instanceof THREE.Mesh)) {
                        return;
                    }
                    const mats = Array.isArray(child.material)
                        ? child.material
                        : [child.material];
                    const isFire = mats.some((m) =>
                        isRocketFireMaterial(m as THREE.Material)
                    );

                    child.updateWorldMatrix(true, false);
                    const modelMtx = child.matrixWorld.clone();
                    const modelInv = modelMtx.clone().invert();
                    const modelArray = new Float32Array(
                        modelMtx.elements as unknown as number[]
                    );

                    if (isFire) {
                        child.geometry.computeBoundingBox();
                        const bounds = child.geometry.boundingBox?.clone();
                        if (!bounds) {
                            return;
                        }
                        const boundsMin = bounds.min.clone();
                        const boundsMax = bounds.max.clone();
                        const jetAxis = jetAxisFromBounds(boundsMin, boundsMax);
                        const posAttr = child.geometry.getAttribute(
                            "position"
                        ) as THREE.BufferAttribute | undefined;
                        if (!posAttr) {
                            return;
                        }
                        const posData = new Float32Array(
                            posAttr.array as unknown as ArrayLike<number>
                        );
                        const idxAttr = child.geometry.getIndex();
                        const fireIndices = idxAttr
                            ? new Uint32Array(
                                  idxAttr.array as unknown as ArrayLike<number>
                              )
                            : undefined;
                        const fireGeo = geometry(gpu!, {
                            buffers: [
                                {
                                    attributes: { position: "float32x3" },
                                    data: posData as unknown as ArrayBufferView,
                                },
                            ],
                            ...(fireIndices ? { indices: fireIndices } : {}),
                            label: `fire-${child.name || "mesh"}`,
                        } as unknown as Parameters<typeof geometry>[1]);
                        geometries.push(fireGeo);
                        const fireDraw = draw(gpu!, {
                            blend: "alpha",
                            constants: { MARCH_STEPS: 20 },
                            cull: "none",
                            depth: { compare: "less-equal", write: false },
                            geometry: fireGeo,
                            label: `rocket-fire-${child.name || "mesh"}`,
                            set: {
                                camera: { viewProjection: cam!.viewProjection },
                                fire: {
                                    boundsMax: [
                                        boundsMax.x,
                                        boundsMax.y,
                                        boundsMax.z,
                                    ],
                                    boundsMin: [
                                        boundsMin.x,
                                        boundsMin.y,
                                        boundsMin.z,
                                    ],
                                    brightnessExponent:
                                        DEFAULTS.brightnessExponential,
                                    brightnessMultiplier:
                                        DEFAULTS.brightnessMultiplier,
                                    cameraLocal: [0, 0, 0], // updated per frame via inverse(model)*camPos
                                    coneOffset: DEFAULTS.coneOffset,
                                    cones: debugRef.current.cones,
                                    jetAxis: [jetAxis.x, jetAxis.y, jetAxis.z],
                                    leadingColor: [
                                        debugRef.current.leadingColor.r,
                                        debugRef.current.leadingColor.g,
                                        debugRef.current.leadingColor.b,
                                        1,
                                    ],
                                    throttle: debugRef.current.throttle,
                                    time: 0,
                                    trailingColor: [
                                        debugRef.current.trailingColor.r,
                                        debugRef.current.trailingColor.g,
                                        debugRef.current.trailingColor.b,
                                        1,
                                    ],
                                    turbulenceFactor: DEFAULTS.turbulenceFactor,
                                },
                                model: { model: modelArray },
                            },
                            shader: ROCKET_FIRE_WGSL,
                        });
                        void fireDraw.compile(sceneTarget!).catch(() => {});
                        fireEntries.push({
                            boundsMax,
                            boundsMin,
                            cameraLocal: new THREE.Vector3(),
                            draw: fireDraw,
                            geometry: fireGeo,
                            jetAxis,
                            modelMatrix: modelMtx,
                            modelMatrixInv: modelInv,
                        });
                    } else {
                        const vgpuGeo = threeGeometryToVgpu(
                            gpu!,
                            child.geometry as THREE.BufferGeometry,
                            child.name || "rocket-mesh"
                        );
                        geometries.push(vgpuGeo);
                        let baseColor: [number, number, number] = [
                            0.92, 0.92, 0.93,
                        ];
                        let roughness = 0.18;
                        let metalness = 0.96;
                        for (const m of mats) {
                            if (m instanceof THREE.MeshStandardMaterial) {
                                baseColor = [
                                    m.color.r * 1.04,
                                    m.color.g * 1.04,
                                    m.color.b * 1.04,
                                ];
                                roughness = THREE.MathUtils.clamp(
                                    m.roughness * 0.62,
                                    0.12,
                                    0.24
                                );
                                metalness = Math.max(m.metalness, 0.96);
                                break;
                            }
                        }
                        const opaqueDraw = draw(gpu!, {
                            cull: "back",
                            depth: { compare: "less-equal", write: true },
                            geometry: vgpuGeo,
                            label: `rocket-opaque-${child.name || "mesh"}`,
                            set: {
                                camera: { viewProjection: cam!.viewProjection },
                                material: {
                                    color: baseColor,
                                    metalness,
                                    roughness,
                                },
                                model: { model: modelArray },
                            },
                            shader: OPAQUE_WGSL,
                        });
                        void opaqueDraw.compile(sceneTarget!).catch(() => {});
                        opaqueEntries.push({
                            draw: opaqueDraw,
                            geometry: vgpuGeo,
                            modelMatrix: modelMtx,
                        });
                    }
                });

                if (
                    fireEntries.length > 0 &&
                    fallbackFireDraw &&
                    fallbackFireGeo
                ) {
                    (
                        fallbackFireDraw as unknown as { _disposed?: boolean }
                    )._disposed = true;
                }
            } catch (e) {
                console.warn(
                    "[vgpu] GLTF load failed, using fallback fire volume",
                    e
                );
            }

            let opaqueBundle: Bundle | undefined;
            if (opaqueEntries.length > 0) {
                try {
                    opaqueBundle = bundle(gpu, { target: sceneTarget }, (b) => {
                        for (const e of opaqueEntries) {
                            b.draw(e.draw);
                        }
                    });
                } catch {}
            }

            const t = clock(gpu);
            frameHandle = frameLoop(gpu, (frame) => {
                if (disposed) {
                    return;
                }
                if (controls && cam) {
                    controls.update(t.deltaTime);
                }

                const rawTime = t.time;
                const throttle = debugRef.current.throttle;
                const speed =
                    FIRE_SPEED +
                    throttle * AFTERBURNER_EXTRA +
                    throttle * throttle * 0.9;
                const fireTime = rawTime * speed;
                const camWorldPos = cam
                    ? new THREE.Vector3(
                          cam.worldPosition[0]!,
                          cam.worldPosition[1]!,
                          cam.worldPosition[2]!
                      )
                    : new THREE.Vector3(1.65, 0.26, 0);

                if (fallbackFireDraw && fireEntries.length === 0) {
                    fallbackFireDraw.set({
                        camera: { viewProjection: cam!.viewProjection },
                        fire: {
                            cameraLocal: [
                                camWorldPos.x,
                                camWorldPos.y,
                                camWorldPos.z,
                            ],
                            cones: debugRef.current.cones,
                            leadingColor: [
                                debugRef.current.leadingColor.r,
                                debugRef.current.leadingColor.g,
                                debugRef.current.leadingColor.b,
                                1,
                            ],
                            throttle,
                            time: fireTime,
                            trailingColor: [
                                debugRef.current.trailingColor.r,
                                debugRef.current.trailingColor.g,
                                debugRef.current.trailingColor.b,
                                1,
                            ],
                        },
                    });
                }
                for (const e of fireEntries) {
                    const camLocal = camWorldPos
                        .clone()
                        .applyMatrix4(e.modelMatrixInv);
                    e.cameraLocal.copy(camLocal);
                    e.draw.set({
                        camera: { viewProjection: cam!.viewProjection },
                        fire: {
                            cameraLocal: [camLocal.x, camLocal.y, camLocal.z],
                            cones: debugRef.current.cones,
                            leadingColor: [
                                debugRef.current.leadingColor.r,
                                debugRef.current.leadingColor.g,
                                debugRef.current.leadingColor.b,
                                1,
                            ],
                            throttle,
                            time: fireTime,
                            trailingColor: [
                                debugRef.current.trailingColor.r,
                                debugRef.current.trailingColor.g,
                                debugRef.current.trailingColor.b,
                                1,
                            ],
                        },
                    });
                }
                for (const e of opaqueEntries) {
                    e.draw.set({
                        camera: { viewProjection: cam!.viewProjection },
                    });
                }

                if (!(sceneTarget && canvasSurface)) {
                    return;
                }
                present.set({ sceneTex: sceneTarget.color });

                frame.pass(
                    {
                        clear: [0.02, 0.02, 0.05, 1],
                        clearDepth: 1,
                        target: sceneTarget,
                    },
                    (pass) => {
                        if (opaqueBundle) {
                            pass.bundles(opaqueBundle);
                        } else {
                            for (const e of opaqueEntries) {
                                pass.draw(e.draw);
                            }
                        }
                        if (fireEntries.length === 0 && fallbackFireDraw) {
                            pass.draw(fallbackFireDraw);
                        } else {
                            for (const e of fireEntries) {
                                pass.draw(e.draw);
                            }
                        }
                    }
                );
                frame.pass(canvasSurface, present);
            });
        })();

        return () => {
            disposed = true;
            frameHandle?.stop();
            try {
                controls?.dispose();
            } catch {}
            try {
                unsubResize?.();
            } catch {}
            for (const g of geometries) {
                try {
                    g.destroy();
                } catch {}
            }
            try {
                fallbackFireGeo?.destroy();
            } catch {}
            try {
                gpu?.dispose();
            } catch {}
        };
    }, []);

    return (
        <div className="h-full min-h-dvh w-full">
            <DebugPanel debug={debug} onDebugChange={onDebugChange} />
            {/* vgpu owns the canvas — one surface per canvas (see Surface docs). No drei Canvas, no R3F. */}
            <canvas
                className="block h-[100dvh] w-full"
                ref={canvasRef}
                style={{ display: "block", height: "100dvh", width: "100%" }}
            />
            {/* Fallback for browsers without WebGPU — vgpu init will throw VGPU-RING1-UNSUPPORTED */}
            <noscript>This experiment requires WebGPU.</noscript>
        </div>
    );
}
