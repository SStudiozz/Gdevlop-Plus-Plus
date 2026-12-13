//! Sound playback with Oboe.
//!
//! Oboe works on Android 5+ (API 16+), which is why it is used instead of the
//! audio library inside Bevy (that one needs API 26). The game events call
//! `play`; the sound is decoded once (WAV or OGG) and mixed in the Oboe
//! output callback.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

const SAMPLE_RATE: f64 = 44_100.0;

struct Voice {
    samples: Arc<Vec<f32>>,
    /// Position in frames.
    position: f64,
    /// Frames to step per output frame (pitch).
    step: f64,
    volume: f32,
    looping: bool,
}

impl Voice {
    fn finished(&self) -> bool {
        let frames = self.samples.len() / 2;
        self.position >= frames as f64
    }
}

static VOICES: Mutex<Vec<Voice>> = Mutex::new(Vec::new());

fn cache() -> &'static Mutex<HashMap<String, Arc<Vec<f32>>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Arc<Vec<f32>>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Folder that holds the sound files (game/sounds inside the app files).
static SOUND_ROOT: OnceLock<String> = OnceLock::new();

/// Starts the audio output. Safe to call once; later calls do nothing.
pub fn start(root: String) {
    let _ = SOUND_ROOT.set(root);
    #[cfg(target_os = "android")]
    {
        use oboe::{
            AudioOutputCallback, AudioOutputStreamSafe, AudioStream, AudioStreamBuilder,
            DataCallbackResult, PerformanceMode, SharingMode, Stereo,
        };

        struct Mixer;

        impl AudioOutputCallback for Mixer {
            type FrameType = (f32, Stereo);

            fn on_audio_ready(
                &mut self,
                _stream: &mut dyn AudioOutputStreamSafe,
                frames: &mut [(f32, f32)],
            ) -> DataCallbackResult {
                mix(frames);
                DataCallbackResult::Continue
            }
        }

        let result = AudioStreamBuilder::default()
            .set_performance_mode(PerformanceMode::None)
            .set_sharing_mode(SharingMode::Shared)
            .set_format::<f32>()
            .set_channel_count::<Stereo>()
            .set_sample_rate(SAMPLE_RATE as i32)
            .set_callback(Mixer)
            .open_stream();
        match result {
            Ok(mut stream) => {
                if let Err(error) = stream.start() {
                    eprintln!("GDEVELOP_BEVY audio start failed: {error}");
                } else {
                    // The stream must live as long as the game.
                    std::mem::forget(stream);
                }
            }
            Err(error) => {
                eprintln!("GDEVELOP_BEVY cannot open the audio output: {error}");
            }
        }
    }
}

/// Adds a sound to the mixer. `file` is a name inside `root`.
pub fn play(root: &str, file: &str, looping: bool, volume: f32, pitch: f32) {
    let path = format!(
        "{}/{}",
        root.trim_end_matches('/'),
        file.trim_start_matches('/')
    );
    let samples = match load(&path) {
        Ok(samples) => samples,
        Err(error) => {
            eprintln!("GDEVELOP_BEVY cannot read sound {path}: {error}");
            return;
        }
    };
    let pitch = if pitch.is_finite() && pitch > 0.0 {
        pitch as f64
    } else {
        1.0
    };
    if let Ok(mut voices) = VOICES.lock() {
        // Stop the same sound before starting it again, like GDevelop.
        voices.retain(|voice| !Arc::ptr_eq(&voice.samples, &samples));
        voices.push(Voice {
            samples,
            position: 0.0,
            step: pitch,
            volume: volume.clamp(0.0, 1.0),
            looping,
        });
    }
}

fn load(path: &str) -> Result<Arc<Vec<f32>>, String> {
    let cache = cache();
    if let Ok(cache) = cache.lock() {
        if let Some(samples) = cache.get(path) {
            return Ok(samples.clone());
        }
    }
    let bytes = std::fs::read(path).map_err(|error| error.to_string())?;
    let decoded = decode(&bytes)?;
    let samples = Arc::new(decoded);
    if let Ok(mut cache) = cache.lock() {
        cache.insert(path.to_string(), samples.clone());
    }
    Ok(samples)
}

/// Decodes WAV or OGG to stereo frames at 44100 Hz.
fn decode(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE" {
        decode_wav(bytes)
    } else if bytes.len() >= 4 && &bytes[0..4] == b"OggS" {
        #[cfg(feature = "ogg")]
        {
            decode_ogg(bytes)
        }
        #[cfg(not(feature = "ogg"))]
        {
            Err("OGG sounds are not supported in this build".to_string())
        }
    } else {
        Err("unknown sound format (WAV or OGG expected)".to_string())
    }
}

fn decode_ogg(bytes: &[u8]) -> Result<Vec<f32>, String> {
    let mut reader = lewton::inside_ogg::OggStreamReader::new(std::io::Cursor::new(bytes))
        .map_err(|error| error.to_string())?;
    let channels = reader.ident_hdr.audio_channels.max(1) as usize;
    let rate = reader.ident_hdr.audio_sample_rate.max(1) as f64;
    let mut mono = Vec::new();
    loop {
        match reader.read_dec_packet_itl() {
            Ok(Some(packet)) => {
                for frame in packet.chunks(channels) {
                    let sum: i32 = frame.iter().map(|sample| *sample as i32).sum();
                    mono.push(sum as f32 / (channels as f32) / 32768.0);
                }
            }
            Ok(None) => break,
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(resample(&mono, rate))
}

fn decode_wav(bytes: &[u8]) -> Result<Vec<f32>, String> {
    let mut position = 12usize;
    let mut format = 1u16;
    let mut channels = 1usize;
    let mut rate = SAMPLE_RATE;
    let mut bits = 16u16;
    let mut data: Option<&[u8]> = None;
    while position + 8 <= bytes.len() {
        let id = &bytes[position..position + 4];
        let size = u32::from_le_bytes([
            bytes[position + 4],
            bytes[position + 5],
            bytes[position + 6],
            bytes[position + 7],
        ]) as usize;
        let start = position + 8;
        let end = (start + size).min(bytes.len());
        match id {
            b"fmt " if end - start >= 16 => {
                format = u16::from_le_bytes([bytes[start], bytes[start + 1]]);
                channels = u16::from_le_bytes([bytes[start + 2], bytes[start + 3]]).max(1) as usize;
                rate = u32::from_le_bytes([
                    bytes[start + 4],
                    bytes[start + 5],
                    bytes[start + 6],
                    bytes[start + 7],
                ]) as f64;
                bits = u16::from_le_bytes([bytes[start + 14], bytes[start + 15]]);
            }
            b"data" => {
                data = Some(&bytes[start..end]);
                break;
            }
            _ => {}
        }
        position = end + (size & 1);
    }
    let data = data.ok_or_else(|| "WAV has no samples".to_string())?;
    let mut mono = Vec::new();
    match (format, bits) {
        (1, 8) => {
            for frame in data.chunks(channels) {
                let sum: i32 = frame.iter().map(|sample| *sample as i32 - 128).sum();
                mono.push(sum as f32 / channels as f32 / 128.0);
            }
        }
        (1, 16) => {
            for frame in data.chunks(channels * 2) {
                let mut sum = 0i32;
                for sample in frame.chunks(2) {
                    if sample.len() == 2 {
                        sum += i16::from_le_bytes([sample[0], sample[1]]) as i32;
                    }
                }
                mono.push(sum as f32 / channels as f32 / 32768.0);
            }
        }
        (1, 24) => {
            for frame in data.chunks(channels * 3) {
                let mut sum = 0i32;
                for sample in frame.chunks(3) {
                    if sample.len() == 3 {
                        let value = ((sample[2] as i32) << 16)
                            | ((sample[1] as i32) << 8)
                            | sample[0] as i32;
                        sum += (value << 8) >> 8;
                    }
                }
                mono.push(sum as f32 / channels as f32 / 8_388_608.0);
            }
        }
        (3, 32) => {
            for frame in data.chunks(channels * 4) {
                let mut sum = 0f32;
                for sample in frame.chunks(4) {
                    if sample.len() == 4 {
                        sum += f32::from_le_bytes([sample[0], sample[1], sample[2], sample[3]]);
                    }
                }
                mono.push(sum / channels as f32);
            }
        }
        _ => return Err(format!("unsupported WAV format {format}/{bits} bits")),
    }
    Ok(resample(&mono, rate))
}

/// Converts mono samples at `rate` to stereo frames at 44100 Hz.
fn resample(mono: &[f32], rate: f64) -> Vec<f32> {
    if mono.is_empty() || rate <= 0.0 {
        return Vec::new();
    }
    let ratio = rate / SAMPLE_RATE;
    let frames = (mono.len() as f64 / ratio).floor() as usize;
    let mut out = Vec::with_capacity(frames * 2);
    for frame in 0..frames {
        let position = frame as f64 * ratio;
        let index = position.floor() as usize;
        let fraction = (position - index as f64) as f32;
        let first = mono.get(index).copied().unwrap_or(0.0);
        let second = mono.get(index + 1).copied().unwrap_or(first);
        let sample = first + (second - first) * fraction;
        out.push(sample);
        out.push(sample);
    }
    out
}

fn mix(frames: &mut [(f32, f32)]) {
    frames.fill((0.0, 0.0));
    let Ok(mut voices) = VOICES.try_lock() else {
        return;
    };
    let mut finished = Vec::new();
    for (index, voice) in voices.iter_mut().enumerate() {
        let total = voice.samples.len() / 2;
        if total == 0 {
            finished.push(index);
            continue;
        }
        for frame in 0..frames.len() {
            if voice.finished() {
                if voice.looping {
                    let position = voice.position % total as f64;
                    voice.position = position;
                } else {
                    finished.push(index);
                    break;
                }
            }
            let position = voice.position;
            let first = position.floor() as usize;
            let fraction = (position - first as f64) as f32;
            let next = if first + 1 < total { first + 1 } else { first };
            let left = voice.samples[first * 2];
            let left_next = voice.samples[next * 2];
            let right = voice.samples[first * 2 + 1];
            let right_next = voice.samples[next * 2 + 1];
            frames[frame].0 += (left + (left_next - left) * fraction) * voice.volume;
            frames[frame].1 += (right + (right_next - right) * fraction) * voice.volume;
            voice.position += voice.step;
        }
    }
    finished.sort_unstable();
    finished.dedup();
    for index in finished.into_iter().rev() {
        if index < voices.len() {
            voices.remove(index);
        }
    }
    for frame in frames.iter_mut() {
        *frame = (frame.0.clamp(-1.0, 1.0), frame.1.clamp(-1.0, 1.0));
    }
}
