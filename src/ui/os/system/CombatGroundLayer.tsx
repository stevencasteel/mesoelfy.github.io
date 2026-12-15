'use client';

import { useEffect, useState } from 'react';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { GameStream } from '@/engine/state/GameStream';

export const COMBAT_ATTR = 'data-meso-combat';

/**
 * COMBAT GROUND LAYER switch.
 *
 * While combat is live (OS booted, not zen, simulation running, OS alive, pilot alive) it flags
 * <html data-meso-combat="live">. globals.css keys off that flag to raise a dark scrim (~64%
 * black) over every GlassPanel BODY so entities pop over portraits and dense text; readouts marked
 * `data-combat-exempt` (pilot HP, points, upgrade rows) get holes cut in the scrim and stay fully
 * lit, and title bars / state chips sit outside the body. Pure CSS from there on: zero per-frame
 * React work. Hovering a panel's title bar or keyboard-focusing inside it lifts that panel's
 * scrim. (The ship tracks the cursor, so plain body hover would re-light exactly the panel the
 * player is fighting over.)
 */
export const CombatGroundLayer = () => {
  const bootState = useStore((s) => s.bootState);
  const isPaused = useStore((s) => s.isSimulationPaused);
  const isZenMode = useGameStore((s) => s.isZenMode);
  const isGameOver = useGameStore((s) => s.systemIntegrity <= 0);
  const [pilotDown, setPilotDown] = useState(() => GameStream.get('PLAYER_HEALTH') <= 0);

  useEffect(
    () =>
      GameStream.subscribe('PLAYER_HEALTH', (v) => {
        const down = v <= 0;
        setPilotDown((prev) => (prev === down ? prev : down));
      }),
    []
  );

  // Dead pilot: panels light back up so the IDENTITY_CORE reboot crystal is easy to find.
  const live = bootState === 'active' && !isPaused && !isZenMode && !isGameOver && !pilotDown;

  useEffect(() => {
    const root = document.documentElement;
    if (live) root.setAttribute(COMBAT_ATTR, 'live');
    else root.removeAttribute(COMBAT_ATTR);
  }, [live]);

  useEffect(() => () => document.documentElement.removeAttribute(COMBAT_ATTR), []);

  return null;
};

CombatGroundLayer.displayName = 'CombatGroundLayer';
