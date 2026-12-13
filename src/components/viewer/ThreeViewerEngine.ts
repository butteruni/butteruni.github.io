import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export type RenderBackend = 'WebGPU' | 'WebGL 2';
export type ShadingMode = 'pbr' | 'wireframe' | 'normal' | 'clay';
export type BackdropTheme = 'studio' | 'dark' | 'light';

export interface ViewerOptions {
  container: HTMLElement;
  modelUrl: string;
  envUrl?: string;
  background?: BackdropTheme;
  exposure?: number;
  autoRotate?: boolean;
  cameraPosition?: [number, number, number];
  cameraTarget?: [number, number, number];
  preferWebGPU?: boolean;
  onStatus?: (status: { state: 'loading' | 'ready' | 'error'; message: string; progress?: number }) => void;
  onStats?: (stats: { backend: RenderBackend; fps: number; triangles: number; calls: number; animations: number }) => void;
}

interface GenericRenderer {
  domElement: HTMLCanvasElement;
  toneMapping: THREE.ToneMapping;
  toneMappingExposure: number;
  outputColorSpace?: THREE.ColorSpace;
  shadowMap?: { enabled: boolean; type: THREE.ShadowMapType };
  info?: { render?: { triangles?: number; calls?: number } };
  setPixelRatio(value: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  render(scene: THREE.Scene, camera: THREE.Camera): void;
  dispose(): void;
  init?: () => Promise<void>;
}

const BACKDROP_COLORS: Record<BackdropTheme, { bg: number; grid1: number; grid2: number }> = {
  studio: { bg: 0x131822, grid1: 0x2c384b, grid2: 0x1d2533 },
  dark: { bg: 0x07090d, grid1: 0x222936, grid2: 0x141821 },
  light: { bg: 0xeaf0f6, grid1: 0xb6c4d4, grid2: 0xd3dde8 },
};

export class ThreeViewerEngine {
  private opts: ViewerOptions;
  private renderer!: GenericRenderer;
  private backend: RenderBackend = 'WebGL 2';
  private scene = new THREE.Scene();
  private camera!: THREE.PerspectiveCamera;
  private controls!: OrbitControls;
  private clock = new THREE.Clock();
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  private isVisible = true;
  private disposed = false;

  private rootGroup = new THREE.Group();
  private gridHelper: THREE.GridHelper | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private animationCount = 0;
  private originalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private normalMaterial = new THREE.MeshNormalMaterial({ flatShading: false });
  private clayMaterial = new THREE.MeshStandardMaterial({
    color: 0xc9d1dc,
    roughness: 0.72,
    metalness: 0.05,
  });

  private shadingMode: ShadingMode = 'pbr';
  private defaultCameraPos = new THREE.Vector3(3.2, 2.0, 4.2);
  private defaultTarget = new THREE.Vector3(0, 0.7, 0);
  private currentEnvTex: THREE.Texture | null = null;
  private pmremGenerator: THREE.PMREMGenerator | null = null;

  private fpsFrames = 0;
  private fpsLastTime = performance.now();
  private currentFps = 60;
  private triangleCount = 0;

  private dracoLoader: DRACOLoader | null = null;
  private ktx2Loader: KTX2Loader | null = null;

  constructor(options: ViewerOptions) {
    this.opts = options;
  }

  async init(): Promise<void> {
    this.opts.onStatus?.({ state: 'loading', message: '初始化渲染管线...', progress: 5 });

    const { renderer, backend } = await this.createRenderer(this.opts.preferWebGPU ?? true);
    if (this.disposed) {
      renderer.dispose();
      return;
    }

    this.renderer = renderer;
    this.backend = backend;

    const width = Math.max(this.opts.container.clientWidth, 320);
    const height = Math.max(this.opts.container.clientHeight, 260);

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.opts.exposure ?? 1.05;
    if ('outputColorSpace' in this.renderer) {
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    if (this.renderer.shadowMap) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    this.opts.container.innerHTML = '';
    this.opts.container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 500);
    this.camera.position.copy(this.defaultCameraPos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.autoRotate = this.opts.autoRotate ?? true;
    this.controls.autoRotateSpeed = 1.1;
    this.controls.target.copy(this.defaultTarget);
    this.controls.update();

    this.setupLights();
    this.setBackdrop(this.opts.background ?? 'studio');
    this.scene.add(this.rootGroup);

    await this.setupEnvironment(this.opts.envUrl);
    await this.loadModel(this.opts.modelUrl);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.opts.container);

    this.intersectionObserver = new IntersectionObserver(
      (entries) => {
        this.isVisible = entries.some((e) => e.isIntersecting);
      },
      { threshold: 0.02 }
    );
    this.intersectionObserver.observe(this.opts.container);

    this.startLoop();
  }

  private async createRenderer(preferWebGPU: boolean): Promise<{ renderer: GenericRenderer; backend: RenderBackend }> {
    if (preferWebGPU && typeof navigator !== 'undefined' && 'gpu' in navigator) {
      try {
        const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
        const adapter = await gpu?.requestAdapter();
        if (adapter) {
          const webgpuMod = await import('three/webgpu');
          const WebGPURendererCtor = webgpuMod.WebGPURenderer as unknown as new (
            params?: Record<string, unknown>
          ) => GenericRenderer;
          const gpuRenderer = new WebGPURendererCtor({ antialias: true });
          if (typeof gpuRenderer.init === 'function') {
            await gpuRenderer.init();
          }
          return { renderer: gpuRenderer, backend: 'WebGPU' };
        }
      } catch (err) {
        console.warn('[ThreeViewer] WebGPU initialization failed, falling back to WebGL 2:', err);
      }
    }

    const webglRenderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    return { renderer: webglRenderer as unknown as GenericRenderer, backend: 'WebGL 2' };
  }

  private setupLights(): void {
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.75);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff7ed, 2.2);
    key.position.set(5, 8, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0004;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x7dd3fc, 1.15);
    rim.position.set(-6, 4, -5);
    this.scene.add(rim);
  }

  private async setupEnvironment(envUrl?: string): Promise<void> {
    if (this.backend !== 'WebGL 2') {
      // WebGPURenderer in some versions handles RoomEnvironment differently; lights + optional HDRI work cleanly
      if (!envUrl) return;
    }

    try {
      this.pmremGenerator = new THREE.PMREMGenerator(this.renderer as unknown as THREE.WebGLRenderer);
      if (envUrl) {
        const rgbe = new RGBELoader();
        const hdr = await rgbe.loadAsync(envUrl);
        hdr.mapping = THREE.EquirectangularReflectionMapping;
        this.currentEnvTex = this.pmremGenerator.fromEquirectangular(hdr).texture;
        hdr.dispose();
        this.scene.environment = this.currentEnvTex;
      } else {
        const roomEnv = new RoomEnvironment();
        this.currentEnvTex = this.pmremGenerator.fromScene(roomEnv, 0.04).texture;
        roomEnv.dispose();
        this.scene.environment = this.currentEnvTex;
      }
    } catch (err) {
      console.warn('[ThreeViewer] Environment IBL fallback to directional lights:', err);
    }
  }

  async loadModel(url: string, label?: string): Promise<void> {
    this.clearCurrentModel();

    if (!url || url === 'empty') {
      this.resetCamera();
      this.opts.onStatus?.({
        state: 'loading',
        message: '暂未加载模型 · 请拖入或选择本地 .glb / .gltf 文件预览',
        progress: 100,
      });
      this.emitStats();
      return;
    }

    if (url.startsWith('procedural:')) {
      this.buildProceduralDemo(url);
      this.fitCameraToObject(this.rootGroup, true);
      this.opts.onStatus?.({ state: 'ready', message: label || '内置程序化 3D 场景已就绪', progress: 100 });
      this.emitStats();
      return;
    }

    this.opts.onStatus?.({ state: 'loading', message: `正在加载 ${label || url}...`, progress: 12 });

    try {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);

      if (!this.dracoLoader) {
        this.dracoLoader = new DRACOLoader();
        this.dracoLoader.setDecoderPath('/decoders/draco/');
      }
      loader.setDRACOLoader(this.dracoLoader);

      if (!this.ktx2Loader) {
        this.ktx2Loader = new KTX2Loader();
        this.ktx2Loader.setTranscoderPath('/decoders/basis/');
        try {
          const anyKtx = this.ktx2Loader as KTX2Loader & {
            detectSupportAsync?: (r: unknown) => Promise<KTX2Loader>;
          };
          if (typeof anyKtx.detectSupportAsync === 'function') {
            await anyKtx.detectSupportAsync(this.renderer);
          } else {
            this.ktx2Loader.detectSupport(this.renderer as unknown as THREE.WebGLRenderer);
          }
        } catch (err) {
          console.warn('[ThreeViewer] KTX2 detectSupport warning:', err);
        }
      }
      loader.setKTX2Loader(this.ktx2Loader);

      const gltf = await loader.loadAsync(url, (evt) => {
        if (evt.total > 0) {
          const pct = Math.min(95, Math.round((evt.loaded / evt.total) * 100));
          this.opts.onStatus?.({ state: 'loading', message: `下载模型资源 ${pct}%`, progress: pct });
        }
      });

      if (this.disposed) return;

      this.rootGroup.add(gltf.scene);
      this.prepareModel(gltf.scene);

      if (gltf.animations && gltf.animations.length > 0) {
        this.animationCount = gltf.animations.length;
        this.mixer = new THREE.AnimationMixer(gltf.scene);
        const action = this.mixer.clipAction(gltf.animations[0]);
        action.play();
      } else {
        this.animationCount = 0;
      }

      this.fitCameraToObject(this.rootGroup, !label);
      this.setShadingMode(this.shadingMode);
      this.opts.onStatus?.({ state: 'ready', message: label || '模型加载完成', progress: 100 });
      this.emitStats();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.opts.onStatus?.({
        state: 'error',
        message: `模型加载失败：${msg}。可检查 GCS 地址 / CORS，或直接拖入本地 .glb 文件预览。`,
      });
    }
  }

  async loadLocalFile(file: File): Promise<void> {
    const objectUrl = URL.createObjectURL(file);
    try {
      await this.loadModel(objectUrl, file.name);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  private buildProceduralDemo(preset: string): void {
    const group = new THREE.Group();

    if (preset === 'procedural:shader-gallery') {
      // Multi-material PBR specimen showcase (Clearcoat, Anisotropic metal, Glass, Matte Ceramic)
      const pedestal = new THREE.Mesh(
        new THREE.CylinderGeometry(2.15, 2.35, 0.22, 64),
        new THREE.MeshStandardMaterial({ color: 0x1e2532, roughness: 0.55, metalness: 0.35 })
      );
      pedestal.position.y = 0.11;
      pedestal.receiveShadow = true;
      group.add(pedestal);

      const specimens: Array<{ pos: [number, number, number]; geo: THREE.BufferGeometry; mat: THREE.Material }> = [
        {
          pos: [0, 1.15, 0],
          geo: new THREE.TorusKnotGeometry(0.55, 0.19, 180, 32),
          mat: new THREE.MeshPhysicalMaterial({
            color: 0x38bdf8,
            metalness: 0.85,
            roughness: 0.16,
            clearcoat: 1.0,
            clearcoatRoughness: 0.08,
          }),
        },
        {
          pos: [-1.35, 0.72, 0.35],
          geo: new THREE.SphereGeometry(0.46, 48, 48),
          mat: new THREE.MeshPhysicalMaterial({
            color: 0xf59e0b,
            metalness: 0.96,
            roughness: 0.22,
          }),
        },
        {
          pos: [1.35, 0.72, 0.35],
          geo: new THREE.IcosahedronGeometry(0.46, 2),
          mat: new THREE.MeshPhysicalMaterial({
            color: 0xe2e8f0,
            metalness: 0.0,
            roughness: 0.08,
            transmission: 0.75,
            thickness: 0.6,
            ior: 1.5,
          }),
        },
        {
          pos: [0, 0.68, -1.25],
          geo: new THREE.OctahedronGeometry(0.45, 0),
          mat: new THREE.MeshStandardMaterial({
            color: 0xf43f5e,
            metalness: 0.1,
            roughness: 0.85,
          }),
        },
      ];

      for (const s of specimens) {
        const mesh = new THREE.Mesh(s.geo, s.mat);
        mesh.position.set(...s.pos);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
      }
    } else {
      // Default: PBR roughness x metalness calibration studio + hero torus knot
      const hero = new THREE.Mesh(
        new THREE.TorusKnotGeometry(0.68, 0.22, 220, 36),
        new THREE.MeshStandardMaterial({
          color: 0x7aa2d4,
          metalness: 0.82,
          roughness: 0.2,
        })
      );
      hero.position.set(0, 1.25, 0);
      hero.castShadow = true;
      hero.receiveShadow = true;
      group.add(hero);

      // 5 calibration spheres around base showing roughness gradient
      const count = 5;
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const angle = -Math.PI * 0.35 + t * Math.PI * 0.7;
        const r = 1.85;
        const sphere = new THREE.Mesh(
          new THREE.SphereGeometry(0.24, 36, 36),
          new THREE.MeshStandardMaterial({
            color: 0xdbeafe,
            metalness: 1.0 - t * 0.85,
            roughness: 0.08 + t * 0.82,
          })
        );
        sphere.position.set(Math.sin(angle) * r, 0.24, Math.cos(angle) * r);
        sphere.castShadow = true;
        sphere.receiveShadow = true;
        group.add(sphere);
      }
    }

    this.rootGroup.add(group);
    this.prepareModel(group);
    this.setShadingMode(this.shadingMode);
  }

  private prepareModel(object: THREE.Object3D): void {
    this.originalMaterials.clear();
    let triangles = 0;

    object.traverse((node) => {
      if ((node as THREE.Mesh).isMesh) {
        const mesh = node as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.originalMaterials.set(mesh, mesh.material);

        const geom = mesh.geometry;
        if (geom) {
          if (geom.index) {
            triangles += geom.index.count / 3;
          } else if (geom.attributes.position) {
            triangles += geom.attributes.position.count / 3;
          }
        }
      }
    });

    this.triangleCount = Math.round(triangles);
  }

  private fitCameraToObject(object: THREE.Object3D, allowCustomPreset: boolean): void {
    const box = new THREE.Box3().setFromObject(object);
    if (box.isEmpty()) return;

    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    // Shift model so XZ is centered and bottom rests on y = 0
    object.position.x -= center.x;
    object.position.z -= center.z;
    object.position.y -= box.min.y;

    const newHeight = size.y;
    const maxDim = Math.max(size.x, size.y, size.z, 0.5);
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.65;

    this.defaultTarget.set(0, newHeight * 0.45, 0);
    this.defaultCameraPos.set(dist * 0.72, newHeight * 0.55 + dist * 0.35, dist * 0.92);

    if (allowCustomPreset && this.opts.cameraPosition) {
      this.defaultCameraPos.set(...this.opts.cameraPosition);
    }
    if (allowCustomPreset && this.opts.cameraTarget) {
      this.defaultTarget.set(...this.opts.cameraTarget);
    }

    this.camera.near = Math.max(0.01, maxDim * 0.005);
    this.camera.far = Math.max(200, maxDim * 80);
    this.camera.updateProjectionMatrix();
    this.resetCamera();
  }

  resetCamera(): void {
    this.camera.position.copy(this.defaultCameraPos);
    this.controls.target.copy(this.defaultTarget);
    this.controls.update();
  }

  setAutoRotate(enabled: boolean): void {
    this.controls.autoRotate = enabled;
  }

  setExposure(value: number): void {
    this.renderer.toneMappingExposure = value;
  }

  setBackdrop(theme: BackdropTheme): void {
    const cfg = BACKDROP_COLORS[theme];
    this.scene.background = new THREE.Color(cfg.bg);
    if (this.gridHelper) {
      this.scene.remove(this.gridHelper);
      this.gridHelper.geometry.dispose();
      (this.gridHelper.material as THREE.Material).dispose();
    }
    this.gridHelper = new THREE.GridHelper(12, 24, cfg.grid1, cfg.grid2);
    this.gridHelper.position.y = -0.002;
    this.scene.add(this.gridHelper);
  }

  setShadingMode(mode: ShadingMode): void {
    this.shadingMode = mode;

    this.originalMaterials.forEach((origMat, mesh) => {
      if (mode === 'normal') {
        mesh.material = this.normalMaterial;
        return;
      }
      if (mode === 'clay') {
        mesh.material = this.clayMaterial;
        return;
      }

      mesh.material = origMat;
      const mats = Array.isArray(origMat) ? origMat : [origMat];
      for (const m of mats) {
        if ('wireframe' in m) {
          (m as THREE.MeshStandardMaterial).wireframe = mode === 'wireframe';
        }
      }
    });
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(this.opts.container.clientWidth, 1);
    const height = Math.max(this.opts.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      if (!this.isVisible) return;

      const delta = Math.min(this.clock.getDelta(), 0.1);
      if (this.mixer) {
        this.mixer.update(delta);
      }
      this.controls.update();
      this.renderer.render(this.scene, this.camera);

      this.fpsFrames += 1;
      const now = performance.now();
      if (now - this.fpsLastTime >= 600) {
        this.currentFps = Math.round((this.fpsFrames * 1000) / (now - this.fpsLastTime));
        this.fpsFrames = 0;
        this.fpsLastTime = now;
        this.emitStats();
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private emitStats(): void {
    const calls = this.renderer.info?.render?.calls ?? 0;
    const renderTris = this.renderer.info?.render?.triangles ?? 0;
    this.opts.onStats?.({
      backend: this.backend,
      fps: this.currentFps,
      triangles: renderTris > 0 ? renderTris : this.triangleCount,
      calls,
      animations: this.animationCount,
    });
  }

  private clearCurrentModel(): void {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }

    this.rootGroup.traverse((node) => {
      if ((node as THREE.Mesh).isMesh) {
        const mesh = node as THREE.Mesh;
        mesh.geometry?.dispose();
        const orig = this.originalMaterials.get(mesh) ?? mesh.material;
        const mats = Array.isArray(orig) ? orig : [orig];
        for (const m of mats) {
          if (m !== this.normalMaterial && m !== this.clayMaterial) {
            m.dispose();
          }
        }
      }
    });

    this.originalMaterials.clear();
    this.rootGroup.clear();
    this.rootGroup.position.set(0, 0, 0);
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.intersectionObserver?.disconnect();
    this.clearCurrentModel();
    this.normalMaterial.dispose();
    this.clayMaterial.dispose();
    this.currentEnvTex?.dispose();
    this.pmremGenerator?.dispose();
    this.dracoLoader?.dispose();
    this.ktx2Loader?.dispose();
    this.controls?.dispose();
    this.renderer?.dispose();
  }
}
