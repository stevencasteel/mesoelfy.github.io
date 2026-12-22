import { ReactNode, useEffect, useState } from 'react';
import { clsx } from 'clsx';
import { usePanelRegistry } from '@/ui/sim/hooks/usePanelRegistry';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { StreamKey } from '@/engine/state/GameStream';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { PanelId } from '@/engine/config/PanelConfig';
import { PANEL_BUFF_META } from '@/engine/systems/PanelBuffSystem';

interface WindowProps {
  id: PanelId;
  title: string;
  className?: string;
  style?: React.CSSProperties;
  children: ReactNode;
}

/**
 * A window of the OS. It is scenery, a resource (its perk works while it is online) and a thing to
 * defend, and it says exactly one of those states at a time.
 */
export const Window = ({ id, title, className, style, children }: WindowProps) => {
  const ref = usePanelRegistry(id);
  const panel = useGameStore((s) => s.panels[id]);
  const beingRepaired = useGameStore((s) => s.interactionTarget === id);
  const [hijacked, setHijacked] = useState(false);
  const [boosted, setBoosted] = useState(false);
  const [hit, setHit] = useState(false);

  const key = id.toUpperCase();
  useGameStream(`PANEL_HIJACKED_${key}` as StreamKey, (v) => setHijacked(v > 0));
  useGameStream(`PANEL_OVERCLOCK_${key}` as StreamKey, (v) => setBoosted(v > 0));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    const unsub = GameEventBus.subscribe(GameEvents.PANEL_DAMAGED, (p) => {
      // At most one jolt per half second, so a window under siege stays readable
      if (p.id !== id || performance.now() - last < 500) return;
      last = performance.now();
      setHit(true);
      timer = setTimeout(() => setHit(false), 240);
    });
    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  const health = Math.max(0, Math.min(100, panel?.health ?? 100));
  const offline = panel?.isDestroyed ?? false;
  const status = offline
    ? 'offline'
    : hijacked
      ? 'hijacked'
      : health < 35
        ? 'critical'
        : health < 70
          ? 'damaged'
          : boosted
            ? 'boosted'
            : 'ok';
  const meta = PANEL_BUFF_META[id];
  const tag = {
    offline: 'OFFLINE',
    hijacked: 'HIJACKED',
    critical: 'CRITICAL',
    damaged: 'DAMAGED',
    boosted: `BOOST: ${meta.overclockLabel}`,
    ok: `▲ ${meta.passiveTag}`,
  }[status];

  return (
    <section
      ref={ref}
      aria-label={title}
      data-window={id}
      data-status={status}
      data-repair={beingRepaired ? 1 : 0}
      data-hit={hit ? 1 : 0}
      className={clsx('win', className)}
      style={style}
    >
      <div className="win-bar">
        <span className="win-title">{title}</span>
        <span className="win-tag">{tag}</span>
      </div>
      <div className="win-meter">
        <i style={{ width: `${health}%` }} />
      </div>
      <div className="win-body">
        <div className="win-content">{children}</div>
        {offline && (
          <div className="win-notice" role="status">
            <b style={{ color: beingRepaired ? 'var(--you)' : 'var(--danger)' }}>
              {beingRepaired ? `RESTORING ${Math.floor(health)}%` : 'OFFLINE'}
            </b>
            {!beingRepaired && <span>Hold your cursor here to restore it</span>}
          </div>
        )}
        {!offline && hijacked && (
          <div className="win-notice" role="status">
            <b style={{ color: 'var(--hijack)' }}>HIJACKED</b>
            <span>Destroy the leech to take it back</span>
          </div>
        )}
      </div>
    </section>
  );
};
