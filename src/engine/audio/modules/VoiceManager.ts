import { AudioContextManager } from './AudioContextManager';
import { SoundBank } from './SoundBank';
import { AudioMixer } from './AudioMixer';
import { AudioChannel } from './AudioChannel';
import { AudioKey } from '@/engine/config/AssetKeys';
import { AUDIO_MANIFEST } from '@/engine/config/assets/AudioManifest';
import { SYS_LIMITS } from '@/engine/config/constants/SystemConstants';
import { MUSIC_PLAYLIST } from '@/engine/config/assets/MusicManifest';

class MusicDeck {
  public element: HTMLAudioElement | null = null;
  public source: MediaElementAudioSourceNode | null = null;
  public gain: GainNode | null = null;
  public stopTimer: ReturnType<typeof setTimeout> | null = null;
  private outputNode: AudioNode | null = null;
  private ctx: AudioContext | null = null;

  public init(ctx: AudioContext, output: AudioNode) {
    this.ctx = ctx;
    this.outputNode = output;

    if (!this.element && typeof window !== 'undefined' && typeof Audio !== 'undefined') {
        this.element = new Audio();
        this.element.crossOrigin = 'anonymous';
        this.element.preload = 'auto';
        this.element.loop = false;
    }

    if (!this.element) return;

    if (!this.gain) {
        this.gain = ctx.createGain();
        this.gain.gain.value = 0; 
        this.gain.connect(output);
    }

    if (!this.source) {
        try {
            this.source = ctx.createMediaElementSource(this.element);
            this.source.connect(this.gain);
        } catch (e) {
            console.warn("[MusicDeck] Failed to create MediaElementSource:", e);
        }
    }
  }

  public load(url: string) {
    if (this.element) {
        // Must set crossOrigin BEFORE src so Cloudflare R2 CORS audio works with createMediaElementSource
        this.element.crossOrigin = 'anonymous';
        this.element.src = url;
        this.element.load();
    }
  }

  public play() {
    this.cancelStop();
    if (this.ctx && this.outputNode) {
        this.init(this.ctx, this.outputNode);
    }
    if (this.element) {
        this.element.play().catch(e => {
            console.warn("[MusicDeck] Play blocked or failed:", e);
        });
    }
  }

  public pause(): boolean {
    if (this.element && !this.element.paused && !this.element.ended) {
        this.element.pause();
        return true;
    }
    return false;
  }

  public resume() {
    if (this.element && this.element.src && this.element.paused && !this.element.ended) {
        this.element.play().catch(e => {
            console.warn("[MusicDeck] Resume blocked or failed:", e);
        });
    }
  }

  public stop() {
    this.cancelStop();
    if (this.element) {
        this.element.pause();
        this.element.currentTime = 0;
    }
  }

  public cancelStop() {
    if (this.stopTimer) {
        clearTimeout(this.stopTimer);
        this.stopTimer = null;
    }
  }

  public fadeTo(value: number, duration: number, ctx: AudioContext) {
    if (!this.gain) return;
    const now = ctx.currentTime;
    try {
        this.gain.gain.cancelScheduledValues(now);
        this.gain.gain.setValueAtTime(this.gain.gain.value, now);
        this.gain.gain.linearRampToValueAtTime(value, now + duration);
    } catch {
        this.gain.gain.value = value;
    }
  }
}

export class VoiceManager {
  private currentAmbienceNode: AudioBufferSourceNode | null = null;
  private currentAmbienceGain: GainNode | null = null; 
  private currentAmbienceKey: string | null = null;

  // --- CHANNEL POOLING ---
  private channelPool: AudioChannel[] = [];
  private activeChannels: Set<AudioChannel> = new Set();

  // --- MUSIC SYSTEM ---
  private deckA = new MusicDeck();
  private deckB = new MusicDeck();
  private activeDeck: 'A' | 'B' | null = null;
  private pausedDecks: Set<MusicDeck> = new Set();
  
  private playlist: string[] = [...MUSIC_PLAYLIST];
  private deck: number[] = [];
  private currentIndex = 0;
  private isShuffled = false;
  private isMusicInit = false;

  // --- ERROR RETRY GUARD ---
  private errorRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private consecutiveErrors = 0;
  private readonly MAX_CONSECUTIVE_ERRORS = 5;

  constructor(
    private ctxManager: AudioContextManager,
    private bank: SoundBank,
    private mixer: AudioMixer
  ) {
    this.deck = this.playlist.map((_, i) => i);
  }

  private getActiveDeck(): MusicDeck | null {
    if (this.activeDeck === 'A') return this.deckA;
    if (this.activeDeck === 'B') return this.deckB;
    return null;
  }

  private clearErrorRetryTimer() {
    if (this.errorRetryTimer !== null) {
        clearTimeout(this.errorRetryTimer);
        this.errorRetryTimer = null;
    }
  }

  private getChannel(ctx: AudioContext): AudioChannel | null {
      // 1. Try to recycle an idle channel
      if (this.channelPool.length > 0) {
          const channel = this.channelPool.pop()!;
          this.activeChannels.add(channel);
          return channel;
      }
      
      // 2. Expand pool if under limit
      if (this.activeChannels.size < SYS_LIMITS.MAX_POLYPHONY) {
          const channel = new AudioChannel(ctx, this.mixer.sfxGain!, (c) => {
              if (this.activeChannels.delete(c)) {
                  this.channelPool.push(c);
              }
          });
          this.activeChannels.add(channel);
          return channel;
      }
      
      // 3. Max polyphony reached, drop sound
      return null;
  }

  // --- SFX LOGIC ---
  public playSFX(key: AudioKey, pan: number = 0, pitchRate: number = 1.0) {
    const ctx = this.ctxManager.ctx;
    const buffer = this.bank.get(key);
    const recipe = AUDIO_MANIFEST[key];
    
    if (!ctx || !this.mixer.sfxGain || !buffer || !recipe) return;

    const channel = this.getChannel(ctx);
    if (!channel) return; // Polyphony limit hit

    channel.play(ctx, buffer, recipe.volume, pan, recipe.pitchVariance || 0, pitchRate);
  }

  // --- AMBIENCE LOGIC ---
  public playAmbience(key: AudioKey) {
    const ctx = this.ctxManager.ctx;
    if (!ctx || !this.mixer.ambienceGain) return;
    if (this.currentAmbienceKey === key && this.currentAmbienceNode) return;

    if (this.currentAmbienceNode && this.currentAmbienceGain) {
        const oldGain = this.currentAmbienceGain;
        const oldNode = this.currentAmbienceNode;
        oldNode.onended = () => {
            oldNode.onended = null;
            try { oldNode.disconnect(); } catch {}
            try { oldGain.disconnect(); } catch {}
        };
        try {
            oldGain.gain.cancelScheduledValues(ctx.currentTime);
            oldGain.gain.setValueAtTime(oldGain.gain.value, ctx.currentTime);
            oldGain.gain.linearRampToValueAtTime(0, ctx.currentTime + 1.0);
            oldNode.stop(ctx.currentTime + 1.1);
        } catch {
            oldNode.onended = null;
            try { oldNode.disconnect(); } catch {}
            try { oldGain.disconnect(); } catch {}
        }
    }

    const buffer = this.bank.get(key);
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer; 
    source.loop = true;
    const fadeGain = ctx.createGain();
    fadeGain.gain.setValueAtTime(0, ctx.currentTime);
    fadeGain.gain.linearRampToValueAtTime(1.0, ctx.currentTime + 2.0); 
    source.connect(fadeGain); 
    fadeGain.connect(this.mixer.ambienceGain); 
    source.start();
    this.currentAmbienceNode = source; 
    this.currentAmbienceGain = fadeGain; 
    this.currentAmbienceKey = key;
  }

  // --- MUSIC SYSTEM ---
  public startMusic() {
    const ctx = this.ctxManager.ctx;
    if (!ctx || !this.mixer.musicGain) return;

    if (!this.isMusicInit) {
        this.deckA.init(ctx, this.mixer.musicGain);
        this.deckB.init(ctx, this.mixer.musicGain);
        
        const attachListener = (deck: MusicDeck) => {
            if (deck.element) {
                deck.element.addEventListener('playing', () => {
                    this.consecutiveErrors = 0;
                });
                deck.element.addEventListener('ended', () => {
                    if (this.getActiveDeck() === deck) {
                        this.advanceTrack(true);
                    }
                });
                deck.element.addEventListener('error', () => {
                    if (this.getActiveDeck() !== deck) return;
                    this.consecutiveErrors++;
                    if (this.consecutiveErrors >= this.MAX_CONSECUTIVE_ERRORS) {
                        console.warn(
                            `[VoiceManager] Music playback halted after ${this.MAX_CONSECUTIVE_ERRORS} consecutive failures.`
                        );
                        this.clearErrorRetryTimer();
                        return;
                    }
                    this.clearErrorRetryTimer();
                    this.errorRetryTimer = setTimeout(() => {
                        this.errorRetryTimer = null;
                        this.advanceTrack(true);
                    }, 1000);
                });
            }
        };
        
        attachListener(this.deckA);
        attachListener(this.deckB);
        
        this.isMusicInit = true;
        this.consecutiveErrors = 0;
        this.playTrack(0);
    }
  }

  public nextTrack() {
    this.consecutiveErrors = 0;
    this.advanceTrack(false);
  }

  public pauseMusic() {
    this.clearErrorRetryTimer();
    if (this.deckA.pause()) this.pausedDecks.add(this.deckA);
    if (this.deckB.pause()) this.pausedDecks.add(this.deckB);
  }

  public resumeMusic() {
    for (const deck of this.pausedDecks) {
        deck.resume();
    }
    this.pausedDecks.clear();
  }

  private advanceTrack(auto: boolean) {
    this.currentIndex++;

    if (this.currentIndex >= this.deck.length) {
        this.shuffleDeckRange(0, this.deck.length);
        this.currentIndex = 0;
        if (this.deck[0] === this.deck[this.deck.length - 1]) {
             [this.deck[0], this.deck[1]] = [this.deck[1], this.deck[0]];
        }
    } 
    else if (!auto && !this.isShuffled) {
        this.isShuffled = true;
        this.shuffleDeckRange(this.currentIndex, this.deck.length);
    }

    this.playTrack(this.currentIndex);
  }

  private shuffleDeckRange(start: number, end: number) {
    for (let i = end - 1; i > start; i--) {
        const j = Math.floor(Math.random() * (i - start + 1)) + start;
        [this.deck[i], this.deck[j]] = [this.deck[j], this.deck[i]];
    }
  }

  private playTrack(deckIndex: number) {
    const ctx = this.ctxManager.ctx;
    if (!ctx || this.deck.length === 0 || deckIndex >= this.deck.length) return;

    this.clearErrorRetryTimer();
    this.pausedDecks.clear();

    const realIndex = this.deck[deckIndex];
    const nextUrl = this.playlist[realIndex];

    const nextDeck = this.activeDeck === 'A' ? this.deckB : this.deckA;
    const currentDeck = this.activeDeck === 'A' ? this.deckA : this.deckB;

    nextDeck.load(nextUrl);
    nextDeck.play();
    
    const FADE_TIME = 2.0; 
    nextDeck.fadeTo(1.0, FADE_TIME, ctx);
    
    if (this.activeDeck) {
        currentDeck.cancelStop();
        currentDeck.fadeTo(0.0, FADE_TIME, ctx);
        currentDeck.stopTimer = setTimeout(() => {
            currentDeck.stop();
        }, FADE_TIME * 1000);
    }

    this.activeDeck = this.activeDeck === 'A' ? 'B' : 'A';
  }

  public stopAll() {
    this.clearErrorRetryTimer();
    this.pausedDecks.clear();
    this.deckA.stop();
    this.deckB.stop();
    
    if (this.currentAmbienceNode) { 
        const oldNode = this.currentAmbienceNode;
        const oldGain = this.currentAmbienceGain;
        oldNode.onended = null;
        try { oldNode.stop(); } catch {}
        try { oldNode.disconnect(); } catch {}
        try { oldGain?.disconnect(); } catch {}
        this.currentAmbienceNode = null; 
        this.currentAmbienceGain = null;
        this.currentAmbienceKey = null; 
    }
    
    // Stop and release all active channels
    const channelsToStop = Array.from(this.activeChannels);
    for (const channel of channelsToStop) {
        channel.stop();
    }
  }
}
