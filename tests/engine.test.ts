import { describe, expect, it } from 'vitest';
import {
  FastEventBusImpl,
  FastEventType,
  FXCode,
  getFXCode,
  getSoundCode,
  SoundCode,
} from '@/engine/signals/FastEventBus';
import { MUSIC_PLAYLIST } from '@/engine/config/assets/MusicManifest';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';

describe('FastEventBus', () => {
  it('resolves sound and FX codes from precomputed maps', () => {
    expect(getSoundCode('fx_player_fire')).toBe(SoundCode.FX_PLAYER_FIRE);
    expect(getSoundCode('nonexistent_key')).toBe(SoundCode.NONE);
    expect(getFXCode('EXPLOSION_PURPLE')).toBe(FXCode.EXPLOSION_PURPLE);
    expect(getFXCode('UNKNOWN_FX')).toBe(FXCode.NONE);
  });

  it('double-buffers events cleanly without cross-frame corruption', () => {
    const bus = new FastEventBusImpl();
    bus.playSound(SoundCode.FX_PLAYER_FIRE, 0.5);
    bus.hitStop(35);
    bus.swap();

    const received: Array<{ id: number; a1: number; a2: number }> = [];
    bus.process((id, a1, a2) => {
      received.push({ id, a1, a2 });
    });

    expect(received).toHaveLength(2);
    expect(received[0]).toMatchObject({
      id: FastEventType.PLAY_SOUND,
      a1: SoundCode.FX_PLAYER_FIRE,
    });
    expect(received[1]).toMatchObject({
      id: FastEventType.HIT_STOP,
      a1: 35,
    });

    bus.swap();
    let count = 0;
    bus.process(() => {
      count += 1;
    });
    expect(count).toBe(0);
  });
});

describe('MusicManifest CDN URLs', () => {
  it('uses clean HTTPS R2 CDN URLs with no NFD decomposed Unicode characters', () => {
    expect(MUSIC_PLAYLIST).toHaveLength(25);
    for (const url of MUSIC_PLAYLIST) {
      expect(
        url.startsWith(
          'https://assets.stevencasteel.com/v2/assets/audio/music/mesoelfy_os/'
        )
      ).toBe(true);
      expect(url).toBe(url.normalize('NFC'));
    }
  });
});

describe('Zustand Stores', () => {
  it('manages global pause and highScore state cleanly', () => {
    useStore.getState().setSimulationPaused(true);
    expect(useStore.getState().isSimulationPaused).toBe(true);
    useStore.getState().setSimulationPaused(false);

    useGameStore.getState().resetGame();
    useGameStore.getState().setScore(1500);
    expect(useGameStore.getState().highScore).toBeGreaterThanOrEqual(1500);
  });
});
