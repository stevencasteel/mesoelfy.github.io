import { chunk_noise } from './glsl/noise';
import { chunk_math } from './glsl/math';

export const ShaderLib = {
  chunks: {
    noise: chunk_noise,
    math: chunk_math,
    
    vertexHeader: `
      #ifndef USE_INSTANCING_COLOR
      attribute vec3 instanceColor;
      #endif
      attribute vec3 barycentric;
      attribute float spawnProgress;
      
      varying vec3 vColor;
      varying vec3 vBarycentric;
      varying vec2 vUv;
      varying vec3 vPos;
      varying float vSpawn;
      
      uniform float uTime;
    `,

    fragmentHeader: `
      varying vec3 vColor;
      varying vec3 vBarycentric;
      varying vec2 vUv;
      varying vec3 vPos;
      varying float vSpawn;
      
      uniform float uTime;
    `,
  },

  presets: {
    enemy: {
      vertex: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          vBarycentric = barycentric;
          vUv = uv;
          vPos = position;
          vSpawn = spawnProgress;
          #ifdef USE_INSTANCING
            vColor = instanceColor;
            vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
            vNormal = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal);
          #else
            vColor = vec3(1.0);
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            vNormal = normalize(normalMatrix * normal);
          #endif
          vViewDir = normalize(-mvPosition.xyz);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragment: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          float noise = snoise(vPos * 3.0 + vec3(0.0, uTime * 0.5, 0.0)) * 0.5 + 0.5;
          float threshold = (1.0 - vSpawn) * 1.4 - 0.2;
          if (noise < threshold) discard;
          float burn = smoothstep(threshold, threshold + 0.1, noise);
          float edgeIntensity = 1.0 - burn;

          // Round 3 NEON VECTOR LOOK (Geometry Wars): near-black faceted fill, bright glowing
          // edge tubes in the archetype hue with a white-hot centre line, hue-tinted fresnel rim.
          float intensity = max(max(vColor.r, vColor.g), vColor.b);
          // Hit flash arrives as an over-bright instance colour in the body's OWN hue (RenderSystem):
          // the facets fill with that hue and the edges go hot for ~0.2s, so a struck target reads in
          // a still frame and still keeps its colour (Round 4: no pure-white silhouettes)
          float isFlash = smoothstep(1.05, 2.6, intensity);
          vec3 hue = clamp(vColor / max(intensity, 0.001), 0.0, 1.0);

          float tube = 1.0 - edgeFactor(vBarycentric, 3.2);   // soft wide edge glow
          float line = 1.0 - edgeFactor(vBarycentric, 1.35);  // crisp edge line
          float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 2.0);
          float facet = 0.55 + 0.45 * abs(dot(normalize(vNormal), vec3(0.32, 0.55, 0.77)));

          vec3 fill = hue * (0.07 + 0.08 * facet) + hue * fresnel * 0.42;
          vec3 edgeCol = mix(hue, vec3(1.0), 0.45 * line);
          vec3 finalColor = mix(fill, hue * 0.95, pow(tube, 1.6) * 0.85);
          finalColor = mix(finalColor, edgeCol, line);
          vec3 flashFill = mix(hue, vec3(1.0), 0.16) * (0.95 + 0.25 * facet);
          finalColor = mix(finalColor, flashFill, isFlash * 0.7);
          finalColor = mix(finalColor, mix(hue, vec3(1.0), 0.55), isFlash * line * 0.7);
          // Spawn materialisation edge burns in the enemy's own hue (cyan-white is reserved for the player)
          vec3 burnColor = mix(hue, vec3(1.0), 0.55) * 3.2;
          finalColor += burnColor * edgeIntensity;
          gl_FragColor = vec4(finalColor, 1.0);
        }
      `
    },

    enemy_shield: {
      vertex: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          vBarycentric = barycentric;
          vUv = uv;
          vPos = position;
          vSpawn = spawnProgress;
          #ifdef USE_INSTANCING
            vColor = instanceColor;
            vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
            vNormal = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal);
          #else
            vColor = vec3(0.24, 0.42, 1.0);
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            vNormal = normalize(normalMatrix * normal);
          #endif
          vViewDir = normalize(-mvPosition.xyz);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragment: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          float noise = snoise(vPos * 3.0 + vec3(0.0, uTime * 0.6, 0.0)) * 0.5 + 0.5;
          float threshold = (1.0 - vSpawn) * 1.4 - 0.2;
          if (noise < threshold) discard;
          float burn = smoothstep(threshold, threshold + 0.1, noise);
          float edgeIntensity = 1.0 - burn;

          // Hit flash arrives as an over-bright instance colour (RenderEffect flash)
          float intensity = max(max(vColor.r, vColor.g), vColor.b);
          float isFlash = smoothstep(1.05, 2.6, intensity);

          // Neon vector bulwark: dark cobalt-black fill, bright cobalt edge tubes, scanning band
          float tube = 1.0 - edgeFactor(vBarycentric, 3.2);
          float line = 1.0 - edgeFactor(vBarycentric, 1.35);
          float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 2.2);
          float scan = sin(vPos.y * 22.0 - uTime * 8.0) * 0.5 + 0.5;
          float scanBand = smoothstep(0.75, 1.0, scan);
          float pulse = 0.78 + 0.22 * sin(uTime * 5.0);

          // Cobalt bulwark identity (cyan / white-cyan is reserved for the player ship)
          vec3 cobaltHot = vec3(0.30, 0.50, 1.0);
          vec3 fill = vec3(0.012, 0.03, 0.12) + cobaltHot * fresnel * 0.45 * pulse + cobaltHot * scanBand * 0.12;
          vec3 finalColor = mix(fill, cobaltHot * 0.9, pow(tube, 1.6) * 0.85);
          finalColor = mix(finalColor, mix(cobaltHot, vec3(0.92, 0.95, 1.0), 0.45), line);
          // Hit flash: cobalt fill + hot edges (own hue, never a white silhouette)
          finalColor = mix(finalColor, mix(cobaltHot, vec3(1.0), 0.25), isFlash * 0.7);
          finalColor += vec3(0.80, 0.88, 1.0) * 3.0 * edgeIntensity;
          gl_FragColor = vec4(finalColor, 1.0);
        }
      `
    },

    boss_core: {
      vertex: `
        attribute vec4 aShard;
        uniform float uPhase3;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying float vShardSeed;
        varying float vShell;
        void main() {
          vBarycentric = barycentric;
          vUv = uv;
          vPos = position;
          vSpawn = spawnProgress;

          // Phase 3 SYSTEM_MELTDOWN: armour shell fractures into drifting jittering plates,
          // reactor core swells and throbs. aShard = (plate centroid xyz, plate seed 0..1)
          vec3 p = position;
          float shardR = length(aShard.xyz);
          float shell = step(0.74, shardR);
          vShell = shell;
          vShardSeed = aShard.w;
          vec3 sdir = shardR > 0.001 ? aShard.xyz / shardR : vec3(0.0);
          float breathe = 0.5 + 0.5 * sin(uTime * 4.0 + aShard.w * 6.2831);
          p += sdir * shell * uPhase3 * (0.11 + 0.17 * aShard.w + 0.07 * breathe);
          float jit = uPhase3 * shell * 0.024;
          p += jit * vec3(
            sin(uTime * 53.0 + aShard.w * 91.0),
            cos(uTime * 47.0 + aShard.w * 37.0),
            sin(uTime * 61.0 + aShard.w * 13.0)
          );
          float coreMask = 1.0 - step(0.70, length(position));
          p *= 1.0 + coreMask * uPhase3 * (0.12 + 0.07 * sin(uTime * 9.0));

          #ifdef USE_INSTANCING
            vColor = instanceColor;
            vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
            vNormal = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal);
          #else
            vColor = vec3(1.0, 0.17, 0.12);
            vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
            vNormal = normalize(normalMatrix * normal);
          #endif
          vViewDir = normalize(-mvPosition.xyz);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragment: `
        uniform float uPhase3;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying float vShardSeed;
        varying float vShell;
        void main() {
          float dissolveNoise = snoise(vPos * 2.5 + vec3(0.0, uTime * 0.5, 0.0)) * 0.5 + 0.5;
          float threshold = (1.0 - vSpawn) * 1.4 - 0.2;
          if (dissolveNoise < threshold) discard;
          float burn = smoothstep(threshold, threshold + 0.12, dissolveNoise);
          float edgeIntensity = 1.0 - burn;

          // Hit flash arrives as an over-bright instance colour in the boss's OWN hue (RenderSystem).
          // Round 4: under sustained fire the hull must stay obsidian + crimson neon (never a pale
          // porcelain silhouette): a hit only makes the neon edges + rim flare hotter (crimson ->
          // orange-red) and the reactor surge.
          float intensity = max(max(vColor.r, vColor.g), vColor.b);
          float isFlash = smoothstep(1.4, 2.8, intensity);
          float pulse = 0.76 + 0.24 * sin(uTime * 6.5);
          float meltPulse = 0.5 + 0.5 * sin(uTime * 15.0);
          float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 2.2);

          float r = length(vPos);
          float outerMask = smoothstep(0.70, 0.80, r);
          float facing = abs(dot(normalize(vNormal), normalize(vViewDir)));

          // --- INNER REACTOR CORE: molten (crimson -> orange -> white-hot), never gold ---
          float veinA = abs(snoise(vPos * 2.8 + vec3(uTime * 0.28, -uTime * 0.36, uTime * 0.18)));
          float veinB = abs(snoise(vPos * 5.6 - vec3(uTime * 0.42, uTime * 0.24, 0.0)));
          float crack = 1.0 - smoothstep(0.02, 0.16, min(veinA, veinB * 1.25));

          float coreWire = edgeFactor(vBarycentric, 1.45);
          float coreWireGlow = pow(1.0 - coreWire, 0.48);

          // (mixed, not summed: additive stacking clipped the molten orange into yellow)
          vec3 crimsonCore = vec3(0.46, 0.02, 0.03);
          vec3 molten = vec3(1.0, 0.3, 0.06);
          vec3 whiteHot = vec3(1.0, 0.82, 0.74);
          float innerHot = 1.0 - smoothstep(0.30, 0.66, r);

          vec3 coreResult = mix(crimsonCore, molten * 0.9, coreWireGlow * 0.55);
          coreResult = mix(coreResult, molten, clamp(crack * pulse * 1.2, 0.0, 1.0));
          coreResult = mix(coreResult, vec3(1.0, 0.12, 0.1), fresnel * 0.6 * pulse);
          // white-hot heart where the reactor faces the camera (the core surface sits at r ~0.6)
          coreResult = mix(coreResult, whiteHot, clamp(pow(facing, 5.0) * (0.55 + 0.3 * pulse) + pow(innerHot, 2.0) * 0.4, 0.0, 0.85));
          // Phase 3: white-hot throbbing reactor laced with molten orange-red fissures
          vec3 meltCore = mix(vec3(1.0, 0.36, 0.08), vec3(1.0, 0.93, 0.86), pow(facing, 7.0));
          meltCore = mix(meltCore, vec3(1.0, 0.26, 0.04), crack * 0.85);
          meltCore *= 0.82 + 0.3 * meltPulse;
          coreResult = mix(coreResult, meltCore, uPhase3);
          coreResult = mix(coreResult, coreResult * 1.25 + vec3(0.1, 0.0, 0.0), isFlash);

          // --- OUTER ARMOUR: obsidian plates + CRIMSON NEON edge tubes (-> molten orange in phase 3) ---
          // Colour grammar: the boss is obsidian / crimson / molten, never purple, magenta or gold.
          // The spire tips fade towards obsidian so the hull never reads as an aim line.
          float outerWire = edgeFactor(vBarycentric, 1.5);
          float edgeTube = pow(1.0 - edgeFactor(vBarycentric, 2.2), 1.6);
          float edgeLine = 1.0 - edgeFactor(vBarycentric, 1.1);
          float spire = smoothstep(1.34, 1.72, r);

          vec3 obsidianArmor = vec3(0.028, 0.016, 0.02);
          vec3 metallicSheen = vec3(0.26, 0.03, 0.04) * (0.15 + fresnel * 1.1);
          vec3 crimsonNeon = vec3(1.0, 0.06, 0.12) * (1.35 - 0.7 * spire);
          vec3 neonEdge = mix(crimsonNeon, vec3(1.0, 0.40, 0.06) * (1.15 + 0.25 * meltPulse), uPhase3);
          // hit: the neon flares hotter in its own hue (crimson -> orange-red), never white
          vec3 armorEdgeCol = mix(neonEdge, vec3(1.0, 0.2, 0.12) * 1.6, isFlash * 0.85);
          vec3 lineCol = mix(armorEdgeCol, vec3(1.0, 0.72, 0.66), 0.35 * (1.0 - spire));

          // Molten fracture veins burning through the plates in phase 3
          float fracture = 1.0 - smoothstep(0.0, 0.075, abs(snoise(vPos * 3.6 + vec3(vShardSeed * 7.0, 0.0, uTime * 0.35))));
          vec3 lava = mix(vec3(1.0, 0.26, 0.03), vec3(1.0, 0.6, 0.42), fracture * meltPulse);

          vec3 armorBody = obsidianArmor + metallicSheen * (1.0 - uPhase3 * 0.5) + vec3(0.12, 0.01, 0.02) * isFlash;
          armorBody = mix(armorBody, vec3(0.16, 0.035, 0.01), uPhase3 * 0.7);
          // (mixed in, not added: additive stacking clipped the veins into yellow)
          armorBody = mix(armorBody, lava, clamp(fracture * uPhase3 * (0.85 + 0.15 * meltPulse), 0.0, 1.0));
          vec3 armorResult = mix(armorBody, armorEdgeCol * 0.7, edgeTube * 0.6);
          armorResult = mix(armorResult, lineCol, edgeLine);
          armorResult += armorEdgeCol * (1.0 - outerWire) * 0.18;
          // Hit: hot crimson-orange rim light sweeps the silhouette
          armorResult += vec3(1.0, 0.22, 0.1) * fresnel * (0.25 + isFlash * 0.9);

          vec3 finalColor = mix(coreResult, armorResult, outerMask);
          finalColor += vec3(1.0, 0.42, 0.22) * 4.0 * edgeIntensity;
          gl_FragColor = vec4(finalColor, 1.0);
        }
      `
    },

    snifferIndicator: {
      vertex: `
        void main() {
          vPos = position;
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragment: `
        uniform vec3 uColor;
        uniform float uLevel;
        void main() {
          float angle = atan(vPos.y, vPos.x) + 0.55;
          float PI = 3.14159265359;
          int q = int(mod(floor(angle / (PI / 2.0) + 0.5), 4.0));
          bool active = false;
          if (uLevel >= 1.0 && q == 2) active = true;
          if (uLevel >= 2.0 && q == 0) active = true;
          if (uLevel >= 3.0 && q == 3) active = true;
          if (uLevel >= 4.0 && q == 1) active = true;
          if (!active) discard;
          float dist = length(vPos);
          float mask = smoothstep(0.4, 0.65, dist);
          float pulse = 0.8 + 0.2 * sin(uTime * 10.0);
          gl_FragColor = vec4(uColor * pulse * 2.0, mask);
        }
      `
    },

    particle: {
      vertex: `
        attribute float shapeID;
        varying float vShape;
        varying float vLife;
        varying vec2 vWorldXY;
        void main() {
          vUv = uv;
          vColor = instanceColor;
          // Integer part = shape id, fractional part = remaining life fraction
          vShape = floor(shapeID + 0.0005);
          vLife = clamp(shapeID - vShape, 0.0, 1.0);
          vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldXY = world.xy;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragment: `
        // uPlayer = (x, y, active): additive blooms / flares are capped within ~60px of the ship so
        // no glow ever covers the player identity (Round 4)
        uniform vec3 uPlayer;
        varying float vShape;
        varying float vLife;
        varying vec2 vWorldXY;
        void main() {
          vec2 d = (vUv - 0.5) * 2.0;
          float alpha = 0.0;
          vec3 finalColor = vColor;
          float nearShip = uPlayer.z * (1.0 - smoothstep(0.85, 1.9, length(vWorldXY - uPlayer.xy)));
          if (vShape < 0.5) {
            // Soft additive glow dot
            float r = length(d);
            float core = 1.0 - smoothstep(0.0, 0.42, r);
            float glow = exp(-r * r * 3.0) * (1.0 - smoothstep(0.8, 1.0, r));
            alpha = clamp(core * 0.9 + glow * 0.7, 0.0, 1.0) * (0.55 + 0.45 * vLife);
            finalColor = mix(vColor, vec3(1.0), core * (0.25 + 0.45 * vLife));
          } else if (vShape < 1.5) {
            // Velocity spark: tail (x=0) -> head (x=1), tinted by its source colour
            float T = clamp(vUv.x, 0.0, 1.0);
            float distY = abs(d.y);
            float headTaper = 1.0 - smoothstep(0.80, 1.0, T);
            float tailTaper = pow(T, 0.6);
            float halfWidth = max(0.08, tailTaper * (0.30 + 0.70 * headTaper));
            float body = 1.0 - smoothstep(halfWidth * 0.45, halfWidth, distY);
            float tailFade = smoothstep(0.0, 0.25, T);
            alpha = body * tailFade * (0.40 + 0.60 * vLife);
            float hotHead = smoothstep(0.6, 0.95, T) * (1.0 - smoothstep(0.0, halfWidth * 0.5, distY));
            finalColor = mix(vColor, vec3(1.0), hotHead * 0.4 * vLife);
          } else if (vShape < 2.5) {
            // DEBRIS SPARK LINE (Round 3: debris is never a solid triangle): a thin desaturated
            // streak with a slightly hotter head, aligned with its flight (ParticleActor)
            float T = clamp(vUv.x, 0.0, 1.0);
            float ay = abs(d.y);
            float taper = smoothstep(0.0, 0.35, T) * (1.0 - smoothstep(0.88, 1.0, T));
            float body = 1.0 - smoothstep(0.30, 0.75, ay);
            alpha = body * taper * (0.30 + 0.55 * vLife);
            float grey = dot(vColor, vec3(0.299, 0.587, 0.114));
            vec3 ash = mix(vec3(grey), vColor, 0.38);
            finalColor = mix(ash, vec3(1.0), smoothstep(0.7, 1.0, T) * 0.35 * vLife);
          } else if (vShape < 3.5) {
            // Ember: small round cooling spark dot that flickers as it fades
            float r = length(d);
            float body = 1.0 - smoothstep(0.22, 0.5, r);
            float flicker = 0.6 + 0.4 * step(0.5, fract(vLife * 11.0));
            alpha = body * flicker * (0.3 + 0.6 * vLife);
            finalColor = mix(vColor, vec3(1.0), (1.0 - smoothstep(0.0, 0.2, r)) * 0.35 * vLife);
          } else {
            // Muzzle flare: white-hot core + long spike along the shot (x) + short cross spike
            float ax = abs(d.x);
            float ay = abs(d.y);
            float core = exp(-dot(d, d) * 16.0);
            float spikeLong = exp(-ay * ay * 140.0) * pow(max(0.0, 1.0 - ax), 1.6);
            float spikeShort = exp(-ax * ax * 160.0) * pow(max(0.0, 1.0 - ay * 1.7), 1.6);
            float petal = exp(-(ax * ax * 6.0 + ay * ay * 26.0)) * 0.55;
            alpha = clamp(core * 1.3 + spikeLong + spikeShort * 0.8 + petal, 0.0, 1.0) * (0.35 + 0.65 * vLife);
            finalColor = mix(vColor, vec3(1.0), clamp(core * 1.4 + (spikeLong + spikeShort) * 0.45, 0.0, 1.0));
          }
          // Bloom cap around the ship: soft dots / flares fade hard, sparks thin out, whites lose heat
          float capStrength = vShape < 0.5 || vShape > 3.5 ? 0.88 : 0.55;
          alpha *= 1.0 - nearShip * capStrength;
          finalColor = mix(finalColor, vColor, nearShip * 0.6);
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(finalColor, alpha);
        }
      `
    },

    // Player-faction projectiles: billboarded quads that ignore per-shot hue and always
    // render in the reserved player identity (white-cyan core + #00F0FF glow).
    // Round 3 "what can hurt me?": EVERY player-side shot is an elongated cyan needle aligned
    // with its velocity (RenderSystem aims projectile instances along their Motion vector):
    // spitter / sniffer bolts AND the purge / nova / daemon shots that used to be round orbs.
    // Round orbs belong to hostile bullets only.
    player_bolt: {
      vertex: `
        void main() {
          vUv = uv;
          vSpawn = spawnProgress;
          #ifdef USE_INSTANCING
            vColor = instanceColor;
            vec3 c0 = instanceMatrix[0].xyz;
            vec3 c1 = instanceMatrix[1].xyz;
            vec3 center = instanceMatrix[3].xyz;
          #else
            vColor = vec3(1.0);
            vec3 c0 = vec3(0.3, 0.0, 0.0);
            vec3 c1 = vec3(0.0, 1.05, 0.0);
            vec3 center = vec3(0.0);
          #endif
          float sx = max(0.001, length(c0));
          float sy = max(0.001, length(c1));
          vec2 dir = length(c1.xy) > 0.0001 ? normalize(c1.xy) : vec2(0.0, 1.0);
          vec2 perp = vec2(-dir.y, dir.x);
          float L;
          float W;
          if (sy / sx > 1.6) {
            // spitter / sniffer bolts
            L = sy * 3.1;
            W = sx * 2.5;
          } else {
            // heavy shots (purge / nova / daemon): longer, slightly thicker needles
            float s = max(sx, sy);
            L = 2.3 + s * 1.3;
            W = 0.62 + s * 0.26;
          }
          vec2 offset = perp * (position.x * W) + dir * ((position.y - 0.28) * L);
          vPos = vec3(offset, 0.0);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(center + vec3(offset, 0.0), 1.0);
        }
      `,
      fragment: `
        void main() {
          float intensity = max(max(vColor.r, vColor.g), vColor.b);
          float flash = smoothstep(1.0, 3.0, intensity);
          vec3 glowCol = vec3(0.0, 0.94, 1.0);   // #00F0FF
          float y = vUv.y;                       // 0 = trail end, 1 = nose
          float ax = abs(vUv.x - 0.5) * 2.0;
          float headZone = smoothstep(0.50, 0.68, y);
          float nose = 1.0 - smoothstep(0.86, 1.0, y);
          float trailFade = pow(clamp(y / 0.68, 0.0, 1.0), 1.7);
          float halfCore = mix(0.10, 0.30, headZone);
          float halfGlow = mix(0.30, 0.9, headZone);
          float core = 1.0 - smoothstep(halfCore * 0.55, halfCore, ax);
          float glow = exp(-pow(ax / halfGlow, 2.0) * 2.0);
          float shape = nose * mix(trailFade, 1.0, headZone);
          float shimmer = 0.9 + 0.1 * sin(y * 40.0 - uTime * 50.0);
          float alpha = clamp(core * 1.15 + glow * 0.9 * shimmer, 0.0, 1.0) * shape;
          vec3 col = mix(glowCol, vec3(1.0), clamp(core * 1.35, 0.0, 1.0));
          col = mix(col, vec3(1.0), flash);
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `
    },

    // Every hostile projectile (enemy + boss) shares ONE visual language regardless of
    // per-shot colour: ROUND hot white core + saturated hot-pink rim + dark outline band, and
    // (Round 3) a short tapered tail trailing opposite its velocity so the flight direction reads
    // in a still frame. RenderSystem aims the instance along the Motion vector (column 1) and
    // packs the speed into the instance Z scale (column 2 length; the quad is flat, so it has no
    // geometric effect). uSolid = 1 adds an armoured outer shell ring for indestructible orbs.
    hostile_orb: {
      vertex: `
        uniform float uQuadScale;
        varying float vSeed;
        varying vec2 vLocal;
        varying float vTail;
        void main() {
          vUv = uv;
          vSpawn = spawnProgress;
          #ifdef USE_INSTANCING
            vColor = instanceColor;
            vec3 center = instanceMatrix[3].xyz;
            float s = max(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
            vec2 dir = length(instanceMatrix[1].xy) > 1e-4 ? normalize(instanceMatrix[1].xy) : vec2(0.0, 1.0);
            float speed = length(instanceMatrix[2].xyz);
          #else
            vColor = vec3(1.0);
            vec3 center = vec3(0.0);
            float s = 0.6;
            vec2 dir = vec2(0.0, 1.0);
            float speed = 8.0;
          #endif
          vSeed = fract(center.x * 0.31 + center.y * 0.17);
          float R = s * uQuadScale * 0.5;              // orb quad half-size (world units)
          // Tail length in orb radii: grows with speed, absent for (nearly) static orbs
          float tail = speed > 1.5 ? clamp(0.7 + speed * 0.085, 1.0, 2.0) : 0.0;
          vTail = tail;
          vec2 perp = vec2(-dir.y, dir.x);
          float across = position.x * 2.0;               // -1..1 (orb radii)
          float along = mix(-1.0 - tail, 1.0, position.y + 0.5);
          vLocal = vec2(across, along);
          vec3 world = center + vec3((perp * across + dir * along) * R, 0.0);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
        }
      `,
      fragment: `
        uniform vec3 uRimColor;
        uniform float uSolid;
        uniform float uHollow;
        varying float vSeed;
        varying vec2 vLocal;
        varying float vTail;
        void main() {
          vec2 d = vLocal;
          float r = length(d);
          float intensity = max(max(vColor.r, vColor.g), vColor.b);
          float flash = smoothstep(1.0, 3.0, intensity);
          float pulse = 0.9 + 0.1 * sin(uTime * 16.0 + vSeed * 30.0);
          vec3 rimCol = uRimColor;

          vec3 premul;
          float alpha;
          if (uHollow > 0.5) {
            // DESTRUCTIBLE (NieR "shoot it" orb): HOLLOW hot-pink ring + white centre dot, dark
            // keylines either side of the ring so the hole reads on bright portraits / text
            float ringD = abs(r - 0.52);
            float ring = 1.0 - smoothstep(0.07, 0.1, ringD);
            float ringHot = 1.0 - smoothstep(0.0, 0.045, ringD);
            float keyOut = smoothstep(0.58, 0.62, r) * (1.0 - smoothstep(0.69, 0.74, r));
            float keyIn = smoothstep(0.3, 0.34, r) * (1.0 - smoothstep(0.4, 0.44, r));
            float dotA = 1.0 - smoothstep(0.12, 0.16, r);
            float dotKey = smoothstep(0.14, 0.17, r) * (1.0 - smoothstep(0.21, 0.25, r));
            float hole = (1.0 - smoothstep(0.4, 0.44, r)) * smoothstep(0.2, 0.25, r) * 0.08;
            float halo = pow(1.0 - smoothstep(0.66, 1.0, r), 2.0) * smoothstep(0.6, 0.7, r) * 0.42 * pulse;
            vec3 ringCol = mix(rimCol, vec3(1.0, 0.86, 0.95), ringHot * 0.45 + flash * 0.5);
            float key = max(keyOut * 0.85, max(keyIn * 0.6, dotKey * 0.7)) * (1.0 - ring) * (1.0 - dotA);
            premul = ringCol * ring + vec3(1.0) * dotA + rimCol * (hole + halo) + vec3(0.04, 0.0, 0.03) * key;
            alpha = clamp(ring + dotA + hole + halo + key, 0.0, 1.0);
          } else if (uSolid > 0.5) {
            // INDESTRUCTIBLE: SOLID magenta orb (filled, radial heat), heavy dark rim, armoured
            // outer shell ring - reads as "dodge, don't shoot"
            float body = 1.0 - smoothstep(0.5, 0.54, r);
            float inner = 1.0 - smoothstep(0.0, 0.5, r);
            vec3 bodyCol = mix(rimCol * 0.78, mix(rimCol, vec3(1.0, 0.8, 0.94), 0.45), inner * inner);
            bodyCol = mix(bodyCol, vec3(1.0, 0.85, 0.95), flash * 0.4);
            float darkRim = smoothstep(0.5, 0.54, r) * (1.0 - smoothstep(0.62, 0.66, r));
            float shell = 1.0 - smoothstep(0.022, 0.05, abs(r - 0.7));
            float shellKey = smoothstep(0.74, 0.77, r) * (1.0 - smoothstep(0.8, 0.84, r));
            float halo = pow(1.0 - smoothstep(0.8, 1.0, r), 2.0) * smoothstep(0.78, 0.84, r) * 0.4 * pulse;
            vec3 shellCol = mix(rimCol, vec3(1.0), 0.3 + flash * 0.4);
            premul = bodyCol * body + vec3(0.06, 0.0, 0.04) * darkRim + shellCol * shell
                   + vec3(0.03, 0.0, 0.02) * shellKey * 0.8 + rimCol * halo;
            alpha = clamp(body + darkRim * 0.92 + shell + shellKey * 0.8 + halo, 0.0, 1.0);
          } else {
            // Standard enemy shot: opaque white-hot core + saturated hot-pink rim, crisp DARK outline
            // band (ground layer: reads on bright portraits / text) and a soft pink halo.
            float core = 1.0 - smoothstep(0.24, 0.34, r);
            float hotRing = smoothstep(0.24, 0.34, r) * (1.0 - smoothstep(0.34, 0.44, r));
            float body = 1.0 - smoothstep(0.55, 0.59, r);
            float darkBand = smoothstep(0.55, 0.59, r) * (1.0 - smoothstep(0.69, 0.74, r));
            float halo = pow(1.0 - smoothstep(0.7, 1.0, r), 2.0) * smoothstep(0.66, 0.74, r);
            vec3 col = rimCol;
            col = mix(col, mix(rimCol, vec3(1.0), 0.55), hotRing);
            col = mix(col, vec3(1.0, 0.97, 0.98), core);
            col = mix(col, vec3(1.0), flash * 0.7);
            float haloA = halo * 0.5 * pulse;
            float outlineA = darkBand * 0.88;
            premul = col * body + vec3(0.05, 0.0, 0.03) * outlineA + rimCol * haloA;
            alpha = clamp(body + outlineA + haloA, 0.0, 1.0);
          }

          // Tapered motion tail behind the orb (under the body / outline)
          if (vTail > 0.0 && d.y < 0.0) {
            float t = clamp(-d.y / (1.0 + vTail), 0.0, 1.0);    // 0 at the orb centre -> 1 at the tip
            float halfW = 0.5 * pow(1.0 - t, 1.25);
            float streak = 1.0 - smoothstep(halfW * 0.45, halfW, abs(d.x));
            float hot = 1.0 - smoothstep(0.0, halfW * 0.35, abs(d.x));
            float tailA = streak * pow(1.0 - t, 1.3) * mix(0.85, 0.6, uHollow);
            vec3 tailCol = mix(rimCol, vec3(1.0, 0.85, 0.95), hot * (1.0 - t) * 0.6);
            float under = 1.0 - alpha;
            premul += tailCol * tailA * under;
            alpha += tailA * under;
          }
          if (r > 1.0 && d.y >= 0.0) discard;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(min(premul, vec3(alpha)), alpha);
        }
      `
    },

    /**
     * GROUND LAYER: inverted-hull style dark outline drawn BEHIND every enemy body.
     * The silhouette is dilated in the view plane (radial from the instance centre + along the
     * projected face normal) by uOutline world units and pushed back in depth, so the opaque body
     * covers its centre and only a crisp dark rim / halo remains around the silhouette. Separates
     * bodies from bright portraits and panel text. Shares the body's instance matrices.
     */
    enemy_outline: {
      vertex: `
        uniform float uOutline;
        uniform float uPhaseGrow;
        varying float vEdge;
        void main() {
          vSpawn = spawnProgress;
          #ifdef USE_INSTANCING
            mat4 inst = instanceMatrix;
          #else
            mat4 inst = mat4(1.0);
          #endif
          vec4 world = modelMatrix * inst * vec4(position, 1.0);
          vec4 centre = modelMatrix * inst * vec4(0.0, 0.0, 0.0, 1.0);
          vec2 radial = world.xy - centre.xy;
          float rl = length(radial);
          vec2 rdir = rl > 1e-4 ? radial / rl : vec2(0.0);
          vec3 wn = mat3(modelMatrix) * mat3(inst) * normal;
          float nl = length(wn.xy);
          vec2 ndir = nl > 1e-4 ? wn.xy / nl : vec2(0.0);
          vec2 dir = rdir * 0.75 + ndir * 0.55;
          float dl = length(dir);
          dir = dl > 1e-4 ? dir / max(dl, 0.75) : rdir;
          float grow = uOutline + uPhaseGrow * rl * 0.14;
          world.xy += dir * grow;
          vEdge = clamp(rl / max(0.001, length(inst[0].xyz)), 0.0, 2.0);
          vec4 mv = viewMatrix * world;
          mv.z -= 6.0; // always behind every body
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragment: `
        uniform vec3 uOutlineColor;
        varying float vEdge;
        void main() {
          // Hidden while the body is still materialising (no dark ghost before the burn-in)
          if (vSpawn < 0.92) discard;
          gl_FragColor = vec4(uOutlineColor, 1.0);
        }
      `
    },

    /**
     * NEON HALO: soft additive glow billboard behind every enemy body in its archetype hue
     * (Geometry Wars bloom without a post pass). Shares the body's instance matrices / colours,
     * is pushed behind the dark outline shell in depth, so the read is: neon edges -> dark rim ->
     * soft coloured glow. Hit flashes (over-bright instance colour) brighten it briefly.
     */
    enemy_glow: {
      vertex: `
        uniform float uGlowScale;
        varying vec2 vLocal;
        void main() {
          vSpawn = spawnProgress;
          #ifdef USE_INSTANCING
            vColor = instanceColor;
            vec3 center = instanceMatrix[3].xyz;
            float s = max(max(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz)), length(instanceMatrix[2].xyz));
          #else
            vColor = vec3(1.0);
            vec3 center = vec3(0.0);
            float s = 1.0;
          #endif
          vLocal = position.xy * 2.0;
          vec4 mv = modelViewMatrix * vec4(center + vec3(position.xy * s * uGlowScale, 0.0), 1.0);
          mv.z -= 7.0; // behind the body and its dark outline shell
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragment: `
        uniform float uGlowStrength;
        varying vec2 vLocal;
        void main() {
          float r = length(vLocal);
          if (r > 1.0) discard;
          float intensity = max(max(vColor.r, vColor.g), vColor.b);
          vec3 hue = clamp(vColor / max(intensity, 0.001), 0.0, 1.0);
          float flash = smoothstep(1.05, 2.6, intensity);
          float g = exp(-r * r * 4.2) * (1.0 - smoothstep(0.7, 1.0, r));
          float a = g * uGlowStrength * (1.0 + 0.8 * flash) * smoothstep(0.6, 1.0, vSpawn);
          if (a < 0.004) discard;
          gl_FragColor = vec4(mix(hue, vec3(1.0), flash * 0.12), clamp(a, 0.0, 1.0));
        }
      `
    },

    playerAmbient: {
      vertex: `
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragment: `
        uniform vec3 uColor; uniform float uOpacity; uniform float uEnergy;
        void main() {
          vec2 pos = vUv - 0.5;
          float angle = atan(pos.y, pos.x);
          float warble = (0.005 + 0.015 * uEnergy) * sin(angle * 10.0 + uTime * 2.0);
          float dist = length(pos) + warble;
          float alphaBase = pow(1.0 - smoothstep(0.0, 0.5, dist), 3.5);
          float ringsIdle = 0.6 + 0.4 * sin(dist * 80.0 - uTime * 1.5);
          float ringsActive = 0.5 + 0.5 * sin(dist * 30.0 - uTime * 8.0);
          float ringMix = mix(ringsIdle, ringsActive, uEnergy);
          float scan = 0.85 + 0.15 * sin(dist * 150.0 - uTime * 5.0);
          float finalAlpha = alphaBase * ringMix * scan * uOpacity * (1.0 + (uEnergy * 2.5));
          if (finalAlpha < 0.01) discard;
          gl_FragColor = vec4(uColor, finalAlpha);
        }
      `
    },

    playerBacking: {
      vertex: `
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragment: `
        uniform vec3 uColor; uniform float uOpacity; 
        void main() { 
          float dist = distance(vUv, vec2(0.5)); 
          float alpha = 1.0 - smoothstep(0.25, 0.5, dist); 
          if (alpha < 0.01) discard; 
          gl_FragColor = vec4(uColor, alpha * uOpacity); 
        }
      `
    },

    galleryBody: {
      vertex: `
        void main() { vBarycentric = barycentric; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragment: `
        uniform vec3 uColor; uniform float uGlow; uniform float uDissolve;
        void main() {
          if (uDissolve > 0.0) {
              float stripes = sin(gl_FragCoord.y * 0.1 + gl_FragCoord.x * 0.1);
              if (stripes < (uDissolve * 2.0 - 1.0)) discard;
          }
          float width = 1.0; 
          float edge = edgeFactor(vBarycentric, width);
          float glow = 1.0 - edge;
          glow = pow(glow, 0.4) + uGlow; 
          vec3 coreColor = uColor;
          vec3 edgeColor = vec3(1.0);
          vec3 finalColor = mix(coreColor, edgeColor, 1.0 - smoothstep(0.0, 0.1, edge));
          finalColor += coreColor * uGlow * 0.5;
          gl_FragColor = vec4(finalColor, 1.0);
        }
      `
    },

    glitch: {
      vertex: `
        varying float vNoise;
        uniform float uIntensity;
        
        void main() {
          vBarycentric = barycentric;
          vUv = uv;
          vPos = position;
          float n = snoise(vec3(position.x * 2.0, position.y * 2.0, uTime * 5.0));
          vNoise = n;
          vec3 pos = position + normal * n * uIntensity * 0.5;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragment: `
        varying float vNoise;
        uniform float uIntensity;
        uniform float uFrequency;
        uniform float uSpeed;
        
        void main() {
          float width = 1.0 + uIntensity * 2.0;
          float edge = edgeFactor(vBarycentric, width);
          float alpha = 1.0 - smoothstep(0.0, 0.1, edge);
          vec3 baseColor = vec3(0.0, 1.0, 1.0); 
          vec3 flashColor = vec3(1.0, 1.0, 1.0); 
          float scan = sin(gl_FragCoord.y * uFrequency * 0.1 + uTime * uSpeed * 10.0);
          float glitchMix = smoothstep(0.8, 1.0, scan * vNoise);
          if (glitchMix > 0.5) discard;
          vec3 finalColor = mix(baseColor, flashColor, vNoise * uIntensity);
          float fill = uIntensity * 0.2;
          gl_FragColor = vec4(finalColor, max(alpha, fill));
        }
      `
    },

    spitter_proto: {
      vertex: `
        varying float vNoise;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        uniform float uIntensity;
        uniform float uSpeed;
        uniform vec3 uColor;
        
        void main() {
          vUv = uv;
          vPos = position;
          
          #ifdef USE_INSTANCING
            vColor = instanceColor;
          #else
            vColor = uColor;
          #endif

          vec3 p = position * 2.2;
          float time = uTime * uSpeed;
          float n = snoise(p + vec3(time));
          vNoise = n;
          
          vec3 newPos = position + (normal * n * uIntensity * 0.25);
          
          #ifdef USE_INSTANCING
            vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(newPos, 1.0);
            vNormal = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal);
          #else
            vec4 mvPosition = modelViewMatrix * vec4(newPos, 1.0);
            vNormal = normalize(normalMatrix * normal);
          #endif

          vViewDir = normalize(-mvPosition.xyz);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragment: `
        varying float vNoise;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        // vColor is supplied by vertex shader (either from instance or uniform)

        void main() {
          float n = vNoise * 0.5 + 0.5;
          float ndotv = abs(dot(normalize(vNormal), normalize(vViewDir)));
          float coreStreak = pow(ndotv, 1.5);
          float outerRim = pow(1.0 - ndotv, 1.35);
          float tailFade = smoothstep(-0.65, 0.25, vPos.y);
          float noseHot = smoothstep(-0.10, 0.45, vPos.y);
          float pulse = 0.90 + 0.10 * sin(vNoise * 6.0 + uTime * 16.0);

          vec3 neonRim = vColor * 2.1;
          vec3 whiteCore = mix(vColor * 1.45, vec3(1.0, 1.0, 1.0), 0.92) * (1.75 + 0.35 * noseHot);

          vec3 finalColor = mix(neonRim, whiteCore, smoothstep(0.28, 0.84, coreStreak));
          finalColor += neonRim * outerRim * 0.72 * pulse;
          finalColor *= (0.88 + 0.12 * n) * (0.20 + 0.80 * tailFade);

          float alpha = clamp((0.42 + 0.58 * coreStreak + outerRim * 0.45) * tailFade, 0.0, 1.0);
          gl_FragColor = vec4(finalColor, alpha);
        }
      `
    },

    hunter_energy: {
      vertex: `
        varying float vNoise;
        varying vec3 vNormal;
        varying vec3 vViewPosition;
        uniform float uIntensity;
        uniform float uSpeed;
        uniform vec3 uColor;

        void main() {
          vUv = uv;
          
          #ifdef USE_INSTANCING
            vColor = instanceColor;
          #else
            vColor = uColor;
          #endif

          // Re-calculate noise for displacement (tighter for razor-crisp NieR spheres)
          vec3 p = position * 3.0;
          float time = uTime * uSpeed;
          float n = snoise(p + vec3(0.0, time, 0.0));
          vNoise = n;

          vec3 newPos = position + (normal * n * uIntensity * 0.2);
          
          // Pass normal and view for Fresnel
          #ifdef USE_INSTANCING
            vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(newPos, 1.0);
            vNormal = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal);
          #else
            vec4 mvPosition = modelViewMatrix * vec4(newPos, 1.0);
            vNormal = normalize(normalMatrix * normal);
          #endif

          gl_Position = projectionMatrix * mvPosition;
          vViewPosition = -mvPosition.xyz;
        }
      `,
      fragment: `
        varying float vNoise;
        varying vec3 vNormal;
        varying vec3 vViewPosition;
        
        uniform float uFresnelPower; // 0.0 to 5.0 (Rim Sharpness)
        uniform float uNoiseStr;     // 0.0 to 1.0 (Heat from displacement)
        uniform float uCoreOpacity;  // 0.0 to 1.0 (Center solidity; 1.0 = solid indestructible)
        
        void main() {
          vec3 normal = normalize(vNormal);
          vec3 viewDir = normalize(vViewPosition);
          
          float ndv = abs(dot(normal, viewDir));
          float fresnel = 1.0 - ndv;
          float rim = pow(fresnel, max(0.1, uFresnelPower * 0.85));
          float outerShell = smoothstep(0.42, 0.78, fresnel);
          float innerRing = smoothstep(0.28, 0.45, fresnel) * (1.0 - smoothstep(0.48, 0.65, fresnel));
          
          float n = vNoise * 0.5 + 0.5;
          float heat = smoothstep(0.35, 0.95, n);
          float pulse = 0.85 + 0.15 * sin(uTime * 11.0 + vNoise * 4.0);
          
          vec3 baseColor = vColor;
          vec3 finalColor;
          float alpha;

          if (uCoreOpacity > 0.95) {
            // Indestructible Solid Boss Orb (NieR dark obsidian-crimson core + scorching red-white rim)
            vec3 darkCore = vec3(0.11, 0.01, 0.03) + baseColor * (0.18 * heat * uNoiseStr);
            vec3 scorchRim = mix(baseColor * 1.8, vec3(1.0, 0.92, 0.94), smoothstep(0.58, 0.92, fresnel));
            finalColor = mix(darkCore, scorchRim, outerShell);
            finalColor += baseColor * innerRing * 1.1 * pulse;
            finalColor += vec3(1.0, 0.75, 0.8) * pow(fresnel, 3.2) * 1.5;
            alpha = 1.0;
          } else {
            // Shootable NieR Energy Orb (hot glowing golden-amber/orange core + crisp luminous outer shell)
            vec3 hotCore = mix(baseColor * 1.25, vec3(1.0, 0.97, 0.82), 0.48 + 0.35 * heat * uNoiseStr);
            vec3 midShell = baseColor * 1.35;
            vec3 outerGlow = mix(baseColor * 1.65, vec3(1.0, 1.0, 0.92), 0.72);
            vec3 bodyColor = mix(midShell, hotCore, smoothstep(0.32, 0.82, ndv));
            finalColor = mix(bodyColor, outerGlow, outerShell * 0.85);
            finalColor += outerGlow * rim * 1.45 * pulse;
            alpha = max(max(uCoreOpacity, 0.88), outerShell);
          }
          
          gl_FragColor = vec4(finalColor, alpha);
        }
      `
    }
  }
};
