import { ReactNode, useEffect, useState } from 'react';
import { clsx } from 'clsx';
import { useRunStore } from '@/engine/run/useRunStore';
import { AlertTriangle, Power } from 'lucide-react';
import { usePanelRegistry } from '@/ui/sim/hooks/usePanelRegistry';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { StreamKey } from '@/engine/state/GameStream';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { PanelId } from '@/engine/config/PanelConfig';
import { PANEL_BUFF_META } from '@/engine/systems/PanelBuffSystem';

const HAZARD = 'SYSTEM BREACH // CRITICAL FAILURE // REBOOT REQUIRED // '.repeat(3);

/**
 * A downed window: red hazard tape until you hold the cursor on it. Then the tape runs purple and the
 * window fills from the bottom up, so progress can be read with a ship parked on top of it.
 */
const Breach = ({ health, repairing }: { health: number; repairing: boolean }) => (
  <div className="breach" data-repair={repairing ? 1 : 0} role="status">
    <div className="breach-tape" aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => (
        <p key={i}>{HAZARD}</p>
      ))}
    </div>
    <div className="breach-fill" style={{ transform: `translateY(${100 - health}%)` }} />
    {!repairing && (
      <div className="breach-call">
        <AlertTriangle size={40} strokeWidth={1.8} aria-hidden="true" />
        <b>HOLD TO REBOOT</b>
      </div>
    )}
  </div>
);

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
  const [restored, setRestored] = useState(false);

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

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = GameEventBus.subscribe(GameEvents.PANEL_RESTORED, (p) => {
      if (p.id !== id) return;
      setRestored(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setRestored(false), 1100);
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
        : health < 75
          ? 'damaged'
          : boosted
            ? 'boosted'
            : 'ok';
  const live = useRunStore((s) => s.phase === 'playing' || s.phase === 'draft');
  const meta = PANEL_BUFF_META[id];
  const repairing = beingRepaired && health < 100;
  const tag = repairing ? `${offline ? 'REBOOTING' : 'REPAIRING'} ${Math.floor(health)}%` : {
    offline: 'OFFLINE',
    hijacked: 'HIJACKED',
    critical: 'CRITICAL',
    damaged: 'DAMAGED',
    boosted: `BOOST: ${meta.overclockLabel}`,
    // Perks only mean something while there is a fight
    ok: live ? `▲ ${meta.passiveTag}` : 'ONLINE',
  }[status];

  return (
    // The section is what the engine measures, so it never moves; .win-in does all the acting.
    <section
      ref={ref}
      aria-label={title}
      data-window={id}
      data-status={status}
      data-repair={repairing ? 1 : 0}
      data-hit={hit ? 1 : 0}
      data-restored={restored ? 1 : 0}
      className={clsx('win', className)}
      style={style}
    >
      <div className="win-in">
        <div className="win-bar">
          <span className="win-title">{title}</span>
          <span className="win-tag">{tag}</span>
        </div>
        <div className="win-meter">
          <i style={{ transform: `scaleX(${health / 100})` }} />
        </div>
        <div className="win-body">
          <div className="win-content">{children}</div>
          {offline && <Breach health={health} repairing={repairing} />}
          {!offline && hijacked && (
            <div className="win-notice hijack" role="status">
              <b>HIJACKED</b>
              <span>Kill the leech to take it back</span>
            </div>
          )}
          {restored && (
            <div className="win-restored" role="status">
              <Power size={26} strokeWidth={2.5} aria-hidden="true" />
              <span><b>SYSTEM</b><small>RESTORED</small></span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
