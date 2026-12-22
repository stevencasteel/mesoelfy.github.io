import { Volume2, VolumeX, Settings, Play, Pause } from 'lucide-react';
import { useStore } from '@/engine/state/global/useStore';
import { useRunStore } from '@/engine/run/useRunStore';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { SECTOR_SCENARIOS } from '@/engine/config/Scenarios';
import { useStreamInt } from './useStreamInt';

interface MeterProps {
  label: string;
  value: number;
  color: string;
  hint?: string;
  width?: number;
  ready?: boolean;
}

const Meter = ({ label, value, color, hint, width = 96, ready = false }: MeterProps) => (
  <div className="hud-stat" data-ready={ready ? 1 : 0}>
    <span className="hud-label">
      {label}
      {hint && <span className="hud-key">{hint}</span>}
    </span>
    <span className="hud-bar" style={{ width }}>
      <i style={{ transform: `scaleX(${value})`, background: color }} />
    </span>
  </div>
);

export const GameHud = ({ on, onDefend, onPause }: { on: boolean; onDefend: () => void; onPause: () => void }) => {
  const phase = useRunStore((s) => s.phase);
  const wave = useRunStore((s) => s.wave);
  const isZen = useGameStore((s) => s.isZenMode);
  const master = useStore((s) => s.audioSettings.master);
  const toggleMaster = useStore((s) => s.toggleMaster);
  const toggleSettings = useStore((s) => s.toggleSettings);

  const integrity = useStreamInt('SYSTEM_INTEGRITY', 100);
  const hp = useStreamInt('PLAYER_HEALTH', 20);
  const maxHp = useStreamInt('PLAYER_MAX_HEALTH', 20);
  const overdrive = useStreamInt('OVERDRIVE');
  const overdriveLive = useStreamInt('OVERDRIVE_ACTIVE') > 0;
  const dash = useStreamInt('DASH_COOLDOWN');
  const score = useStreamInt('SCORE');
  const combo = useStreamInt('COMBO', 1);

  const live = phase === 'playing' || phase === 'draft';
  const hull = maxHp ? hp / maxHp : 0;
  const charged = overdrive >= 100 || overdriveLive;

  return (
    // Mouse clicks never leave focus on a HUD button, so SPACE stays "dash"
    <header className="hud" data-on={on ? 1 : 0} onMouseDown={(e) => e.preventDefault()}>
      <div className="hud-side">
        <span className="hud-logo" role="img" aria-label="mesoelfy" />
        {live && (
          <div className="hud-stat">
            <span className="hud-label">
              Wave {wave}/{SECTOR_SCENARIOS.length}
              <span className="hud-wave-name"> · {SECTOR_SCENARIOS[Math.max(0, wave - 1)]?.label}</span>
            </span>
            <span className="hud-pips" aria-hidden="true">
              {SECTOR_SCENARIOS.map((s, i) => (
                <i key={s.id} data-on={i < wave - 1 ? 1 : 0} data-now={i === wave - 1 ? 1 : 0} />
              ))}
            </span>
          </div>
        )}
      </div>

      {live ? (
        <div className="hud-stat" style={{ gap: 6 }}>
          <span className="hud-label flex justify-between">
            <span>System integrity</span>
            <span style={{ color: 'var(--os)' }}>{integrity}%</span>
          </span>
          <span className="hud-bar" style={{ height: 10 }} role="meter" aria-label="System integrity" aria-valuenow={integrity} aria-valuemin={0} aria-valuemax={100}>
            <s style={{ transform: `scaleX(${integrity / 100})` }} />
            <i style={{ transform: `scaleX(${integrity / 100})` }} />
          </span>
        </div>
      ) : (
        <span />
      )}

      <div className="hud-side right">
        {live && (
          <>
            <Meter label="Hull" value={hull} color={hull > 0.35 ? 'var(--you)' : 'var(--danger)'} width={78} />
            <Meter label="Overdrive" hint="Q" value={overdrive / 100} color="var(--you)" width={78} ready={charged} />
            <Meter label="Dash" hint="SPACE" value={1 - Math.min(1, dash)} color="var(--you)" width={52} />
            <div className="hud-stat items-end min-w-[92px]">
              <span className="hud-label">
                {combo > 1 ? <span key={combo} className="hud-combo">Combo x{combo}</span> : 'Score'}
              </span>
              <span className="hud-value">{score.toLocaleString('en-US')}</span>
            </div>
          </>
        )}
        {/* Zen mode hides the desktop, and with it the hero that normally holds this button */}
        {isZen && (
          <button type="button" className="btn primary !min-w-0 !py-2.5 !px-5" onClick={onDefend}>
            <Play size={13} aria-hidden="true" /> Defend the system
          </button>
        )}
        <div className="flex items-center gap-1">
          {phase === 'playing' && (
            <button type="button" className="hud-icon" aria-label="Pause (Escape)" onClick={onPause}>
              <Pause size={16} />
            </button>
          )}
          <button type="button" className="hud-icon" aria-label={master ? 'Mute' : 'Unmute'} onClick={toggleMaster}>
            {master ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </button>
          <button
            type="button"
            className="hud-icon"
            aria-label="Settings"
            onClick={() => {
              AudioSystem.playSound('ui_menu_open');
              toggleSettings();
            }}
          >
            <Settings size={16} />
          </button>
        </div>
      </div>
    </header>
  );
};
