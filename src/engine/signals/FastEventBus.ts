import { IFastEventService } from '@/engine/interfaces';
import { SYS_LIMITS } from '@/engine/config/constants/SystemConstants';
import { AudioKey, VFXKey } from '@/engine/config/AssetKeys';

export const FLOAT_SCALAR = 100;
const EVENT_STRIDE = 5;

export enum FastEventType { 
  NONE = 0, 
  PLAY_SOUND = 1, 
  SPAWN_FX = 2, 
  CAM_SHAKE = 3, 
  HIT_STOP = 4, 
  DUCK_MUSIC = 5,
  ENTITY_FLASH = 6
}

export enum SoundCode {
  NONE = 0,
  FX_PLAYER_FIRE = 1,
  FX_IMPACT_LIGHT = 2,
  FX_IMPACT_HEAVY = 3,
  FX_ENEMY_FIRE = 4,
  UI_CLICK = 5,
  UI_HOVER = 6,
  LOOP_DRILL = 7,
  FX_REBOOT_SUCCESS = 8,
  FX_LEVEL_UP = 9,
  LOOP_HEAL = 10,
  LOOP_WARNING = 11,
  FX_TELEPORT = 12,
  FX_EXHAUST_SIZZLE = 13,
  FX_PLAYER_DEATH = 14,
  FX_KILL_CHIME = 15,
  FX_DASH_BLINK = 16,
  FX_SHIELD_SHATTER = 17,
  FX_RAILGUN_CHARGE = 18,
  FX_RAILGUN_FIRE = 19,
  FX_LEECH_HIJACK = 20,
  FX_OVERDRIVE_ACTIVATE = 21,
  FX_BOSS_PHASE = 22,
  FX_SCENARIO_ALERT = 23
}

export enum FXCode {
  NONE = 0,
  EXPLOSION_PURPLE = 1,
  EXPLOSION_YELLOW = 2,
  EXPLOSION_RED = 3,
  IMPACT_WHITE = 4,
  IMPACT_RED = 5,
  DRILL_SPARKS = 6,
  HUNTER_RECOIL = 7,
  CLASH_YELLOW = 8,
  EXPLOSION_PURPLE_DIR = 9,
  EXPLOSION_YELLOW_DIR = 10,
  EXPLOSION_RED_DIR = 11,
  REBOOT_HEAL = 12,
  PURGE_BLAST = 13,
  ENGINE_FLARE = 14,
  EXPLOSION_CYAN = 15,
  EXPLOSION_MAGENTA = 16,
  EXPLOSION_CHARTREUSE = 17,
  DASH_BURST = 18,
  EMP_SHATTER = 19
}

export const SOUND_LOOKUP: Record<SoundCode, AudioKey | null> = {
  [SoundCode.NONE]: null,
  [SoundCode.FX_PLAYER_FIRE]: 'fx_player_fire',
  [SoundCode.FX_IMPACT_LIGHT]: 'fx_impact_light',
  [SoundCode.FX_IMPACT_HEAVY]: 'fx_impact_heavy',
  [SoundCode.FX_ENEMY_FIRE]: 'fx_enemy_fire',
  [SoundCode.UI_CLICK]: 'ui_click',
  [SoundCode.UI_HOVER]: 'ui_hover',
  [SoundCode.LOOP_DRILL]: 'loop_drill',
  [SoundCode.FX_REBOOT_SUCCESS]: 'fx_reboot_success',
  [SoundCode.FX_LEVEL_UP]: 'fx_level_up',
  [SoundCode.LOOP_HEAL]: 'loop_heal',
  [SoundCode.LOOP_WARNING]: 'loop_warning',
  [SoundCode.FX_TELEPORT]: 'fx_teleport',
  [SoundCode.FX_EXHAUST_SIZZLE]: 'fx_exhaust_sizzle',
  [SoundCode.FX_PLAYER_DEATH]: 'fx_player_death',
  [SoundCode.FX_KILL_CHIME]: 'fx_kill_chime',
  [SoundCode.FX_DASH_BLINK]: 'fx_dash_blink',
  [SoundCode.FX_SHIELD_SHATTER]: 'fx_shield_shatter',
  [SoundCode.FX_RAILGUN_CHARGE]: 'fx_railgun_charge',
  [SoundCode.FX_RAILGUN_FIRE]: 'fx_railgun_fire',
  [SoundCode.FX_LEECH_HIJACK]: 'fx_leech_hijack',
  [SoundCode.FX_OVERDRIVE_ACTIVATE]: 'fx_overdrive_activate',
  [SoundCode.FX_BOSS_PHASE]: 'fx_boss_phase',
  [SoundCode.FX_SCENARIO_ALERT]: 'fx_scenario_alert'
};

export const FX_LOOKUP: Record<FXCode, VFXKey | null> = {
  [FXCode.NONE]: null,
  [FXCode.EXPLOSION_PURPLE]: 'EXPLOSION_PURPLE',
  [FXCode.EXPLOSION_YELLOW]: 'EXPLOSION_YELLOW',
  [FXCode.EXPLOSION_RED]: 'EXPLOSION_RED',
  [FXCode.IMPACT_WHITE]: 'IMPACT_WHITE',
  [FXCode.IMPACT_RED]: 'IMPACT_RED',
  [FXCode.DRILL_SPARKS]: 'DRILL_SPARKS',
  [FXCode.HUNTER_RECOIL]: 'HUNTER_RECOIL',
  [FXCode.CLASH_YELLOW]: 'CLASH_YELLOW',
  [FXCode.EXPLOSION_PURPLE_DIR]: 'EXPLOSION_PURPLE_DIR',
  [FXCode.EXPLOSION_YELLOW_DIR]: 'EXPLOSION_YELLOW_DIR',
  [FXCode.EXPLOSION_RED_DIR]: 'EXPLOSION_RED_DIR',
  [FXCode.REBOOT_HEAL]: 'REBOOT_HEAL',
  [FXCode.PURGE_BLAST]: 'PURGE_BLAST',
  [FXCode.ENGINE_FLARE]: 'ENGINE_FLARE',
  [FXCode.EXPLOSION_CYAN]: 'EXPLOSION_CYAN',
  [FXCode.EXPLOSION_MAGENTA]: 'EXPLOSION_MAGENTA',
  [FXCode.EXPLOSION_CHARTREUSE]: 'EXPLOSION_CHARTREUSE',
  [FXCode.DASH_BURST]: 'DASH_BURST',
  [FXCode.EMP_SHATTER]: 'EMP_SHATTER'
};

const SOUND_CODE_BY_KEY = new Map<string, SoundCode>();
for (const [code, val] of Object.entries(SOUND_LOOKUP)) {
    if (val) SOUND_CODE_BY_KEY.set(val, Number(code) as SoundCode);
}

const FX_CODE_BY_KEY = new Map<string, FXCode>();
for (const [code, val] of Object.entries(FX_LOOKUP)) {
    if (val) FX_CODE_BY_KEY.set(val, Number(code) as FXCode);
}

export const getSoundCode = (key: string): SoundCode => {
    return SOUND_CODE_BY_KEY.get(key) ?? SoundCode.NONE;
};

export const getFXCode = (key: string): FXCode => {
    return FX_CODE_BY_KEY.get(key) ?? FXCode.NONE;
};

export class FastEventBusImpl implements IFastEventService {
  // DOUBLE BUFFERING
  private bufferA = new Int32Array(SYS_LIMITS.EVENT_BUFFER_SIZE);
  private bufferB = new Int32Array(SYS_LIMITS.EVENT_BUFFER_SIZE);
  
  // Pointers
  private writeBuffer = this.bufferA;
  private readBuffer = this.bufferB;
  
  private writeCursor = 0;
  private readCursor = 0;

  private emitRaw(eventId: number, a1: number = 0, a2: number = 0, a3: number = 0, a4: number = 0) {
    if (this.writeCursor + EVENT_STRIDE >= SYS_LIMITS.EVENT_BUFFER_SIZE) return; 
    
    // Write to the active write buffer
    this.writeBuffer[this.writeCursor++] = eventId;
    this.writeBuffer[this.writeCursor++] = a1; 
    this.writeBuffer[this.writeCursor++] = a2;
    this.writeBuffer[this.writeCursor++] = a3; 
    this.writeBuffer[this.writeCursor++] = a4;
  }

  public swap() {
    // 1. Lock in the write count as the read count for this frame
    this.readCursor = this.writeCursor;
    
    // 2. Flip buffers
    const temp = this.readBuffer;
    this.readBuffer = this.writeBuffer;
    this.writeBuffer = temp;
    
    // 3. Reset the new write buffer for the next batch of events
    this.writeCursor = 0;
  }

  public spawnFX(code: FXCode, x: number, y: number, angle: number = 0) {
    this.emitRaw(FastEventType.SPAWN_FX, code, Math.round(x * FLOAT_SCALAR), Math.round(y * FLOAT_SCALAR), Math.round(angle * FLOAT_SCALAR));
  }
  public playSound(code: SoundCode, pan: number = 0, pitchRate: number = 1.0) {
    this.emitRaw(FastEventType.PLAY_SOUND, code, Math.round(pan * FLOAT_SCALAR), Math.round(pitchRate * FLOAT_SCALAR));
  }
  public camShake(amount: number) {
    this.emitRaw(FastEventType.CAM_SHAKE, Math.round(amount * FLOAT_SCALAR));
  }
  public hitStop(ms: number) { this.emitRaw(FastEventType.HIT_STOP, ms); }
  public duckMusic(intensity: number, duration: number) {
    this.emitRaw(FastEventType.DUCK_MUSIC, Math.round(intensity * FLOAT_SCALAR), Math.round(duration * FLOAT_SCALAR));
  }
  public flashEntity(id: number) {
    this.emitRaw(FastEventType.ENTITY_FLASH, id);
  }
  
  // Debug / Telemetry only
  public getCursor(): number { return this.readCursor; }
  
  public clear() { 
    this.writeCursor = 0;
    this.readCursor = 0;
  }
  
  public process(callback: (id: number, a1: number, a2: number, a3: number, a4: number) => void) {
      // Iterate the locked read buffer
      for(let i=0; i<this.readCursor; i+=EVENT_STRIDE) {
          callback(
              this.readBuffer[i], 
              this.readBuffer[i+1], 
              this.readBuffer[i+2], 
              this.readBuffer[i+3], 
              this.readBuffer[i+4]
          );
      }
  }
}
