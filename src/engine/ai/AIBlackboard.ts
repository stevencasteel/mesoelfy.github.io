export interface AIBlackboard {
  chargeProgress?: number;
  shieldHP?: number;
  lastFireTime?: number;
  wasHit?: boolean;
  driftX?: number;
  driftY?: number;
  drillTarget?: { 
      x: number; 
      y: number; 
      angle: number; 
      panelId: string;
  };
  spawnOriginX?: number;
  spawnOriginY?: number;
  spinVel?: number;
  roamTargetX?: number;
  roamTargetY?: number;
  chargingProjectileId?: number; // New field for Hunter charge
  treeState?: Record<string, number>;
  tetheredIds?: number[];
  tetherSourceId?: number;
  lockedAngle?: number;
  beamHitDone?: boolean;
  hijackedPanelId?: string;
  bossPhase?: number;
  bossPatternIndex?: number;
  bossDashTargetX?: number;
  bossDashTargetY?: number;
  bossPhase2EscortsSpawned?: boolean;
  preventSplit?: boolean;
  stunTimer?: number;
  weavePhase?: number;
  /** Current flight heading (rad) for turn-rate-limited pursuers (kamikaze). */
  heading?: number;
}
