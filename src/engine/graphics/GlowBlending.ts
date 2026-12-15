import * as THREE from 'three';

/**
 * Premultiplied-safe additive "glow" blending.
 *
 * The R3F game canvas is a transparent overlay that the browser composites
 * (premultiplied alpha) over the DOM dashboard. Stock `THREE.AdditiveBlending`
 * uses `blendFunc(SRC_ALPHA, ONE)` for BOTH colour and alpha, so the canvas ends
 * up with rgb = c·a but alpha = a². Those pixels are invalid premultiplied
 * colour (rgb > alpha) and software compositors (SwiftShader / headless capture)
 * clamp rgb down to alpha — soft glows collapse into dark maroon smears and only
 * the alpha≈1 filaments survive.
 *
 * GLOW blending keeps the additive colour accumulation but accumulates alpha
 * linearly (src.a + dst.a). Because shader colour is clamped to [0,1] before
 * blending, rgb <= alpha is guaranteed, so glows render at full luminance on
 * every compositor (GPU or software) and still stack additively on black.
 */
export const GLOW_BLENDING = {
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.SrcAlphaFactor,
  blendDst: THREE.OneFactor,
  blendEquationAlpha: THREE.AddEquation,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneFactor,
} as const;

/** Mutates a material in place to use premultiplied-safe additive glow blending. */
export const applyGlowBlending = <T extends THREE.Material>(mat: T): T => {
  mat.blending = GLOW_BLENDING.blending;
  mat.blendEquation = GLOW_BLENDING.blendEquation;
  mat.blendSrc = GLOW_BLENDING.blendSrc;
  mat.blendDst = GLOW_BLENDING.blendDst;
  mat.blendEquationAlpha = GLOW_BLENDING.blendEquationAlpha;
  mat.blendSrcAlpha = GLOW_BLENDING.blendSrcAlpha;
  mat.blendDstAlpha = GLOW_BLENDING.blendDstAlpha;
  mat.transparent = true;
  mat.depthWrite = false;
  mat.needsUpdate = true;
  return mat;
};
