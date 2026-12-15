export const PLAYER_CONFIG = {
  maxHealth: 20,       // Was 100
  // Post-hit invulnerability window (seconds). Every damage source (contact, bullets, beams)
  // is gated by it, so a burst of overlapping hits costs one hit, not five.
  hitInvulnSeconds: 1.0,
  // Grace window after a successful IDENTITY_CORE reboot.
  reviveInvulnSeconds: 1.5,
  // HP restored by a reboot (fraction of max).
  reviveHealthFraction: 0.4,
  fireRate: 0.15, 
  bulletSpeed: 45,
  bulletRadius: 0.2,
  bulletLife: 1.5,
  
  // Scoring & Progression (FASTER LEVELING)
  scoreMultiplier: 1,
  baseXpRequirement: 20, // Was 100. First level up is quick.
  xpScalingFactor: 1.2,  // Was 1.5. Curve is much flatter now.
};
