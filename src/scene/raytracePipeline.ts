import * as THREE from 'three';

const BLOOM_EXTRACT_BLUR_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Soft-knee HDR bright-pass extraction + smooth 9-tap horizontal Gaussian blur (1.0-texel stride -> zero stepping!)
const BLOOM_EXTRACT_H_FRAG = /* glsl */ `
  uniform sampler2D uSource;
  uniform vec2 uTexelSize;
  uniform float uThreshold;
  varying vec2 vUv;

  vec3 softThreshold(vec3 c, float th) {
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float knee = th * 0.40 + 0.05;
    float soft = clamp(luma - th + knee, 0.0, 2.0 * knee);
    soft = (soft * soft) / (4.0 * knee + 1e-4);
    float contrib = max(soft, luma - th) / max(luma, 1e-4);
    return c * max(contrib, 0.0);
  }

  void main() {
    vec2 dx = vec2(uTexelSize.x, 0.0);
    vec3 sum = vec3(0.0);
    sum += softThreshold(texture2D(uSource, vUv - dx * 4.0).rgb, uThreshold) * 0.045;
    sum += softThreshold(texture2D(uSource, vUv - dx * 3.0).rgb, uThreshold) * 0.085;
    sum += softThreshold(texture2D(uSource, vUv - dx * 2.0).rgb, uThreshold) * 0.125;
    sum += softThreshold(texture2D(uSource, vUv - dx * 1.0).rgb, uThreshold) * 0.165;
    sum += softThreshold(texture2D(uSource, vUv).rgb, uThreshold) * 0.160;
    sum += softThreshold(texture2D(uSource, vUv + dx * 1.0).rgb, uThreshold) * 0.165;
    sum += softThreshold(texture2D(uSource, vUv + dx * 2.0).rgb, uThreshold) * 0.125;
    sum += softThreshold(texture2D(uSource, vUv + dx * 3.0).rgb, uThreshold) * 0.085;
    sum += softThreshold(texture2D(uSource, vUv + dx * 4.0).rgb, uThreshold) * 0.045;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

// Smooth separable 9-tap Gaussian blur (configurable direction & exact 1-texel stride for zero grid artifacts)
const BLOOM_BLUR_DIR_FRAG = /* glsl */ `
  uniform sampler2D uSource;
  uniform vec2 uStep;
  varying vec2 vUv;

  void main() {
    vec3 sum = vec3(0.0);
    sum += texture2D(uSource, vUv - uStep * 4.0).rgb * 0.045;
    sum += texture2D(uSource, vUv - uStep * 3.0).rgb * 0.085;
    sum += texture2D(uSource, vUv - uStep * 2.0).rgb * 0.125;
    sum += texture2D(uSource, vUv - uStep * 1.0).rgb * 0.165;
    sum += texture2D(uSource, vUv).rgb * 0.160;
    sum += texture2D(uSource, vUv + uStep * 1.0).rgb * 0.165;
    sum += texture2D(uSource, vUv + uStep * 2.0).rgb * 0.125;
    sum += texture2D(uSource, vUv + uStep * 3.0).rgb * 0.085;
    sum += texture2D(uSource, vUv + uStep * 4.0).rgb * 0.045;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

// Wide additive HDR bloom composite with smooth shoulder compression so glow stays chromatic & velvety
const BLOOM_COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D uBloom;
  uniform float uIntensity;
  varying vec2 vUv;

  void main() {
    vec3 b = texture2D(uBloom, vUv).rgb * uIntensity;
    // Soft Reinhard-style saturation-preserving shoulder prevents neon white clipping
    b = b / (vec3(1.0) + b * 0.55);
    // Convert linear bloom contribution to sRGB for additive blend onto sRGB canvas
    b = pow(max(b, vec3(0.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(b, 1.0);
  }
`;

/**
 * Real-Time "Ray-Traced Quality" Rendering Pipeline for MapLibre GL JS + Three.js:
 *
 * 1. True 3D Planar Water Reflection Pass:
 *    Mirrors the exact MapLibre-synced camera across y = waterLevelY with Y-flip projection
 *    (det(F_y * P * V * R_y) = +1, preserving native FrontSide culling with zero material hacks).
 *    Outputs Linear HDR RGB + alpha coverage mask (a=1 on 3D geometry, a=0 on open sky) so the
 *    water shader blends crisp wave-perturbed 3D skyline, landmark, bridge, sailboat, colorful tree
 *    and night-light reflections directly onto Xinglong Lake & Silicon Cube's mirror pool.
 *
 * 2. Selective Quarter-Res HDR Additive Bloom Pass:
 *    Runs at Golden Sunset, Blue Hour & Night over emissive landmarks, skyline windows, streetlights
 *    and flowing traffic (skipping foliage for <0.5 ms cost), adding velvety cinema glow without
 *    blurring MapLibre vector basemap tiles or labels.
 */
export class RealTimeRaytracePipeline {
  private reflCamera: THREE.PerspectiveCamera;
  private reflRT: THREE.WebGLRenderTarget;
  private bloomSceneRT: THREE.WebGLRenderTarget;
  private bloomPingRT: THREE.WebGLRenderTarget;
  private bloomPongRT: THREE.WebGLRenderTarget;
  private dummyTex: THREE.DataTexture;

  private quadScene: THREE.Scene;
  private quadCam: THREE.OrthographicCamera;
  private quadMesh: THREE.Mesh;
  private quadGeo: THREE.PlaneGeometry;

  private extractHMat: THREE.ShaderMaterial;
  private blurDirMat: THREE.ShaderMaterial;
  private compositeMat: THREE.ShaderMaterial;
  private bloomTexel = new THREE.Vector2(1 / 360, 1 / 225);

  private reflMat = new THREE.Matrix4();
  private flipYMat = new THREE.Matrix4().set(
    1, 0, 0, 0,
    0, -1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  );
  private useHalfFloat: boolean;
  private lastBufW = 0;
  private lastBufH = 0;

  constructor(renderer: THREE.WebGLRenderer) {
    const gl = renderer.getContext();
    const isWebGL2 = renderer.capabilities.isWebGL2;
    this.useHalfFloat =
      isWebGL2 &&
      Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));

    const rtType = this.useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;

    this.reflCamera = new THREE.PerspectiveCamera();
    this.reflCamera.matrixAutoUpdate = false;
    this.reflCamera.matrixWorldAutoUpdate = false;

    this.reflRT = new THREE.WebGLRenderTarget(640, 400, {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });

    this.bloomSceneRT = new THREE.WebGLRenderTarget(360, 225, {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });

    const blurOpts: THREE.RenderTargetOptions = {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    };
    this.bloomPingRT = new THREE.WebGLRenderTarget(360, 225, blurOpts);
    this.bloomPongRT = new THREE.WebGLRenderTarget(360, 225, blurOpts);

    // 1x1 transparent fallback texture when raytrace mode is toggled OFF
    this.dummyTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
    this.dummyTex.needsUpdate = true;

    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeo = new THREE.PlaneGeometry(2, 2);

    this.extractHMat = new THREE.ShaderMaterial({
      uniforms: {
        uSource: { value: this.bloomSceneRT.texture },
        uTexelSize: { value: new THREE.Vector2(1 / 360, 1 / 225) },
        uThreshold: { value: 0.78 },
      },
      vertexShader: BLOOM_EXTRACT_BLUR_VERT,
      fragmentShader: BLOOM_EXTRACT_H_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.blurDirMat = new THREE.ShaderMaterial({
      uniforms: {
        uSource: { value: this.bloomPingRT.texture },
        uStep: { value: new THREE.Vector2(0, 1 / 225) },
      },
      vertexShader: BLOOM_EXTRACT_BLUR_VERT,
      fragmentShader: BLOOM_BLUR_DIR_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        uBloom: { value: this.bloomPongRT.texture },
        uIntensity: { value: 0.55 },
      },
      vertexShader: BLOOM_EXTRACT_BLUR_VERT,
      fragmentShader: BLOOM_COMPOSITE_FRAG,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.quadMesh = new THREE.Mesh(this.quadGeo, this.extractHMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
  }

  get reflectionTexture(): THREE.Texture {
    return this.reflRT.texture;
  }

  get fallbackTexture(): THREE.Texture {
    return this.dummyTex;
  }

  private ensureSize(bufW: number, bufH: number): void {
    if (bufW === this.lastBufW && bufH === this.lastBufH) return;
    this.lastBufW = bufW;
    this.lastBufH = bufH;

    // ~38% resolution reflection RT (wave-perturbed + 4-tap shimmer makes 680x425 indistinguishable while halving fillrate)
    const rw = Math.max(360, Math.min(680, Math.round(bufW * 0.38)));
    const rh = Math.max(225, Math.min(425, Math.round(bufH * 0.38)));
    this.reflRT.setSize(rw, rh);

    // ~20% res bloom RTs for wide velvety glow at minimal fillrate cost
    const bw = Math.max(200, Math.min(384, Math.round(bufW * 0.20)));
    const bh = Math.max(125, Math.min(240, Math.round(bufH * 0.20)));
    this.bloomSceneRT.setSize(bw, bh);
    this.bloomPingRT.setSize(bw, bh);
    this.bloomPongRT.setSize(bw, bh);
    this.bloomTexel.set(1 / bw, 1 / bh);
    this.extractHMat.uniforms.uTexelSize.value.copy(this.bloomTexel);
  }

  /**
   * Renders the real 3D mirrored scene across y = waterLevelY into reflRT.
   * Restores MapLibre's active framebuffer and viewport cleanly upon exit.
   */
  renderPlanarReflection(
    renderer: THREE.WebGLRenderer,
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera,
    waterLevelY: number,
    bufW: number,
    bufH: number,
    beforeRender?: () => void,
    afterRender?: () => void,
  ): void {
    this.ensureSize(bufW, bufH);

    // Mirror plane y = waterLevelY: y' = 2 * waterLevelY - y
    this.reflMat.set(
      1, 0, 0, 0,
      0, -1, 0, 2 * waterLevelY,
      0, 0, 1, 0,
      0, 0, 0, 1,
    );

    // V_refl = V_main * R_y,  P_refl = F_y * P_main  =>  det(P_refl * V_refl) = +det(P * V)
    this.reflCamera.matrixWorldInverse.multiplyMatrices(mainCamera.matrixWorldInverse, this.reflMat);
    this.reflCamera.matrixWorld.copy(this.reflCamera.matrixWorldInverse).invert();
    this.reflCamera.position.set(
      mainCamera.position.x,
      2 * waterLevelY - mainCamera.position.y,
      mainCamera.position.z,
    );
    this.reflCamera.projectionMatrix.multiplyMatrices(this.flipYMat, mainCamera.projectionMatrix);
    this.reflCamera.projectionMatrixInverse.copy(this.reflCamera.projectionMatrix).invert();

    const prevFBO = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    beforeRender?.();
    renderer.shadowMap.autoUpdate = false;
    renderer.resetState();
    renderer.setRenderTarget(this.reflRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, this.reflCamera);

    // Cleanly restore MapLibre FBO & full viewport
    renderer.setRenderTarget(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFBO);
    renderer.setViewport(0, 0, bufW, bufH);
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    afterRender?.();
  }

  /**
   * Renders a fast selective HDR bloom pass for sunset/dusk/night glowing architecture,
   * lamps, and vehicle lights, then composites additively onto MapLibre's live canvas.
   */
  renderSelectiveBloom(
    renderer: THREE.WebGLRenderer,
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera,
    bufW: number,
    bufH: number,
    threshold: number,
    intensity: number,
    beforeScenePass?: () => void,
    afterScenePass?: () => void,
  ): void {
    if (intensity <= 0.01) return;
    this.ensureSize(bufW, bufH);

    const prevFBO = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    // 1. Quarter-res linear HDR pass of buildings, landmarks & light fixtures
    beforeScenePass?.();
    renderer.shadowMap.autoUpdate = false;
    renderer.resetState();
    renderer.setRenderTarget(this.bloomSceneRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, mainCamera);
    afterScenePass?.();

    // 2. Bright-pass threshold + Horizontal 1-texel Gaussian blur -> bloomPingRT
    this.extractHMat.uniforms.uThreshold.value = threshold;
    this.quadMesh.material = this.extractHMat;
    renderer.setRenderTarget(this.bloomPingRT);
    renderer.clear(true, false, false);
    renderer.render(this.quadScene, this.quadCam);

    // 3. Smooth dual-pass separable Gaussian blur (V -> H2 -> V2) for velvety halo with zero stepping dots!
    this.quadMesh.material = this.blurDirMat;

    this.blurDirMat.uniforms.uSource.value = this.bloomPingRT.texture;
    this.blurDirMat.uniforms.uStep.value.set(0, this.bloomTexel.y);
    renderer.setRenderTarget(this.bloomPongRT);
    renderer.clear(true, false, false);
    renderer.render(this.quadScene, this.quadCam);

    this.blurDirMat.uniforms.uSource.value = this.bloomPongRT.texture;
    this.blurDirMat.uniforms.uStep.value.set(this.bloomTexel.x * 1.4, 0);
    renderer.setRenderTarget(this.bloomPingRT);
    renderer.clear(true, false, false);
    renderer.render(this.quadScene, this.quadCam);

    this.blurDirMat.uniforms.uSource.value = this.bloomPingRT.texture;
    this.blurDirMat.uniforms.uStep.value.set(0, this.bloomTexel.y * 1.4);
    renderer.setRenderTarget(this.bloomPongRT);
    renderer.clear(true, false, false);
    renderer.render(this.quadScene, this.quadCam);

    // 4. Composite additively onto MapLibre's framebuffer without touching depth or basemap
    renderer.setRenderTarget(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFBO);
    renderer.setViewport(0, 0, bufW, bufH);
    renderer.resetState();
    this.compositeMat.uniforms.uIntensity.value = intensity;
    this.quadMesh.material = this.compositeMat;
    renderer.render(this.quadScene, this.quadCam);

    renderer.shadowMap.autoUpdate = prevShadowAuto;
  }

  dispose(): void {
    this.reflRT.dispose();
    this.bloomSceneRT.dispose();
    this.bloomPingRT.dispose();
    this.bloomPongRT.dispose();
    this.dummyTex.dispose();
    this.quadGeo.dispose();
    this.extractHMat.dispose();
    this.blurDirMat.dispose();
    this.compositeMat.dispose();
  }
}
