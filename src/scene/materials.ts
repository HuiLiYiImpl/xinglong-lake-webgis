import * as THREE from 'three';
import type { SolarState } from '../geo/types';
import {
  applyMetricBoxUVs,
  type ArchitecturalTextureLibrary,
  type PbrTextureSet,
} from './textures';

export interface GlowEntry {
  material: THREE.MeshStandardMaterial;
  baseIntensity: number;
  kind: 'warm' | 'cool';
}

export interface MaterialRegistry {
  glows: GlowEntry[];
  glasses: THREE.MeshPhysicalMaterial[];
  iridescents: THREE.MeshPhysicalMaterial[];
  envMetals: THREE.MeshStandardMaterial[];
  updateLighting: (solar: SolarState, envMap: THREE.Texture, raytrace?: boolean) => void;
}

export function createMaterialRegistry(): MaterialRegistry {
  const glows: GlowEntry[] = [];
  const glasses: THREE.MeshPhysicalMaterial[] = [];
  const iridescents: THREE.MeshPhysicalMaterial[] = [];
  const envMetals: THREE.MeshStandardMaterial[] = [];

  return {
    glows,
    glasses,
    iridescents,
    envMetals,
    updateLighting(solar, envMap, raytrace = false) {
      const g = solar.nightGlow;
      const rtGlassBoost = raytrace ? 1.38 : 1.0;
      const rtMetalBoost = raytrace ? 1.42 : 1.0;
      const rtGlowBoost = raytrace ? 1.18 : 1.0;

      for (const gl of glasses) {
        gl.envMap = envMap;
        gl.envMapIntensity = (1.35 + (1 - g) * 0.75) * rtGlassBoost;
      }

      for (const ir of iridescents) {
        ir.envMap = envMap;
        ir.envMapIntensity = (1.25 + (1 - g) * 0.65) * rtGlassBoost;
        ir.emissiveIntensity = (0.25 + g * 1.65) * rtGlowBoost;
      }

      for (const m of envMetals) {
        m.envMap = envMap;
        m.envMapIntensity = (0.75 + (1 - g) * 0.65) * rtMetalBoost;
      }

      for (const entry of glows) {
        const dayFloor = entry.kind === 'cool' ? 0.55 : 0.34;
        const nightPeak = entry.kind === 'cool' ? 3.2 : 3.5;
        const t = Math.pow(g, 0.72);
        entry.material.emissiveIntensity =
          entry.baseIntensity * (dayFloor + (nightPeak - dayFloor) * t) * rtGlowBoost;
      }
    },
  };
}

function bindTextureSet(
  mat: THREE.MeshStandardMaterial,
  set: PbrTextureSet,
  bumpScale: number,
  tintColor?: number,
): void {
  mat.map = set.map;
  if (set.normalMap) {
    mat.normalMap = set.normalMap;
    mat.normalScale.set(0.6, 0.6);
  } else if (set.bumpMap) {
    mat.bumpMap = set.bumpMap;
    mat.bumpScale = bumpScale;
  }
  if (set.roughnessMap) {
    mat.roughnessMap = set.roughnessMap;
  }
  if (set.emissiveMap) {
    mat.emissiveMap = set.emissiveMap;
  }
  if (tintColor !== undefined) {
    mat.color.setHex(tintColor);
  }
  mat.needsUpdate = true;
}

/**
 * Generates exact 1:1 world-metric box UVs on every Forma GLB geometry and upgrades
 * materials to rich multi-map architectural PBR (albedo + bump + roughness + emissive):
 * - glass_* -> MeshPhysicalMaterial with unitized curtain-wall seam texture, Fresnel clearcoat & live sky envMap
 * - metal_iridescent_* -> MeshPhysicalMaterial with physical iridescence + faceted cassette aluminum matrix + data pixels
 * - glow_* -> Illuminated architectural office interiors / wood bookshelves / cyber server matrix
 * - All architectural metals, woods, stone, concrete & garden turf -> crisp world-scale PBR textures
 */
export function upgradeLandmarkMaterials(
  root: THREE.Object3D,
  registry: MaterialRegistry,
  envMap: THREE.Texture | null,
  texLib: ArchitecturalTextureLibrary | null,
): void {
  const upgradedMap = new Map<THREE.Material, THREE.Material>();
  const uvApplied = new WeakSet<THREE.BufferGeometry>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.frustumCulled = false;

    // Generate clean distortion-free 1:1 meter box UVs once per shared GLB BufferGeometry
    if (mesh.geometry && !uvApplied.has(mesh.geometry)) {
      applyMetricBoxUVs(mesh.geometry, 1.0);
      uvApplied.add(mesh.geometry);
    }

    const origMat = mesh.material as THREE.MeshStandardMaterial;
    if (!origMat || Array.isArray(origMat)) return;

    const name = (origMat.name || '').toLowerCase();

    if (upgradedMap.has(origMat)) {
      const cached = upgradedMap.get(origMat)!;
      mesh.material = cached;
      if (name.startsWith('glass_')) {
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.renderOrder = name.includes('bookstore') ? 12 : 11;
      } else {
        mesh.castShadow = !name.startsWith('glow_');
        mesh.receiveShadow = true;
      }
      return;
    }

    let nextMat: THREE.Material = origMat;

    if (name.startsWith('glass_')) {
      const isBookstore = name.includes('bookstore');
      const isVitrine = name.includes('vitrine');
      const isSky = name.includes('sky');

      const glassMat = new THREE.MeshPhysicalMaterial({
        name: origMat.name,
        color: isBookstore
          ? new THREE.Color(0xc4e4ec)
          : isVitrine
            ? new THREE.Color(0xd8eef8)
            : isSky
              ? new THREE.Color(0x3a6a92)
              : new THREE.Color(0x6da8c8),
        metalness: isSky ? 0.28 : 0.10,
        roughness: isVitrine ? 0.03 : isBookstore ? 0.04 : 0.06,
        transparent: true,
        opacity: isVitrine ? 0.24 : isBookstore ? 0.34 : isSky ? 0.58 : 0.44,
        ior: 1.52,
        reflectivity: 1.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        envMap,
        envMapIntensity: isSky ? 2.1 : 1.75,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      if (texLib && !isVitrine) {
        glassMat.map = texLib.glassCurtain.map;
        glassMat.bumpMap = texLib.glassCurtain.bumpMap ?? null;
        glassMat.bumpScale = isBookstore ? 0.015 : 0.03;
        glassMat.roughnessMap = texLib.glassCurtain.roughnessMap ?? null;
      }

      registry.glasses.push(glassMat);
      nextMat = glassMat;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.renderOrder = isBookstore ? 12 : 11;
    } else if (name.startsWith('metal_iridescent')) {
      const isViolet = name.includes('violet');
      const iriMat = new THREE.MeshPhysicalMaterial({
        name: origMat.name,
        color: new THREE.Color(0xffffff),
        metalness: 0.90,
        roughness: 0.42, // modulated by roughnessMap (0.14..0.32)
        iridescence: 1.0,
        iridescenceIOR: 1.48,
        iridescenceThicknessRange: isViolet ? [240, 560] : [160, 440],
        clearcoat: 0.72,
        clearcoatRoughness: 0.12,
        envMap,
        envMapIntensity: 1.55,
        emissive: new THREE.Color(0x66ccff),
        emissiveIntensity: 0.3,
      });

      if (texLib) {
        bindTextureSet(
          iriMat,
          isViolet ? texLib.iridescentViolet : texLib.iridescentBlue,
          0.075,
        );
      }

      registry.iridescents.push(iriMat);
      nextMat = iriMat;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    } else if (name.startsWith('glow_')) {
      const isCool = name.includes('cool');
      const isOffice = name.includes('ivory');
      const glowMat = new THREE.MeshStandardMaterial({
        name: origMat.name,
        color: new THREE.Color(0xffffff),
        emissive: isCool
          ? new THREE.Color(0x52d4ff)
          : isOffice
            ? new THREE.Color(0xffd288)
            : new THREE.Color(0xffc068),
        emissiveIntensity: isCool ? 0.85 : 0.45,
        roughness: 0.45,
        metalness: 0.04,
      });

      if (texLib) {
        const set = isCool
          ? texLib.glowServerCyan
          : isOffice
            ? texLib.glowOffice
            : texLib.glowBookshelf;
        bindTextureSet(glowMat, set, 0.02);
      }

      registry.glows.push({
        material: glowMat,
        baseIntensity: 1.0,
        kind: isCool ? 'cool' : 'warm',
      });
      nextMat = glowMat;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
    } else {
      const pbrMat = origMat.clone();
      if (texLib) {
        if (name.includes('titanium_zinc')) {
          pbrMat.metalness = 0.78;
          pbrMat.roughness = 0.72;
          bindTextureSet(pbrMat, texLib.titaniumZinc, 0.085, 0xf2f5f8);
          registry.envMetals.push(pbrMat);
        } else if (name.includes('pearl_white')) {
          pbrMat.metalness = 0.30;
          pbrMat.roughness = 0.68;
          bindTextureSet(pbrMat, texLib.pearlAluminum, 0.045, 0xffffff);
          registry.envMetals.push(pbrMat);
        } else if (name.includes('mullion_dark')) {
          pbrMat.metalness = 0.84;
          pbrMat.roughness = 0.65;
          bindTextureSet(pbrMat, texLib.darkMetal, 0.03, 0xffffff);
          registry.envMetals.push(pbrMat);
        } else if (name.includes('mullion_silver')) {
          pbrMat.metalness = 0.86;
          pbrMat.roughness = 0.58;
          bindTextureSet(pbrMat, texLib.silverMetal, 0.03, 0xffffff);
          registry.envMetals.push(pbrMat);
        } else if (name.includes('wood_teak')) {
          pbrMat.metalness = 0.0;
          pbrMat.roughness = 0.88;
          bindTextureSet(pbrMat, texLib.woodTeak, 0.065, 0xffffff);
        } else if (name.includes('wood_')) {
          pbrMat.metalness = 0.0;
          pbrMat.roughness = 0.82;
          bindTextureSet(pbrMat, texLib.woodCedar, 0.055, name.includes('birch') ? 0xfff0dc : 0xffffff);
        } else if (name.includes('stone_')) {
          pbrMat.metalness = 0.0;
          pbrMat.roughness = 0.90;
          bindTextureSet(pbrMat, texLib.stoneLight, 0.065, 0xffffff);
        } else if (name.includes('concrete_')) {
          pbrMat.metalness = 0.06;
          pbrMat.roughness = 0.90;
          bindTextureSet(pbrMat, texLib.concreteDark, 0.075, 0xffffff);
        } else if (name.includes('turf_')) {
          pbrMat.metalness = 0.0;
          pbrMat.roughness = 0.92;
          bindTextureSet(pbrMat, texLib.turfGarden, 0.09, 0xf2f8de);
        }
      }

      if (envMap) {
        pbrMat.envMap = envMap;
        pbrMat.envMapIntensity = name.startsWith('metal_') ? 1.15 : 0.45;
      }

      nextMat = pbrMat;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }

    upgradedMap.set(origMat, nextMat);
    mesh.material = nextMat;
  });
}
