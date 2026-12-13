// @flow
/**
 * Turns the sounds of a game into OGG Vorbis files inside the browser, so the
 * Rust player can play them.
 *
 * The Rust engine reads WAV and OGG Vorbis with `lewton`. Chrome and Android
 * can decode more formats (MP3, M4A, FLAC...) but they cannot write OGG. This
 * module uses the Web Audio API to decode a sound and the Vorbis encoder
 * compiled to WebAssembly (see `public/bevy-audio`) to write it back as OGG.
 *
 * Everything happens on the device: no server, no upload, no ffmpeg install.
 * A sound that cannot be decoded keeps its original file.
 */
import { type BevySoundFile } from './BevySceneBuilder';

export type OggConversionResult = {|
  sounds: Array<BevySoundFile>,
  /** Sound names that are now OGG. */
  converted: Array<string>,
  /** Sound names that could not be read; their file is unchanged. */
  failed: Array<string>,
  /** Sound names that were already OGG. */
  skipped: Array<string>,
|};

const ENCODER_SCRIPT = 'bevy-audio/WasmMediaEncoder.min.js';
const ENCODER_WASM = 'bevy-audio/ogg.wasm';

/** Frames given to the encoder at a time. */
const BLOCK_FRAMES = 4096;

const getEditorAssetUrl = (relativePath: string): string =>
  new URL(relativePath, document.baseURI || window.location.href).toString();

let encoderPromise: ?Promise<any> = null;
let audioContext = null;

const loadEncoder = (): Promise<any> => {
  if (encoderPromise) return encoderPromise;
  encoderPromise = new Promise((resolve, reject) => {
    const create = () => {
      const factory = window.WasmMediaEncoder;
      if (!factory || !factory.createEncoder) {
        reject(new Error('The OGG encoder did not load.'));
        return;
      }
      resolve(
        factory.createEncoder('audio/ogg', getEditorAssetUrl(ENCODER_WASM))
      );
    };
    if (window.WasmMediaEncoder) {
      create();
      return;
    }
    const script = document.createElement('script');
    script.src = getEditorAssetUrl(ENCODER_SCRIPT);
    script.async = true;
    script.onload = create;
    script.onerror = () =>
      reject(new Error(`Cannot read "${getEditorAssetUrl(ENCODER_SCRIPT)}".`));
    document.head.appendChild(script);
  });
  // A failure must not be cached: the next export tries again.
  encoderPromise.catch(() => {
    encoderPromise = null;
  });
  return encoderPromise;
};

const getAudioContext = () => {
  if (audioContext) return audioContext;
  const Context =
    window.AudioContext || (window: any).webkitAudioContext || null;
  if (!Context) return null;
  audioContext = new Context();
  return audioContext;
};

const decode = async (bytes: ArrayBuffer): Promise<any> => {
  const context = getAudioContext();
  if (!context) throw new Error('This browser has no audio decoder.');
  return context.decodeAudioData(bytes.slice(0));
};

const encodeToOgg = async (encoder: any, buffer: any): Promise<Blob> => {
  const channels = buffer.numberOfChannels;
  const left = buffer.getChannelData(0);
  const right = channels > 1 ? buffer.getChannelData(1) : left;

  encoder.configure({
    channels: 2,
    sampleRate: buffer.sampleRate,
    vbrQuality: 3,
  });

  const chunks = [];
  for (let offset = 0; offset < left.length; offset += BLOCK_FRAMES) {
    const end = Math.min(offset + BLOCK_FRAMES, left.length);
    const data = encoder.encode([
      left.subarray(offset, end),
      right.subarray(offset, end),
    ]);
    if (data && data.length > 0) chunks.push(new Uint8Array(data));
  }
  const last = encoder.finalize();
  if (last && last.length > 0) chunks.push(new Uint8Array(last));

  return new Blob(chunks, { type: 'audio/ogg' });
};

const oggFileName = (filePath: string): string =>
  filePath.replace(/\.[^./]+$/, '') + '.ogg';

const isOgg = (sound: BevySoundFile): boolean =>
  /\.ogg$/i.test(sound.filePath);

/**
 * Converts every sound that is not OGG yet. Sounds that fail keep their file.
 * The returned list uses the new OGG URLs and file names.
 */
export const convertSoundsToOgg = async (
  sounds: Array<BevySoundFile>,
  onProgress?: (progress: number) => void
): Promise<OggConversionResult> => {
  const result: OggConversionResult = {
    sounds: sounds.slice(),
    converted: [],
    failed: [],
    skipped: [],
  };
  if (sounds.length === 0) return result;

  const encoder = await loadEncoder();
  const usedPaths = new Set(sounds.map(sound => sound.filePath));

  for (let index = 0; index < sounds.length; index++) {
    const sound = sounds[index];
    if (onProgress) onProgress(index / sounds.length);
    if (isOgg(sound)) {
      result.skipped.push(sound.name);
      continue;
    }
    try {
      const response = await fetch(sound.url);
      if (!response.ok) throw new Error(`status ${response.status}`);
      const buffer = await decode(await response.arrayBuffer());
      const blob = await encodeToOgg(encoder, buffer);
      let filePath = oggFileName(sound.filePath);
      let suffix = 2;
      while (usedPaths.has(filePath)) {
        filePath = oggFileName(sound.filePath).replace(/\.ogg$/, `-${suffix}.ogg`);
        suffix++;
      }
      usedPaths.add(filePath);
      result.sounds[index] = {
        name: sound.name,
        filePath,
        url: URL.createObjectURL(blob),
      };
      result.converted.push(sound.name);
    } catch (error) {
      console.info(`Bevy export: sound "${sound.name}" kept as it is:`, error);
      result.failed.push(sound.name);
    }
  }
  if (onProgress) onProgress(1);
  return result;
};

/**
 * Rewrites the sound names in `scene.json` after the conversion: the player
 * reads `sounds` as "resource name" -> "file name inside game/sounds".
 */
export const renameSoundsInScene = (
  sceneJson: string,
  before: Array<BevySoundFile>,
  after: Array<BevySoundFile>
): string => {
  const renames = new Map<string, string>();
  before.forEach((sound, index) => {
    const next = after[index];
    if (!next) return;
    const oldName = sound.filePath.split('/').pop() || '';
    const newName = next.filePath.split('/').pop() || '';
    if (oldName && newName && oldName !== newName) renames.set(oldName, newName);
  });
  if (renames.size === 0) return sceneJson;

  try {
    const scene = JSON.parse(sceneJson);
    const sounds = scene.sounds || {};
    Object.keys(sounds).forEach(key => {
      const renamed = renames.get(sounds[key]);
      if (renamed) sounds[key] = renamed;
    });
    scene.sounds = sounds;
    return JSON.stringify(scene, null, 2);
  } catch (error) {
    return sceneJson;
  }
};
