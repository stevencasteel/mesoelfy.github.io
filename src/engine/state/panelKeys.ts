import { PanelId } from '@/engine/config/PanelConfig';
import type { StreamKey } from '@/engine/state/GameStream';

interface PanelStreamKeys {
  health: StreamKey;
  dead: StreamKey;
  hijacked: StreamKey;
  overclock: StreamKey;
}

/** GameStream keys of each window, built once: they are read many times per tick. */
export const PANEL_KEYS = Object.fromEntries(
  Object.values(PanelId).map((id) => {
    const name = id.toUpperCase();
    return [
      id,
      {
        health: `PANEL_HEALTH_${name}`,
        dead: `PANEL_DEAD_${name}`,
        hijacked: `PANEL_HIJACKED_${name}`,
        overclock: `PANEL_OVERCLOCK_${name}`,
      },
    ];
  })
) as Record<PanelId, PanelStreamKeys>;
