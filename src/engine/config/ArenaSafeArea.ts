import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { WorldFX } from '@/engine/graphics/WorldFX';
import { ENEMIES } from '@/engine/config/defs/Enemies';
import { EnemyTypes } from '@/engine/config/Identifiers';

/**
 * ARENA SAFE AREA (Round 4).
 *
 * The OS chrome draws over the arena: a ~80px header (top bar + stage band) and a ~34px footer log.
 * Anything that must be READ in a still - spawn warning rings, the Overlord's silhouette - is kept
 * inside the band between them. Pixel bands are converted to world units with the live viewport
 * (ViewportHelper), so the safe area holds at any screen size.
 */
export const HUD_HEADER_PX = 80;
export const HUD_FOOTER_PX = 34;

/** Reference capture layout (1600x900 at zoom 40 => 40 x 22.5 world units) for unmeasured screens. */
const REF_SCREEN_H = 900;
const REF_WORLD_W = 40;
const REF_WORLD_H = 22.5;

export interface ArenaSafeRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Writes the arena safe rectangle (world units, origin at the screen centre) into `out`, shrunk by
 * `inset` on every side (e.g. a warning ring's drawn radius). Zero allocation.
 */
export const getArenaSafeRect = (inset: number, out: ArenaSafeRect): ArenaSafeRect => {
  const measured = ViewportHelper.viewport.height > 2 && ViewportHelper.screenSize.height > 50;
  const vw = measured ? ViewportHelper.viewport.width : REF_WORLD_W;
  const vh = measured ? ViewportHelper.viewport.height : REF_WORLD_H;
  const unitsPerPx = measured ? vh / ViewportHelper.screenSize.height : REF_WORLD_H / REF_SCREEN_H;

  out.left = -vw * 0.5 + inset;
  out.right = vw * 0.5 - inset;
  out.top = vh * 0.5 - HUD_HEADER_PX * unitsPerPx - inset;
  out.bottom = -vh * 0.5 + HUD_FOOTER_PX * unitsPerPx + inset;

  // Degenerate (tiny) screens: collapse onto the centre line instead of inverting
  if (out.left > out.right) {
    out.left = 0;
    out.right = 0;
  }
  if (out.bottom > out.top) {
    const mid = (out.top + out.bottom) * 0.5;
    out.top = mid;
    out.bottom = mid;
  }
  return out;
};

// ---------------------------------------------------------------------------
// Overlord silhouette
// ---------------------------------------------------------------------------

/** The Overlord's 1x render scale (archetype visual scale). */
export const BOSS_BASE_SCALE = ENEMIES[EnemyTypes.BOSS_OVERLORD]?.visual.scale[0] ?? 3.2;
/**
 * Phase-3 swell (RenderSystem BOSS_PHASE3_SCALE, Round 4: 1.25x). The logic models it so framing is
 * the same with or without a renderer; a larger live scale reported by the renderer wins.
 */
export const BOSS_P3_GROW = 1.25;
/** Rate of the modelled swell (matches the renderer's exponential ease). */
export const BOSS_P3_GROW_RATE = 2.2;
/**
 * Silhouette radius per unit of steady render scale: the citadel mesh's spire tips sit at r = 1.7
 * model units; +10% for the phase-3 plate fracture spread, the outline and light hit pulses.
 */
export const BOSS_SILHOUETTE_PER_SCALE = 1.87;
/** Lethal beams leave the armour rim (outer edge of the bastion ring) at this radius per unit of scale. */
export const BOSS_RIM_PER_SCALE = 1.05;
/** Clearance kept between the Overlord's silhouette and the header band. */
export const BOSS_HEADER_MARGIN = 0.5;

/**
 * Conservative render scale of the Overlord for keep-out tests: the larger of what RenderSystem
 * published last frame (incl. hit pulses and the phase-3 swell) and the archetype scale for `phase`.
 */
export const getBossRenderScale = (phase: number): number => {
  const modelled = BOSS_BASE_SCALE * (phase >= 3 ? BOSS_P3_GROW : 1);
  if (WorldFX.bossActive === 1 && WorldFX.bossRadius > modelled) return WorldFX.bossRadius;
  return modelled;
};

/**
 * Steady render scale (without transient hit / flash pulses): the renderer's published scale divided
 * by the entity's dynamic (animation) scale, floored at the modelled scale.
 */
export const getBossSteadyScale = (modelled: number, dynamicScale: number): number => {
  if (WorldFX.bossActive !== 1 || WorldFX.bossRadius <= 1) return modelled;
  const steady = WorldFX.bossRadius / Math.max(0.25, dynamicScale);
  return steady > modelled ? steady : modelled;
};

/** Radius of the Overlord's full on-screen silhouette for a given render scale. */
export const bossSilhouetteRadius = (renderScale: number): number => renderScale * BOSS_SILHOUETTE_PER_SCALE;
