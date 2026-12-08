import * as THREE from 'three';
import type { SolarState } from '../geo/types';

/**
 * Generates a lightweight live procedural Sky+Sun PMREM environment texture so
 * MeshPhysicalMaterial curtain walls and the iridescent Silicon Cube reflect
 * the real current Chengdu sky gradient, golden sunset, or indigo night sky.
 */
export class ProceduralSkyEnv {
  private pmrem: THREE.PMREMGenerator;
  private skyScene: THREE.Scene;
  private skyMat: THREE.ShaderMaterial;
  private currentRT: THREE.WebGLRenderTarget | null = null;
  private lastHours = -999;

  constructor(renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.skyScene = new THREE.Scene();
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: new THREE.Color(0.24, 0.54, 0.88) },
        uHorizon: { value: new THREE.Color(0.76, 0.88, 0.97) },
        uGround: { value: new THREE.Color(0.18, 0.34, 0.34) },
        uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.5).normalize() },
        uSunColor: { value: new THREE.Color(1.0, 0.95, 0.85) },
        uSunBoost: { value: 2.2 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunBoost;
        varying vec3 vDir;

        float envHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float envNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(envHash(i), envHash(i + vec2(1.0, 0.0)), u.x),
            mix(envHash(i + vec2(0.0, 1.0)), envHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col;
          if (h >= 0.0) {
            float t = pow(clamp(h, 0.0, 1.0), 0.52);
            col = mix(uHorizon, uZenith, t);
            // Soft procedural cloud wisps for realistic glass curtain-wall & window reflections
            if (h > 0.04) {
              vec2 cp = d.xz / (h + 0.18) * 1.15;
              float n = envNoise(cp) * 0.65 + envNoise(cp * 2.25 + vec2(4.7, 9.1)) * 0.35;
              float wisp = smoothstep(0.52, 0.86, n) * smoothstep(0.04, 0.22, h) * (1.0 - smoothstep(0.68, 0.98, h) * 0.45);
              vec3 cloudTint = mix(uHorizon * 1.16, uSunColor * 1.12, 0.35);
              col = mix(col, cloudTint, wisp * clamp(uSunBoost * 0.22, 0.04, 0.38));
            }
          } else {
            float t = pow(clamp(-h, 0.0, 1.0), 0.45);
            col = mix(uHorizon * 0.85, uGround, t);
          }

          // Mie solar halo + crisp specular sun disc for curtain-wall glints
          float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
          float halo = pow(sunDot, 12.0) * 0.35 + pow(sunDot, 96.0) * 1.1;
          float disc = smoothstep(0.9965, 0.9992, sunDot) * 3.8;
          col += uSunColor * (halo + disc) * uSunBoost;

          // Subtle architectural skyline bounce band along horizon for rich glass reflections
          float band = exp(-abs(h - 0.03) * 18.0);
          col = mix(col, uHorizon * 1.08, band * 0.28);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const dome = new THREE.Mesh(new THREE.SphereGeometry(20, 32, 20), this.skyMat);
    this.skyScene.add(dome);
  }

  update(solar: SolarState, force = false): THREE.Texture {
    if (!force && this.currentRT && Math.abs(solar.hours - this.lastHours) < 0.08) {
      return this.currentRT.texture;
    }
    this.lastHours = solar.hours;

    this.skyMat.uniforms.uZenith.value.setRGB(...solar.skyZenith);
    this.skyMat.uniforms.uHorizon.value.setRGB(...solar.skyHorizon);
    // Lower hemisphere carries subtle emerald lake bounce for realistic glass underside reflection
    this.skyMat.uniforms.uGround.value.setRGB(
      solar.waterShallow[0] * 0.75 + solar.skyGround[0] * 0.25,
      solar.waterShallow[1] * 0.75 + solar.skyGround[1] * 0.25,
      solar.waterShallow[2] * 0.75 + solar.skyGround[2] * 0.25,
    );
    this.skyMat.uniforms.uSunDir.value.set(...solar.sunDir).normalize();
    this.skyMat.uniforms.uSunColor.value.setRGB(...solar.sunColor);
    this.skyMat.uniforms.uSunBoost.value = Math.max(0.25, solar.sunIntensity * 0.9);

    const prev = this.currentRT;
    this.currentRT = this.pmrem.fromScene(this.skyScene, 0.02);
    if (prev) prev.dispose();
    return this.currentRT.texture;
  }

  dispose(): void {
    this.currentRT?.dispose();
    this.pmrem.dispose();
    this.skyMat.dispose();
  }
}
