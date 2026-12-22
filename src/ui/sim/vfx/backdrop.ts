/**
 * Shared state of the backdrop (rain + floor). The title screen writes it, the scene canvas reads
 * and eases it, so booting the OS is one continuous shot: rain fills the screen, then drains back
 * to the horizon while the floor rolls out underneath.
 */
export const backdrop = {
  /** 1 = the rain fills the screen (title), 0 = it hangs above the horizon (desktop). */
  cover: 1,
  /** Share of glyphs that are red / purple instead of the OS colour (the boot log's mood). */
  red: 0,
  purple: 0,
  /** Seconds left of the rush that follows INITIALIZE. */
  surge: 0,
};
