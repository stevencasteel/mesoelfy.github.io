import {
  Split, Gauge, Bomb, Rocket, Orbit, Crosshair, BrickWall, Wrench, Shield, Wind, BatteryCharging, HeartPulse, LucideIcon,
} from 'lucide-react';
import type { UpgradeId } from '@/engine/run/upgrades';

export const UPGRADE_ICONS: Record<UpgradeId, LucideIcon> = {
  SPLIT: Split, RAPID: Gauge, HEAVY: Bomb, SEEKER: Rocket, WINGMAN: Orbit, SIGHT: Crosshair,
  FIREWALL: BrickWall, PATCH: Wrench, HULL: Shield, PHASE: Wind, SURGE: BatteryCharging, RESTORE: HeartPulse,
};
