// @flow
/**
 * Ready-made "shaders" for layers.
 *
 * The engine already ships GLSL-based effects (PIXI filters for 2D layers,
 * Three.js post-processing passes for 3D layers). Each preset below is a
 * curated combination of these effects with meaningful parameters, so users can
 * pick a look instead of assembling effects and tweaking numbers by hand.
 */

export type ShaderEffectConfiguration = {|
  type: string,
  doubleParameters?: { [string]: number },
  stringParameters?: { [string]: string },
  booleanParameters?: { [string]: boolean },
|};

export type ShaderPreset = {|
  id: string,
  name: string,
  description: string,
  dimension: '2D' | '3D',
  /** A small CSS gradient giving a preview of the look. */
  swatch: string,
  effects: Array<ShaderEffectConfiguration>,
|};

/**
 * Effects added by a preset are prefixed, so that picking another shader
 * replaces the previous one instead of stacking duplicates forever.
 */
export const SHADER_EFFECT_NAME_PREFIX = 'Shader - ';

/**
 * Suffix added to the effects of a shader rendered at half resolution. The
 * runtime reads it (see `SHADER_HALF_RESOLUTION_EFFECT_NAME_MARKER`) so the
 * setting is kept with the project without changing the project format.
 */
export const SHADER_HALF_RESOLUTION_SUFFIX = ' [half-res]';

export const SHADER_PRESETS: Array<ShaderPreset> = [
  // 2D shaders.
  {
    id: 'pixel-art',
    name: 'Pixel Art',
    description: 'Chunky pixels, like an old 8-bit console.',
    dimension: '2D',
    swatch: 'linear-gradient(135deg, #2b3a67, #6699cc 50%, #f2e9e4)',
    effects: [{ type: 'Pixelate', doubleParameters: { size: 8 } }],
  },
  {
    id: 'retro-crt',
    name: 'Retro CRT',
    description: 'Curved screen, scanlines and a little static.',
    dimension: '2D',
    swatch: 'linear-gradient(180deg, #1b1b1b, #3d4a3d 60%, #0d0d0d)',
    effects: [
      {
        type: 'CRT',
        doubleParameters: {
          lineWidth: 1,
          lineContrast: 0.3,
          noise: 0.25,
          curvature: 2,
          vignetting: 0.4,
          animationSpeed: 1,
        },
      },
    ],
  },
  {
    id: 'vhs-tape',
    name: 'VHS Tape',
    description: 'Worn tape: colour bleed, noise and wobbling edges.',
    dimension: '2D',
    swatch: 'linear-gradient(135deg, #3d2b56, #b96a8e 45%, #63c7c7)',
    effects: [
      {
        type: 'CRT',
        doubleParameters: {
          lineWidth: 1.4,
          lineContrast: 0.2,
          noise: 0.55,
          curvature: 1.5,
          vignetting: 0.5,
          animationSpeed: 1.4,
        },
      },
      {
        type: 'RGBSplit',
        doubleParameters: {
          redX: 4,
          redY: 0,
          greenX: 0,
          greenY: 0,
          blueX: -4,
          blueY: 0,
        },
      },
      { type: 'Noise', doubleParameters: { noise: 0.12 } },
    ],
  },
  {
    id: 'vhs-tracking',
    name: 'VHS Tracking',
    description: 'Tape eaten by the player: smeared colours and heavy grain.',
    dimension: '2D',
    swatch: 'linear-gradient(100deg, #101820, #6b4d57 50%, #101820)',
    effects: [
      {
        type: 'RGBSplit',
        doubleParameters: {
          redX: 8,
          redY: 0,
          greenX: 0,
          greenY: 0,
          blueX: -8,
          blueY: 0,
        },
      },
      {
        type: 'MotionBlur',
        doubleParameters: { velocityX: 18, kernelSize: 9 },
      },
      { type: 'Noise', doubleParameters: { noise: 0.25 } },
    ],
  },
  {
    id: 'glitch-out',
    name: 'Glitch Out',
    description: 'Broken signal with sliced bands and offset channels.',
    dimension: '2D',
    swatch:
      'linear-gradient(90deg, #ff0055, #00ffcc 35%, #2200ff 70%, #ff0055)',
    effects: [
      {
        type: 'Glitch',
        doubleParameters: {
          slices: 14,
          offset: 180,
          redX: 10,
          redY: 2,
          greenX: -6,
          greenY: -2,
          blueX: 14,
          blueY: 4,
          animationFrequency: 12,
        },
      },
      {
        type: 'RGBSplit',
        doubleParameters: {
          redX: 3,
          redY: 0,
          greenX: 0,
          greenY: 0,
          blueX: -3,
          blueY: 0,
        },
      },
    ],
  },
  {
    id: 'neon-glow',
    name: 'Neon Glow',
    description: 'Bright cyan halo around every sprite.',
    dimension: '2D',
    swatch: 'radial-gradient(circle at 50% 50%, #00ffe1, #005f6b 55%, #05121a)',
    effects: [
      {
        type: 'Glow',
        doubleParameters: {
          innerStrength: 1,
          outerStrength: 4,
          distance: 24,
        },
        stringParameters: { color: '0;255;255' },
      },
      {
        type: 'AdvancedBloom',
        doubleParameters: {
          threshold: 0.3,
          bloomScale: 1.1,
          brightness: 0.9,
          blur: 5,
        },
      },
    ],
  },
  {
    id: 'soft-bloom',
    name: 'Soft Bloom',
    description: 'Gentle light bleed on bright areas.',
    dimension: '2D',
    swatch: 'radial-gradient(circle at 40% 40%, #fff6d5, #c9a227 45%, #2b2418)',
    effects: [
      {
        type: 'AdvancedBloom',
        doubleParameters: {
          threshold: 0.45,
          bloomScale: 0.8,
          brightness: 0.85,
          blur: 7,
          quality: 6,
        },
      },
    ],
  },
  {
    id: 'dream-haze',
    name: 'Dream Haze',
    description: 'Slightly blurred and brighter, like a memory.',
    dimension: '2D',
    swatch: 'linear-gradient(135deg, #d7c4ec, #f6e7f0 50%, #b8d8f0)',
    effects: [
      { type: 'KawaseBlur', doubleParameters: { blur: 1.4, quality: 4 } },
      { type: 'Brightness', doubleParameters: { brightness: 1.05 } },
    ],
  },
  {
    id: 'deep-blur',
    name: 'Deep Blur',
    description: 'Heavy gaussian blur over the whole layer.',
    dimension: '2D',
    swatch: 'linear-gradient(135deg, #9aa5b1, #4b5563)',
    effects: [
      {
        type: 'Blur',
        doubleParameters: { blur: 18, quality: 2, kernelSize: 9 },
      },
    ],
  },
  {
    id: 'speed-lines',
    name: 'Speed Lines',
    description: 'Horizontal motion smear for fast movement.',
    dimension: '2D',
    swatch:
      'repeating-linear-gradient(90deg, #1f2937, #1f2937 6px, #9ca3af 6px, #9ca3af 10px)',
    effects: [
      {
        type: 'MotionBlur',
        doubleParameters: { velocityX: 22, kernelSize: 15 },
      },
    ],
  },
  {
    id: 'radial-rush',
    name: 'Radial Rush',
    description: 'Directional blur radiating from the centre.',
    dimension: '2D',
    swatch:
      'conic-gradient(from 0deg, #111827, #6b7280 20%, #111827 40%, #6b7280 60%, #111827 80%)',
    effects: [
      { type: 'RadialBlur', doubleParameters: { kernelSize: 12, radius: -1 } },
    ],
  },
  {
    id: 'zoom-punch',
    name: 'Zoom Punch',
    description: 'Blur that pulls the eye toward the middle.',
    dimension: '2D',
    swatch: 'radial-gradient(circle, #fef3c7, #f59e0b 40%, #111827)',
    effects: [
      {
        type: 'ZoomBlur',
        doubleParameters: { strength: 0.45, innerRadius: 300 },
      },
    ],
  },
  {
    id: 'old-film',
    name: 'Old Film',
    description: 'Sepia tones, scratches and flickering vignette.',
    dimension: '2D',
    swatch: 'linear-gradient(135deg, #6b5b3e, #d8c9a3 50%, #3e3423)',
    effects: [
      {
        type: 'OldFilm',
        doubleParameters: {
          sepia: 0.5,
          noise: 0.45,
          scratch: 0.7,
          vignetting: 0.6,
        },
      },
    ],
  },
  {
    id: 'sepia-photo',
    name: 'Sepia Photo',
    description: 'Warm monochrome with a touch of grain.',
    dimension: '2D',
    swatch: 'linear-gradient(135deg, #7c5c3b, #e2c9a0 60%, #4a3521)',
    effects: [
      { type: 'Sepia', doubleParameters: { opacity: 0.9 } },
      { type: 'Noise', doubleParameters: { noise: 0.08 } },
    ],
  },
  {
    id: 'noir',
    name: 'Noir',
    description: 'Black and white with crushed contrast.',
    dimension: '2D',
    swatch: 'linear-gradient(135deg, #000000, #9ca3af 50%, #000000)',
    effects: [
      { type: 'BlackAndWhite', doubleParameters: { opacity: 1 } },
      { type: 'Brightness', doubleParameters: { brightness: 0.9 } },
      {
        type: 'Adjustment',
        doubleParameters: { contrast: 1.4, saturation: 0.6 },
      },
    ],
  },
  {
    id: 'comic-ink',
    name: 'Comic Ink',
    description: 'Black outlines and shaded edges, comic book style.',
    dimension: '2D',
    swatch: 'linear-gradient(135deg, #ffffff, #111111 55%, #ffffff)',
    effects: [
      {
        type: 'Outline',
        doubleParameters: { thickness: 3 },
        stringParameters: { color: '0;0;0' },
      },
      {
        type: 'Bevel',
        doubleParameters: { thickness: 3, distance: 18, lightAlpha: 0.8 },
      },
    ],
  },
  {
    id: 'anime-pop',
    name: 'Anime Pop',
    description: 'Punchy saturation with a white contour.',
    dimension: '2D',
    swatch: 'linear-gradient(135deg, #ff9ecd, #ffe066 45%, #66d9ff)',
    effects: [
      {
        type: 'HslAdjustment',
        doubleParameters: { saturation: 0.55, lightness: 0.08 },
      },
      {
        type: 'Outline',
        doubleParameters: { thickness: 2 },
        stringParameters: { color: '255;255;255' },
      },
    ],
  },
  {
    id: 'night-vision',
    name: 'Night Vision',
    description: 'Green tinted glow with sensor noise.',
    dimension: '2D',
    swatch: 'radial-gradient(circle at 50% 50%, #aaffaa, #1c7c1c 50%, #04140a)',
    effects: [
      { type: 'LightNight', doubleParameters: { opacity: 0.85 } },
      { type: 'Noise', doubleParameters: { noise: 0.35 } },
      {
        type: 'Glow',
        doubleParameters: { innerStrength: 1.5, distance: 18 },
        stringParameters: { color: '120;255;120' },
      },
    ],
  },
  {
    id: 'moonlight',
    name: 'Moonlight',
    description: 'Cold, dim night lighting.',
    dimension: '2D',
    swatch: 'linear-gradient(135deg, #0b1026, #33406b 50%, #070a16)',
    effects: [
      { type: 'Night', doubleParameters: { intensity: 0.6, opacity: 0.65 } },
    ],
  },
  {
    id: 'heat-haze',
    name: 'Heat Haze',
    description: 'Wavy distortion, like air above hot ground.',
    dimension: '2D',
    swatch: 'linear-gradient(180deg, #ffd8a8, #ff9f6b 45%, #c2410c)',
    effects: [
      { type: 'Displacement', doubleParameters: { scaleX: 12, scaleY: 8 } },
    ],
  },
  {
    id: 'underwater',
    name: 'Underwater',
    description: 'Blue tint, slight blur and rippling distortion.',
    dimension: '2D',
    swatch: 'linear-gradient(180deg, #67e8f9, #0369a1 55%, #082f49)',
    effects: [
      { type: 'Displacement', doubleParameters: { scaleX: 16, scaleY: 12 } },
      { type: 'KawaseBlur', doubleParameters: { blur: 0.7, quality: 3 } },
      {
        type: 'Adjustment',
        doubleParameters: { red: 0.85, green: 0.95, blue: 1.2 },
      },
    ],
  },
  {
    id: 'psychedelic',
    name: 'Psychedelic',
    description: 'Swirling colours with a shifted hue.',
    dimension: '2D',
    swatch:
      'conic-gradient(from 45deg, #ff00cc, #3333ff, #00ffcc, #ffcc00, #ff00cc)',
    effects: [
      {
        type: 'Twist',
        doubleParameters: { radius: 260, angle: 6 },
      },
      {
        type: 'HslAdjustment',
        doubleParameters: { hue: 90, saturation: 0.4 },
      },
    ],
  },
  {
    id: 'fisheye',
    name: 'Fisheye Bubble',
    description: 'Bulges the centre of the screen outward.',
    dimension: '2D',
    swatch:
      'radial-gradient(circle at 50% 50%, #ffffff 5%, #64748b 45%, #0f172a)',
    effects: [
      { type: 'BulgePinch', doubleParameters: { radius: 220, strength: 0.8 } },
    ],
  },
  {
    id: 'shockwave',
    name: 'Shockwave',
    description: 'Expanding ripple distortion.',
    dimension: '2D',
    swatch:
      'radial-gradient(circle at 50% 50%, #ffffff, #38bdf8 30%, #1e3a8a 65%, #0b1120)',
    effects: [
      {
        type: 'Shockwave',
        doubleParameters: { amplitude: 60, wavelength: 240, brightness: 1.1 },
      },
    ],
  },
  {
    id: 'dot-matrix',
    name: 'Dot Matrix',
    description: 'Halftone dots over the image.',
    dimension: '2D',
    swatch:
      'radial-gradient(circle, #111827 25%, transparent 26%) 0 0 / 12px 12px, #f9fafb',
    effects: [{ type: 'Dot', doubleParameters: { scale: 2, angle: 45 } }],
  },
  {
    id: 'ascii-art',
    name: 'ASCII Art',
    description: 'Rewrites the picture with text characters.',
    dimension: '2D',
    swatch:
      'repeating-linear-gradient(0deg, #0f172a, #0f172a 4px, #64748b 4px, #64748b 6px)',
    effects: [{ type: 'Ascii', doubleParameters: { size: 10 } }],
  },
  {
    id: 'god-rays',
    name: 'God Rays',
    description: 'Sunbeams streaming across the screen.',
    dimension: '2D',
    swatch: 'linear-gradient(160deg, #fffbe6, #fcd34d 40%, #b45309 80%)',
    effects: [
      {
        type: 'Godray',
        doubleParameters: { gain: 0.75, light: 42, angle: 35 },
      },
    ],
  },
  {
    id: 'liquid-mirror',
    name: 'Liquid Mirror',
    description: 'Reflection rippling under the image.',
    dimension: '2D',
    swatch: 'linear-gradient(180deg, #cbd5e1 45%, #1e293b 46%, #0f172a)',
    effects: [
      {
        type: 'Reflection',
        doubleParameters: {
          amplitudeEnding: 25,
          waveLengthEnding: 120,
          alphaEnding: 0.5,
        },
      },
    ],
  },
  {
    id: 'miniature',
    name: 'Miniature',
    description: 'Tilt-shift blur that makes the scene look tiny.',
    dimension: '2D',
    swatch: 'linear-gradient(180deg, #e2e8f0, #94a3b8 50%, #e2e8f0)',
    effects: [
      { type: 'TiltShift', doubleParameters: { blur: 40, gradientBlur: 800 } },
    ],
  },
  {
    id: 'pop-shadow',
    name: 'Pop Shadow',
    description: 'Crisp drop shadow behind the whole layer.',
    dimension: '2D',
    swatch: 'linear-gradient(135deg, #fde68a 0 55%, #111827 55%)',
    effects: [
      {
        type: 'DropShadow',
        doubleParameters: { blur: 4, distance: 6, alpha: 0.8 },
        stringParameters: { color: '0;0;0' },
      },
    ],
  },
  {
    id: 'chromatic-split',
    name: 'Chromatic Split',
    description: 'Red and blue channels pulled apart.',
    dimension: '2D',
    swatch: 'linear-gradient(90deg, #ff0000, #00ff00 50%, #0000ff)',
    effects: [
      {
        type: 'RGBSplit',
        doubleParameters: {
          redX: -9,
          redY: 0,
          greenX: 0,
          greenY: 0,
          blueX: 9,
          blueY: 0,
        },
      },
    ],
  },
  {
    id: 'vivid-color',
    name: 'Vivid Color',
    description: 'More saturation, contrast and brightness.',
    dimension: '2D',
    swatch:
      'linear-gradient(135deg, #f43f5e, #eab308 35%, #22c55e 65%, #3b82f6)',
    effects: [
      {
        type: 'Adjustment',
        doubleParameters: { saturation: 1.4, contrast: 1.15, brightness: 1.03 },
      },
    ],
  },

  // 3D shaders.
  {
    id: 'cinematic',
    name: 'Cinematic',
    description: 'Filmic tone mapping with a soft bloom.',
    dimension: '3D',
    swatch: 'linear-gradient(135deg, #0f172a, #f59e0b 60%, #7c2d12)',
    effects: [
      {
        type: 'Scene3D::ToneMapping',
        stringParameters: { mode: 'ACESFilmic' },
        doubleParameters: { exposure: 1.05 },
      },
      {
        type: 'Scene3D::Bloom',
        doubleParameters: { strength: 0.35, radius: 0.5, threshold: 0.8 },
      },
    ],
  },
  {
    id: 'soft-bloom-3d',
    name: 'Soft Bloom',
    description: 'Delicate glow around bright lights.',
    dimension: '3D',
    swatch: 'radial-gradient(circle at 50% 40%, #ffffff, #fde68a 35%, #1f2937)',
    effects: [
      {
        type: 'Scene3D::Bloom',
        doubleParameters: { strength: 0.3, radius: 0.6, threshold: 0.9 },
      },
    ],
  },
  {
    id: 'light-bloom-3d',
    name: 'Light Bleed',
    description: 'Strong bloom around lamps and emissive parts.',
    dimension: '3D',
    swatch: 'radial-gradient(circle at 50% 50%, #ffffff, #60a5fa 30%, #0b1120)',
    effects: [
      {
        type: 'Scene3D::Bloom',
        doubleParameters: { strength: 0.85, radius: 0.45, threshold: 0.7 },
      },
    ],
  },
  {
    id: 'noir-3d',
    name: 'Noir',
    description: 'Desaturated, contrasty black and white.',
    dimension: '3D',
    swatch: 'linear-gradient(135deg, #111111, #9ca3af 50%, #000000)',
    effects: [
      {
        type: 'Scene3D::HueAndSaturation',
        doubleParameters: { saturation: -1 },
      },
      {
        type: 'Scene3D::BrightnessAndContrast',
        doubleParameters: { contrast: 0.35, brightness: -0.05 },
      },
    ],
  },
  {
    id: 'golden-hour',
    name: 'Golden Hour',
    description: 'Warm, bright and slightly glowing.',
    dimension: '3D',
    swatch: 'linear-gradient(135deg, #fcd34d, #f97316 50%, #7c2d12)',
    effects: [
      {
        type: 'Scene3D::HueAndSaturation',
        doubleParameters: { hue: 15, saturation: 0.25 },
      },
      { type: 'Scene3D::Exposure', doubleParameters: { exposure: 1.12 } },
      {
        type: 'Scene3D::Bloom',
        doubleParameters: { strength: 0.25, radius: 0.5, threshold: 0.85 },
      },
    ],
  },
  {
    id: 'cold-night-3d',
    name: 'Cold Night',
    description: 'Blue tint, low exposure and distant fog.',
    dimension: '3D',
    swatch: 'linear-gradient(180deg, #0b1026, #1e3a8a 60%, #020617)',
    effects: [
      {
        type: 'Scene3D::HueAndSaturation',
        doubleParameters: { hue: -20, saturation: -0.3 },
      },
      { type: 'Scene3D::Exposure', doubleParameters: { exposure: 0.78 } },
      {
        type: 'Scene3D::LinearFog',
        stringParameters: { color: '10;14;30' },
        doubleParameters: { near: 100, far: 1500 },
      },
    ],
  },
  {
    id: 'foggy-3d',
    name: 'Foggy',
    description: 'Light grey distance fog.',
    dimension: '3D',
    swatch: 'linear-gradient(180deg, #e5e7eb, #9ca3af 60%, #4b5563)',
    effects: [
      {
        type: 'Scene3D::LinearFog',
        stringParameters: { color: '200;210;220' },
        doubleParameters: { near: 60, far: 950 },
      },
    ],
  },
  {
    id: 'dense-fog-3d',
    name: 'Dense Fog',
    description: 'Thick exponential fog that swallows the scene.',
    dimension: '3D',
    swatch: 'linear-gradient(180deg, #cbd5e1, #64748b 45%, #1e293b)',
    effects: [
      {
        type: 'Scene3D::ExponentialFog',
        stringParameters: { color: '180;190;200' },
        doubleParameters: { density: 0.004 },
      },
    ],
  },
  {
    id: 'depth-of-field-3d',
    name: 'Depth of Field',
    description: 'Sharp focus on the player, blurred background.',
    dimension: '3D',
    swatch:
      'radial-gradient(circle at 50% 55%, #ffffff 15%, #6b7280 45%, #111827)',
    effects: [
      {
        type: 'Scene3D::DepthOfField',
        doubleParameters: {
          focusDistance: 400,
          focusRange: 500,
          transitionDistance: 1200,
          maxBlur: 8,
        },
      },
    ],
  },
  {
    id: 'tilt-shift-3d',
    name: 'Tilt Shift',
    description: 'Tiny-model look with a narrow focus band.',
    dimension: '3D',
    swatch: 'linear-gradient(180deg, #d1d5db, #ffffff 40%, #6b7280)',
    effects: [
      {
        type: 'Scene3D::DepthOfField',
        doubleParameters: {
          focusDistance: 250,
          focusRange: 200,
          transitionDistance: 900,
          maxBlur: 14,
        },
      },
    ],
  },
  {
    id: 'ambient-occlusion-3d',
    name: 'Ambient Occlusion',
    description: 'Soft contact shadows in corners and creases.',
    dimension: '3D',
    swatch: 'linear-gradient(135deg, #f8fafc, #94a3b8 55%, #1e293b)',
    effects: [
      {
        type: 'Scene3D::N8AO',
        doubleParameters: { radius: 120, intensity: 3.5, distanceFalloff: 1.2 },
      },
    ],
  },
  {
    id: 'heavy-ao-3d',
    name: 'Deep Shadows',
    description: 'Strong occlusion for a heavy, grounded look.',
    dimension: '3D',
    swatch: 'linear-gradient(135deg, #e2e8f0, #475569 50%, #020617)',
    effects: [
      {
        type: 'Scene3D::N8AO',
        stringParameters: { quality: 'High' },
        doubleParameters: { radius: 160, intensity: 6, distanceFalloff: 1.5 },
      },
    ],
  },
  {
    id: 'hdr-punch-3d',
    name: 'HDR Punch',
    description: 'Bright and contrasty, for vivid scenes.',
    dimension: '3D',
    swatch: 'linear-gradient(135deg, #22d3ee, #a3e635 45%, #f97316)',
    effects: [
      { type: 'Scene3D::Exposure', doubleParameters: { exposure: 1.4 } },
      {
        type: 'Scene3D::BrightnessAndContrast',
        doubleParameters: { contrast: 0.2, brightness: 0.05 },
      },
    ],
  },
  {
    id: 'matte-3d',
    name: 'Matte',
    description: 'Muted, flat colours with lifted shadows.',
    dimension: '3D',
    swatch: 'linear-gradient(135deg, #e7e5e4, #a8a29e 55%, #57534e)',
    effects: [
      {
        type: 'Scene3D::BrightnessAndContrast',
        doubleParameters: { contrast: -0.15, brightness: 0.1 },
      },
      {
        type: 'Scene3D::HueAndSaturation',
        doubleParameters: { saturation: -0.15 },
      },
    ],
  },
  {
    id: 'anime-3d',
    name: 'Anime',
    description: 'Saturated colours with extra contrast and glow.',
    dimension: '3D',
    swatch: 'linear-gradient(135deg, #ff9ecd, #fde047 45%, #38bdf8)',
    effects: [
      {
        type: 'Scene3D::HueAndSaturation',
        doubleParameters: { saturation: 0.55 },
      },
      {
        type: 'Scene3D::BrightnessAndContrast',
        doubleParameters: { contrast: 0.22 },
      },
      {
        type: 'Scene3D::Bloom',
        doubleParameters: { strength: 0.2, radius: 0.55, threshold: 0.8 },
      },
    ],
  },
  {
    id: 'sunset-glow-3d',
    name: 'Sunset Glow',
    description: 'Orange light, warm fog and a soft bloom.',
    dimension: '3D',
    swatch: 'linear-gradient(180deg, #fbbf24, #f97316 40%, #7c2d12)',
    effects: [
      {
        type: 'Scene3D::HueAndSaturation',
        doubleParameters: { hue: 8, saturation: 0.35 },
      },
      { type: 'Scene3D::Exposure', doubleParameters: { exposure: 1.1 } },
      {
        type: 'Scene3D::Bloom',
        doubleParameters: { strength: 0.4, radius: 0.5, threshold: 0.75 },
      },
      {
        type: 'Scene3D::LinearFog',
        stringParameters: { color: '255;150;90' },
        doubleParameters: { near: 300, far: 2200 },
      },
    ],
  },
];

/**
 * Apply a preset to a layer, replacing the effects of a previous preset.
 * Returns the number of effects that were actually added.
 */
export const applyShaderPresetToLayer = ({
  layer,
  preset,
  availableEffectTypes,
  halfResolution,
}: {|
  layer: gdLayer,
  preset: ShaderPreset,
  availableEffectTypes?: Set<string>,
  halfResolution?: boolean,
|}): number => {
  const effects = layer.getEffects();

  // Remove the effects of the previously applied preset (never touch effects
  // added by hand by the user).
  for (let index = effects.getEffectsCount() - 1; index >= 0; index--) {
    const effect = effects.getEffectAt(index);
    if (effect.getName().indexOf(SHADER_EFFECT_NAME_PREFIX) === 0) {
      effects.removeEffect(effect.getName());
    }
  }

  let appliedEffectsCount = 0;
  preset.effects.forEach((effectConfiguration, index) => {
    if (
      availableEffectTypes &&
      !availableEffectTypes.has(effectConfiguration.type)
    ) {
      return;
    }

    const effectName = `${SHADER_EFFECT_NAME_PREFIX}${preset.name}${
      preset.effects.length > 1 ? ` ${index + 1}` : ''
    }${halfResolution ? SHADER_HALF_RESOLUTION_SUFFIX : ''}`;
    const effect = effects.insertNewEffect(
      effectName,
      Math.min(index, effects.getEffectsCount())
    );
    effect.setEffectType(effectConfiguration.type);
    effect.clearParameters();

    const doubleParameters = effectConfiguration.doubleParameters || {};
    Object.keys(doubleParameters).forEach(parameterName => {
      effect.setDoubleParameter(parameterName, doubleParameters[parameterName]);
    });
    const stringParameters = effectConfiguration.stringParameters || {};
    Object.keys(stringParameters).forEach(parameterName => {
      effect.setStringParameter(parameterName, stringParameters[parameterName]);
    });
    const booleanParameters = effectConfiguration.booleanParameters || {};
    Object.keys(booleanParameters).forEach(parameterName => {
      effect.setBooleanParameter(
        parameterName,
        booleanParameters[parameterName]
      );
    });

    appliedEffectsCount++;
  });

  return appliedEffectsCount;
};

/**
 * Check if the shaders of a layer are rendered at half resolution.
 */
export const layerShadersUseHalfResolution = (layer: gdLayer): boolean => {
  const effects = layer.getEffects();
  for (let index = 0; index < effects.getEffectsCount(); index++) {
    const effectName = effects.getEffectAt(index).getName();
    if (
      effectName.indexOf(SHADER_EFFECT_NAME_PREFIX) === 0 &&
      effectName.endsWith(SHADER_HALF_RESOLUTION_SUFFIX)
    ) {
      return true;
    }
  }
  return false;
};

/**
 * Turn half resolution on or off for the shaders already applied on a layer.
 * Returns the number of effects that were changed.
 */
export const setLayerShadersHalfResolution = (
  layer: gdLayer,
  halfResolution: boolean
): number => {
  const effects = layer.getEffects();
  let changedEffectsCount = 0;
  for (let index = 0; index < effects.getEffectsCount(); index++) {
    const effect = effects.getEffectAt(index);
    const effectName = effect.getName();
    if (effectName.indexOf(SHADER_EFFECT_NAME_PREFIX) !== 0) {
      continue;
    }

    const hasHalfResolutionSuffix = effectName.endsWith(
      SHADER_HALF_RESOLUTION_SUFFIX
    );
    if (halfResolution && !hasHalfResolutionSuffix) {
      effect.setName(effectName + SHADER_HALF_RESOLUTION_SUFFIX);
      changedEffectsCount++;
    } else if (!halfResolution && hasHalfResolutionSuffix) {
      effect.setName(
        effectName.slice(0, -SHADER_HALF_RESOLUTION_SUFFIX.length)
      );
      changedEffectsCount++;
    }
  }
  return changedEffectsCount;
};

/** Remove the effects added by a shader preset, if any. */
export const removeShaderFromLayer = (layer: gdLayer): number => {
  const effects = layer.getEffects();
  let removedEffectsCount = 0;
  for (let index = effects.getEffectsCount() - 1; index >= 0; index--) {
    const effect = effects.getEffectAt(index);
    if (effect.getName().indexOf(SHADER_EFFECT_NAME_PREFIX) === 0) {
      effects.removeEffect(effect.getName());
      removedEffectsCount++;
    }
  }
  return removedEffectsCount;
};
