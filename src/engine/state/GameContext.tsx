import React, { createContext, useContext, ReactNode, useMemo } from 'react';
import { 
  IAudioService, 
  IInputService, 
  IGameEventService, 
  IEntityRegistry, 
  IEntitySpawner, 
  IGameSystem 
} from '@/engine/interfaces';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { AudioServiceImpl } from '@/engine/audio/AudioService';
import { InputSystem } from '@/engine/systems/InputSystem';
import { GameEventService } from '@/engine/signals/GameEventBus';
import { EntityRegistry } from '@/engine/ecs/EntityRegistry';
import { EntitySpawner } from '@/engine/services/EntitySpawner';

interface GameContextProps {
  audio: IAudioService;
  input: IInputService;
  events: IGameEventService;
  registry: IEntityRegistry;
  spawner: IEntitySpawner;
  getSystem: <T extends IGameSystem>(id: string) => T | null;
}

// Lazily allocated fallbacks for SSR / pre-boot access (avoids allocating 1,000 Entity objects at import time)
let _mockRegistry: EntityRegistry | null = null;
let _mockSpawner: EntitySpawner | null = null;
let _mockEvents: GameEventService | null = null;
let _mockInput: InputSystem | null = null;
let _mockAudio: AudioServiceImpl | null = null;

const getMockRegistry = () => (_mockRegistry ??= new EntityRegistry());
const getMockSpawner = () => (_mockSpawner ??= new EntitySpawner(getMockRegistry()));
const getMockEvents = () => (_mockEvents ??= new GameEventService());
const getMockInput = () => (_mockInput ??= new InputSystem());
const getMockAudio = () => (_mockAudio ??= new AudioServiceImpl());

const defaultContext: GameContextProps = {
  get audio() { return getMockAudio(); },
  get input() { return getMockInput(); },
  get events() { return getMockEvents(); },
  get registry() { return getMockRegistry(); },
  get spawner() { return getMockSpawner(); },
  getSystem: () => null
};

const GameContext = createContext<GameContextProps>(defaultContext);

export const GameProvider = ({ children }: { children: ReactNode }) => {
  // CRITICAL ARCHITECTURE FIX:
  // We use getters to proxy calls to the ServiceLocator.
  // This ensures that when the Engine restarts (ServiceLocator.reset()),
  // React components immediately interact with the NEW instances
  // without needing a full context re-mount or forceUpdate.
  
  const contextValue = useMemo(() => ({
    get audio() { 
      try { return ServiceLocator.getAudioService(); } catch { return getMockAudio(); } 
    },
    get input() { 
      try { return ServiceLocator.getInputService(); } catch { return getMockInput(); } 
    },
    get events() { 
      try { return ServiceLocator.getGameEventBus(); } catch { return getMockEvents(); } 
    },
    get registry() { 
      try { return ServiceLocator.getRegistry(); } catch { return getMockRegistry(); } 
    },
    get spawner() { 
      try { return ServiceLocator.getSpawner(); } catch { return getMockSpawner(); } 
    },
    getSystem: <T extends IGameSystem>(id: string): T | null => {
      try { return ServiceLocator.getSystem<T>(id); } catch { return null; }
    }
  }), []);

  return (
    <GameContext.Provider value={contextValue}>
      {children}
    </GameContext.Provider>
  );
};

export const useGameContext = () => useContext(GameContext);
