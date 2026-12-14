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
          float edgeWidth = 0.1;
          float burn = smoothstep(threshold, threshold + edgeWidth, noise);
          float edgeIntensity = 1.0 - burn;
          float width = 1.75;
          float wireEdge = edgeFactor(vBarycentric, width);
          float glow = pow(1.0 - wireEdge, 0.36);
          vec3 coreColor = vColor;
          float intensity = max(max(vColor.r, vColor.g), vColor.b);
          float isFlash = smoothstep(1.0, 3.0, intensity);
          vec3 wireColor = mix(mix(vColor * 1.4, vec3(1.0), 0.72), vColor, isFlash);
          vec3 finalColor = mix(coreColor * 0.94, wireColor, glow);
          finalColor += wireColor * (1.0 - wireEdge) * 0.28;
          float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 2.0);
          vec3 rimColor = mix(vColor * 1.85, vec3(1.0), 0.5);
          finalColor += rimColor * fresnel * 1.35;
          vec3 burnColor = vec3(0.8, 1.0, 1.0) * 4.0;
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
            vColor = vec3(0.0, 0.94, 1.0);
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

          float wireEdge = edgeFactor(vBarycentric, 1.6);
          float glow = pow(1.0 - wireEdge, 0.45);

          float intensity = max(max(vColor.r, vColor.g), vColor.b);
          float isFlash = smoothstep(1.0, 3.0, intensity);

          float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 2.2);
          float scan = sin(vPos.y * 22.0 - uTime * 8.0) * 0.5 + 0.5;
          float scanBand = smoothstep(0.65, 1.0, scan);
          float pulse = 0.78 + 0.22 * sin(uTime * 5.0);

          vec3 cyanBase = vec3(0.0, 0.72, 0.92);
          vec3 cyanHot = vec3(0.35, 1.0, 1.0);
          vec3 coreColor = mix(cyanBase * 0.55, vColor, 0.65);
          vec3 wireColor = mix(cyanHot, vColor, isFlash);

          vec3 finalColor = mix(coreColor, wireColor, glow);
          finalColor += cyanHot * fresnel * 1.55 * pulse;
          finalColor += vec3(0.45, 1.0, 1.0) * scanBand * 0.42;
          finalColor += vec3(0.8, 1.0, 1.0) * 4.0 * edgeIntensity;
          gl_FragColor = vec4(finalColor, 1.0);
        }
      `
    },

    boss_core: {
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
            vColor = vec3(1.0, 0.0, 0.24);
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
          float dissolveNoise = snoise(vPos * 2.5 + vec3(0.0, uTime * 0.5, 0.0)) * 0.5 + 0.5;
          float threshold = (1.0 - vSpawn) * 1.4 - 0.2;
          if (dissolveNoise < threshold) discard;
          float burn = smoothstep(threshold, threshold + 0.12, dissolveNoise);
          float edgeIntensity = 1.0 - burn;

          float intensity = max(max(vColor.r, vColor.g), vColor.b);
          float isFlash = smoothstep(1.0, 3.0, intensity);
          float pulse = 0.76 + 0.24 * sin(uTime * 6.5);
          float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 2.2);

          float r = length(vPos);
          float outerMask = smoothstep(0.70, 0.80, r);

          // --- INNER REACTOR CORE: incandescent crimson-amber + molten-gold plasma veins ---
          float veinA = abs(snoise(vPos * 2.8 + vec3(uTime * 0.28, -uTime * 0.36, uTime * 0.18)));
          float veinB = abs(snoise(vPos * 5.6 - vec3(uTime * 0.42, uTime * 0.24, 0.0)));
          float crack = 1.0 - smoothstep(0.02, 0.16, min(veinA, veinB * 1.25));

          float coreWire = edgeFactor(vBarycentric, 1.45);
          float coreWireGlow = pow(1.0 - coreWire, 0.48);

          vec3 crimsonCore = mix(vec3(0.78, 0.04, 0.14), vColor, 0.45);
          vec3 moltenGold = vec3(1.0, 0.84, 0.14);
          vec3 whiteGold = vec3(1.0, 0.95, 0.68);
          float innerHot = 1.0 - smoothstep(0.52, 0.78, r);

          vec3 coreResult = mix(crimsonCore, moltenGold * 1.35, coreWireGlow * 0.65);
          coreResult += moltenGold * crack * 2.0 * pulse;
          coreResult += whiteGold * innerHot * (0.45 + 0.40 * pulse);
          coreResult += mix(vec3(1.0, 0.24, 0.14), moltenGold, 0.62) * fresnel * 1.95 * pulse;
          coreResult = mix(coreResult, whiteGold * 2.2, isFlash * 0.72);

          // --- OUTER BASTION RINGS & TURRET SPIRES: dark obsidian/gunmetal armor + crimson-magenta neon wireframe ---
          float outerWire = edgeFactor(vBarycentric, 1.8);
          float outerWireGlow = pow(1.0 - outerWire, 0.52);

          vec3 obsidianArmor = vec3(0.055, 0.045, 0.095);
          vec3 metallicSheen = vec3(0.35, 0.12, 0.45) * (0.24 + fresnel * 1.55);
          vec3 neonCrimsonEdge = vec3(1.0, 0.12, 0.42) * 2.2;
          vec3 hotGoldEdge = vec3(1.0, 0.88, 0.26) * 2.75;
          vec3 armorEdgeCol = mix(neonCrimsonEdge, hotGoldEdge, isFlash);

          vec3 armorBody = obsidianArmor + metallicSheen + vec3(0.28, 0.14, 0.08) * isFlash;
          vec3 armorResult = mix(armorBody, armorEdgeCol, outerWireGlow);
          armorResult += armorEdgeCol * (1.0 - outerWire) * 0.48;

          vec3 finalColor = mix(coreResult, armorResult, outerMask);
          finalColor += vec3(1.0, 0.88, 0.25) * 4.0 * edgeIntensity;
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
        void main() {
          vUv = uv;
          vColor = instanceColor;
          vShape = shapeID;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragment: `
        varying float vShape;
        void main() {
          float alpha = 0.0;
          vec3 finalColor = vColor;
          if (vShape < 0.5) {
            vec2 d = (vUv - 0.5) * 2.0;
            float r = length(d);
            alpha = 1.0 - smoothstep(0.22, 1.0, r);
            float core = 1.0 - smoothstep(0.0, 0.48, r);
            finalColor = mix(vColor * 1.4, vec3(1.0, 1.0, 1.0), core * 0.8);
          } else {
            float T = clamp(vUv.x, 0.0, 1.0);
            float distY = abs(vUv.y - 0.5) * 2.0;
            float headTaper = 1.0 - smoothstep(0.82, 1.0, T);
            float tailTaper = pow(T, 0.52);
            float halfWidth = max(0.05, tailTaper * (0.28 + 0.72 * headTaper));
            float body = 1.0 - smoothstep(halfWidth * 0.42, halfWidth, distY);
            float coreLine = 1.0 - smoothstep(0.0, halfWidth * 0.48, distY);
            float tailFade = smoothstep(0.0, 0.18, T);
            alpha = body * tailFade * (0.38 + 0.62 * headTaper);
            float hotHead = smoothstep(0.52, 0.96, T) * coreLine;
            finalColor = mix(vColor * 1.45, vec3(1.0, 1.0, 1.0), hotHead * 0.88);
          }
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(finalColor, alpha);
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
