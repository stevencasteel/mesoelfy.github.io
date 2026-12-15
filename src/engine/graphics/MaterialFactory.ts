import * as THREE from 'three';
import { ShaderLib } from './ShaderLib';
import { Uniforms } from './Uniforms';

export interface ShaderMaterialDefinition {
  vertex: string;
  fragment: string;
  uniforms?: Record<string, THREE.IUniform>;
  transparent?: boolean;
  side?: THREE.Side;
  depthWrite?: boolean;
}

class MaterialFactoryController {
  private materials = new Map<string, THREE.ShaderMaterial>();

  public create(id: string, definition: ShaderMaterialDefinition) {
    if (id === 'MAT_GLITCH' || !this.materials.has(id)) {
      const existing = this.materials.get(id);
      if (existing) {
        existing.dispose();
        this.materials.delete(id);
      }

      const vertexHeader = ShaderLib.chunks.vertexHeader;
      const fragmentHeader = ShaderLib.chunks.fragmentHeader;
      const math = ShaderLib.chunks.math;
      const noise = ShaderLib.chunks.noise;
      const fullVertex = `${vertexHeader}${noise}${definition.vertex}`;
      const fullFragment = `${fragmentHeader}${math}${noise}${definition.fragment}`;
      const mat = new THREE.ShaderMaterial({
        vertexShader: fullVertex,
        fragmentShader: fullFragment,
        uniforms: {
          [Uniforms.TIME]: { value: 0 },
          ...(definition.uniforms || {})
        },
        vertexColors: true,
        side: definition.side ?? THREE.DoubleSide,
        transparent: definition.transparent ?? true,
        depthWrite: definition.depthWrite ?? true
      });
      this.materials.set(id, mat);
      return mat;
    }
    return this.materials.get(id)!;
  }

  /** Returns a previously created material (or undefined) without creating one. */
  public get(id: string): THREE.ShaderMaterial | undefined {
    return this.materials.get(id);
  }

  public updateUniforms(time: number) {
    for (const mat of this.materials.values()) {
      if (mat.uniforms[Uniforms.TIME]) {
        mat.uniforms[Uniforms.TIME].value = time;
      }
    }
  }

  public dispose(id: string) {
    const mat = this.materials.get(id);
    if (mat) {
      mat.dispose();
      this.materials.delete(id);
    }
  }

  public disposeAll() {
    for (const mat of this.materials.values()) {
      mat.dispose();
    }
    this.materials.clear();
  }
}

export const MaterialFactory = new MaterialFactoryController();
