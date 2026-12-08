import * as THREE from 'three';
import type { SolarState } from '../geo/types';
import {
  applyMetricBoxUVs,
  applyRoofSlopeUVs,
  applySignPlaqueUVs,
  type ArchitecturalTextureLibrary,
  type PbrTextureSet,
} from './textures';

export interface GlowEntry {
  material: THREE.MeshStandardMaterial;
  baseIntensity: number;
  kind: 'warm' | 'cool' | 'interiorBounce';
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
        if (entry.kind === 'interiorBounce') {
          // Pure baked warm interior GI bounce: 0 in bright midday, warm golden wood glow at golden hour/blue hour/night!
          const t = Math.pow(g, 0.68);
          entry.material.emissiveIntensity = entry.baseIntensity * t * rtGlowBoost;
          continue;
        }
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
  const isBookstoreRoot = root.name === 'landmark_bookstore';
  const upgradedMap = new Map<THREE.Material, THREE.Material>();
  const uvApplied = new WeakSet<THREE.BufferGeometry>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.frustumCulled = false;

    const origMat = mesh.material as THREE.MeshStandardMaterial;
    if (!origMat || Array.isArray(origMat)) return;

    const name = (origMat.name || '').toLowerCase();

    // Generate clean distortion-free UVs once per shared GLB BufferGeometry
    // (Curved diamond fish-scale roofs use seam-free continuous slope UVs; sign plaques use exact 0..1 planar UVs)
    if (mesh.geometry && !uvApplied.has(mesh.geometry)) {
      if (name.includes('titanium_zinc_scale')) {
        applyRoofSlopeUVs(mesh.geometry, 1.0);
      } else if (name.includes('sign_bookstore_plaque')) {
        applySignPlaqueUVs(mesh.geometry);
      } else {
        applyMetricBoxUVs(mesh.geometry, 1.0);
      }
      uvApplied.add(mesh.geometry);
    }

    if (upgradedMap.has(origMat)) {
      const cached = upgradedMap.get(origMat)!;
      mesh.material = cached;
      if (name.startsWith('glass_')) {
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.renderOrder = name.includes('bookstore') || name.includes('skylight') ? 12 : 11;
      } else if (name.startsWith('water_mirror') || name.startsWith('water_courtyard')) {
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        if (name.startsWith('water_courtyard')) mesh.renderOrder = 11;
      } else {
        mesh.castShadow = !name.startsWith('glow_');
        mesh.receiveShadow = true;
      }
      return;
    }

    let nextMat: THREE.Material = origMat;

    if (name.startsWith('glass_')) {
      const isBookstore = name.includes('bookstore');
      const isSkylight = name.includes('skylight');
      const isVitrine = name.includes('vitrine');
      const isSky = name.includes('sky') && !isSkylight;

      const glassMat = new THREE.MeshPhysicalMaterial({
        name: origMat.name,
        color: isBookstore
          ? new THREE.Color(0xdcf4f8)
          : isSkylight
            ? new THREE.Color(0xd4eef6)
            : isVitrine
              ? new THREE.Color(0xd8eef8)
              : isSky
                ? new THREE.Color(0x3a6a92)
                : new THREE.Color(0x6da8c8),
        metalness: isSky ? 0.28 : isBookstore || isSkylight ? 0.06 : 0.10,
        roughness: isVitrine || isBookstore || isSkylight ? 0.025 : 0.06,
        transparent: true,
        opacity: isBookstore ? 0.20 : isVitrine ? 0.22 : isSkylight ? 0.28 : isSky ? 0.58 : 0.44,
        ior: 1.52,
        reflectivity: 1.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        envMap,
        envMapIntensity: isSky ? 2.1 : isBookstore || isSkylight ? 1.65 : 1.75,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      // Keep bookstore ultra-clear low-iron glazing & skylight free of office grid texture
      if (texLib && !isVitrine && !isBookstore && !isSkylight) {
        glassMat.map = texLib.glassCurtain.map;
        glassMat.bumpMap = texLib.glassCurtain.bumpMap ?? null;
        glassMat.bumpScale = 0.03;
        glassMat.roughnessMap = texLib.glassCurtain.roughnessMap ?? null;
      }

      registry.glasses.push(glassMat);
      nextMat = glassMat;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.renderOrder = isBookstore || isSkylight ? 12 : 11;
    } else if (name.startsWith('water_mirror') || name.startsWith('water_courtyard')) {
      const isCourtyard = name.startsWith('water_courtyard');
      const waterMat = new THREE.MeshPhysicalMaterial({
        name: origMat.name,
        color: isCourtyard ? new THREE.Color(0x143a44) : new THREE.Color(0x102832),
        metalness: isCourtyard ? 0.14 : 0.18,
        roughness: isCourtyard ? 0.035 : 0.05,
        ior: 1.333,
        reflectivity: 1.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        envMap,
        envMapIntensity: isCourtyard ? 2.1 : 2.15,
        transparent: isCourtyard,
        opacity: isCourtyard ? 0.84 : 1.0,
        depthWrite: !isCourtyard,
      });

      if (texLib) {
        bindTextureSet(waterMat, texLib.waterMirror, 0.02);
        waterMat.normalScale.set(isCourtyard ? 0.16 : 0.22, isCourtyard ? 0.16 : 0.22);
      }

      registry.glasses.push(waterMat);
      nextMat = waterMat;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      if (isCourtyard) mesh.renderOrder = 11;
    } else if (name.includes('sign_bookstore_plaque')) {
      const signMat = new THREE.MeshStandardMaterial({
        name: origMat.name,
        color: new THREE.Color(0xffffff),
        metalness: 0.52,
        roughness: 0.58,
        emissive: new THREE.Color(0xffdfa0),
        emissiveIntensity: 0.95,
        envMap,
        envMapIntensity: 0.85,
      });
      if (texLib) {
        bindTextureSet(signMat, texLib.bookstoreSignPlaque, 0.01);
      }
      registry.glows.push({
        material: signMat,
        baseIntensity: 1.15,
        kind: 'warm',
      });
      nextMat = signMat;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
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
      const isCove = name.includes('cove') || name.includes('strip');
      const isPendant = name.includes('pendant');
      const isUnderwater = name.includes('underwater');
      const isArtPage = name.includes('art_page');
      const isExhibit = name.includes('exhibit');
      const isSandtable = name.includes('sandtable');
      const isCool = name.includes('cool');
      const isOffice = name.includes('ivory');

      if (isCove || isPendant || isUnderwater || isArtPage) {
        const baseI = isPendant ? 1.55 : isUnderwater ? 1.38 : isArtPage ? 1.32 : 1.24;
        const coveMat = new THREE.MeshStandardMaterial({
          name: origMat.name,
          color: isArtPage ? new THREE.Color(0xfff7e6) : new THREE.Color(0xfff4da),
          emissive: isArtPage
            ? new THREE.Color(0xffd996)
            : isUnderwater
              ? new THREE.Color(0xffc96e)
              : new THREE.Color(0xffc864),
          emissiveIntensity: baseI * 0.85,
          roughness: isArtPage ? 0.48 : 0.28,
          metalness: 0.04,
          side: isArtPage ? THREE.DoubleSide : THREE.FrontSide,
        });
        registry.glows.push({
          material: coveMat,
          baseIntensity: baseI,
          kind: 'warm',
        });
        nextMat = coveMat;
      } else if (isExhibit || isSandtable) {
        const screenMat = new THREE.MeshStandardMaterial({
          name: origMat.name,
          color: new THREE.Color(0xffffff),
          emissive: isSandtable ? new THREE.Color(0x7be4ff) : new THREE.Color(0x9de6ff),
          emissiveIntensity: isSandtable ? 0.8 : 0.72,
          roughness: 0.35,
          metalness: 0.08,
        });
        if (texLib) {
          bindTextureSet(
            screenMat,
            isSandtable ? texLib.glowSandtable : texLib.glowExhibit,
            0.015,
          );
        }
        registry.glows.push({
          material: screenMat,
          baseIntensity: isSandtable ? 0.95 : 0.92,
          kind: 'cool',
        });
        nextMat = screenMat;
      } else {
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
      }
      mesh.castShadow = false;
      mesh.receiveShadow = false;
    } else {
      const pbrMat = origMat.clone();
      if (texLib) {
        if (name.includes('titanium_zinc_scale')) {
          pbrMat.metalness = 0.84;
          pbrMat.roughness = 0.72; // modulated by per-shingle roughnessMap (0.22..0.47) for water-like shimmer
          bindTextureSet(pbrMat, texLib.titaniumZincScale, 0.09, 0xf2f6fa);
          pbrMat.normalScale.set(0.95, 0.95);
          registry.envMetals.push(pbrMat);
        } else if (name.includes('titanium_zinc')) {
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
        } else if (name.includes('champagne') || name.includes('bronze')) {
          pbrMat.metalness = 0.86;
          pbrMat.roughness = 0.42;
          bindTextureSet(pbrMat, texLib.silverMetal, 0.03, 0xd8be90);
          registry.envMetals.push(pbrMat);
        } else if (name.includes('wood_teak')) {
          pbrMat.metalness = 0.0;
          pbrMat.roughness = 0.88;
          bindTextureSet(pbrMat, texLib.woodTeak, 0.065, 0xffffff);
        } else if (name.includes('wood_')) {
          pbrMat.metalness = 0.0;
          pbrMat.roughness = 0.82;
          bindTextureSet(pbrMat, texLib.woodCedar, 0.055, name.includes('birch') ? 0xfff0dc : 0xffffff);
          // Zero-PointLight warm interior architectural GI bounce for bookstore wood ceilings, shelves & amphitheater steps at night!
          if (isBookstoreRoot) {
            pbrMat.emissive.setHex(name.includes('birch') ? 0xc8823c : 0xa8642a);
            pbrMat.emissiveIntensity = 0.0;
            registry.glows.push({
              material: pbrMat,
              baseIntensity: name.includes('birch') ? 0.92 : 0.72,
              kind: 'interiorBounce',
            });
          }
        } else if (name.startsWith('book_') || name.startsWith('fabric_')) {
          pbrMat.metalness = 0.0;
          pbrMat.roughness = 0.82;
          if (isBookstoreRoot) {
            pbrMat.emissive.copy(pbrMat.color).multiplyScalar(0.55);
            pbrMat.emissiveIntensity = 0.0;
            registry.glows.push({
              material: pbrMat,
              baseIntensity: 0.68,
              kind: 'interiorBounce',
            });
          }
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
