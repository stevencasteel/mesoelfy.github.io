import { AIRegistry } from './AIRegistry';
import { EnemyTypes } from '@/engine/config/Identifiers';

// Logic Implementations
import { DrillerLogic } from './DrillerLogic';
import { KamikazeLogic } from './KamikazeLogic';
import { HunterLogic } from './HunterLogic';
import { DaemonLogic } from './DaemonLogic';
import { AegisLogic } from './AegisLogic';
import { MitosisLogic } from './MitosisLogic';
import { SplicerLogic } from './SplicerLogic';
import { LeechLogic } from './LeechLogic';
import { BossOverlordLogic } from './BossOverlordLogic';

export const registerAllBehaviors = () => {
  AIRegistry.clear(); // Ensure clean slate for HMR/Re-mounts
  
  AIRegistry.register(EnemyTypes.DRILLER, DrillerLogic);
  AIRegistry.register(EnemyTypes.KAMIKAZE, KamikazeLogic);
  AIRegistry.register(EnemyTypes.HUNTER, HunterLogic);
  AIRegistry.register(EnemyTypes.DAEMON, DaemonLogic);
  AIRegistry.register(EnemyTypes.AEGIS, AegisLogic);
  AIRegistry.register(EnemyTypes.MITOSIS, MitosisLogic);
  AIRegistry.register(EnemyTypes.MITOSIS_SHARD, MitosisLogic);
  AIRegistry.register(EnemyTypes.SPLICER, SplicerLogic);
  AIRegistry.register(EnemyTypes.LEECH, LeechLogic);
  AIRegistry.register(EnemyTypes.BOSS_OVERLORD, BossOverlordLogic);
  
  console.log('[BehaviorCatalog] AI Behaviors Registered.');
};
