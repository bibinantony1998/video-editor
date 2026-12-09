import { env, pipeline } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';

// Always fetch AI models lazily on demand and cache in browser CacheStorage for offline reuse.
env.allowLocalModels = false;
env.allowRemoteModels = true;
env.useBrowserCache = true;

let activeJobId = null;
const modelCache = new Map();

function makeProgressReporter(jobId, phaseLabel) {
  const fileTotals = new Map();
  return (info) => {
    if (!info || jobId !== activeJobId) return;
    if (info.status === 'initiate' && info.file) {
      fileTotals.set(info.file, { loaded: 0, total: info.total || 0, done: false });
      self.postMessage({
        type: 'progress',
        jobId,
        phase: 'download',
        file: info.file,
        percent: computeAggregatePercent(fileTotals),
        status: `${phaseLabel}: loading ${shortFile(info.file)}...`,
      });
    } else if (info.status === 'progress' && info.file) {
      const prev = fileTotals.get(info.file) || { loaded: 0, total: info.total || 0, done: false };
      prev.loaded = Number(info.loaded) || 0;
      if (info.total) prev.total = Number(info.total);
      fileTotals.set(info.file, prev);
      const filePct =
        Number.isFinite(info.progress) ? Math.round(info.progress) : prev.total ? Math.round((prev.loaded / prev.total) * 100) : 0;
      self.postMessage({
        type: 'progress',
        jobId,
        phase: 'download',
        file: info.file,
        percent: computeAggregatePercent(fileTotals) ?? filePct,
        status: `${phaseLabel}: downloading ${shortFile(info.file)} (${filePct}%)`,
      });
    } else if (info.status === 'done' && info.file) {
      const prev = fileTotals.get(info.file) || { loaded: 1, total: 1, done: true };
      if (prev.total) prev.loaded = prev.total;
      prev.done = true;
      fileTotals.set(info.file, prev);
    } else if (info.status === 'ready') {
      self.postMessage({
        type: 'progress',
        jobId,
        phase: 'ready',
        percent: 100,
        status: `${phaseLabel}: model ready offline.`,
      });
    }
  };
}

function computeAggregatePercent(fileTotals) {
  let loaded = 0;
  let total = 0;
  for (const entry of fileTotals.values()) {
    if (entry.total > 0) {
      total += entry.total;
      loaded += Math.min(entry.loaded, entry.total);
    }
  }
  if (!total) return null;
  return Math.max(0, Math.min(99, Math.round((loaded / total) * 100)));
}

function shortFile(file = '') {
  const parts = String(file).split('/');
  return parts[parts.length - 1] || file;
}

async function getWhisperPipeline(modelId, jobId) {
  const key = `asr:${modelId}`;
  if (modelCache.has(key)) return modelCache.get(key);
  const progress_callback = makeProgressReporter(jobId, 'Whisper AI');
  const pipe = await pipeline('automatic-speech-recognition', modelId, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback,
  });
  modelCache.set(key, pipe);
  return pipe;
}

async function getKokoroTts(jobId) {
  const key = 'tts:kokoro-q8';
  if (modelCache.has(key)) return modelCache.get(key);
  const progress_callback = makeProgressReporter(jobId, 'Kokoro Voice AI');
  const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
    dtype: 'q8',
    device: 'wasm',
    progress_callback,
  });
  modelCache.set(key, tts);
  return tts;
}

async function getMmsTts(modelId, jobId) {
  const key = `tts:${modelId}`;
  if (modelCache.has(key)) return modelCache.get(key);
  const progress_callback = makeProgressReporter(jobId, 'MMS Voice AI');
  const synth = await pipeline('text-to-speech', modelId, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback,
  });
  modelCache.set(key, synth);
  return synth;
}

async function handleTranscribe(payload, jobId) {
  const {
    audio,
    modelId = 'onnx-community/whisper-tiny',
    language = 'auto',
    translateToEnglish = false,
  } = payload;

  if (!(audio instanceof Float32Array) || audio.length === 0) {
    throw new Error('No decodable audio samples found.');
  }

  const transcriber = await getWhisperPipeline(modelId, jobId);
  if (jobId !== activeJobId) return;

  const sampleRate = 16000;
  const totalSeconds = audio.length / sampleRate;
  const windowSec = 28;
  const stepSamples = windowSec * sampleRate;

  const baseOpts = {
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: true,
    task: translateToEnglish ? 'translate' : 'transcribe',
  };
  if (language && language !== 'auto') {
    baseOpts.language = language;
  }

  const allChunks = [];
  const textParts = [];

  if (audio.length <= 32 * sampleRate) {
    self.postMessage({
      type: 'progress',
      jobId,
      phase: 'infer',
      percent: 15,
      status: 'Transcribing audio locally...',
    });
    const out = await transcriber(audio, baseOpts);
    if (jobId !== activeJobId) return;
    if (Array.isArray(out?.chunks) && out.chunks.length) {
      for (const ch of out.chunks) {
        const s = Math.max(0, Number(ch.timestamp?.[0]) || 0);
        const eRaw = ch.timestamp?.[1];
        const e = eRaw != null && Number.isFinite(eRaw) ? Math.max(s + 0.2, eRaw) : Math.min(totalSeconds, s + 3);
        const txt = String(ch.text || '').trim();
        if (txt) allChunks.push({ timestamp: [s, e], text: txt });
      }
    } else if (out?.text) {
      allChunks.push({ timestamp: [0, Math.max(0.5, totalSeconds)], text: String(out.text).trim() });
    }
    textParts.push(String(out?.text || '').trim());
  } else {
    const totalWindows = Math.ceil(audio.length / stepSamples);
    for (let w = 0; w < totalWindows; w++) {
      if (jobId !== activeJobId) return;
      const startSample = w * stepSamples;
      const endSample = Math.min(audio.length, startSample + stepSamples);
      const offsetSec = startSample / sampleRate;
      const slice = audio.subarray(startSample, endSample);
      const pct = Math.min(98, Math.round((w / totalWindows) * 100));
      self.postMessage({
        type: 'progress',
        jobId,
        phase: 'infer',
        percent: pct,
        status: `Transcribing segment ${w + 1} / ${totalWindows} (${formatClock(offsetSec)} / ${formatClock(totalSeconds)})...`,
      });
      const out = await transcriber(slice, baseOpts);
      if (jobId !== activeJobId) return;

      const sliceDur = slice.length / sampleRate;
      if (Array.isArray(out?.chunks) && out.chunks.length) {
        for (const ch of out.chunks) {
          const sLocal = Math.max(0, Number(ch.timestamp?.[0]) || 0);
          const eRaw = ch.timestamp?.[1];
          const eLocal =
            eRaw != null && Number.isFinite(eRaw) ? Math.max(sLocal + 0.2, eRaw) : Math.min(sliceDur, sLocal + 3);
          const txt = String(ch.text || '').trim();
          if (txt) {
            allChunks.push({
              timestamp: [offsetSec + sLocal, Math.min(totalSeconds, offsetSec + eLocal)],
              text: txt,
            });
          }
        }
      } else if (out?.text?.trim()) {
        allChunks.push({
          timestamp: [offsetSec, Math.min(totalSeconds, offsetSec + sliceDur)],
          text: String(out.text).trim(),
        });
      }
      if (out?.text?.trim()) textParts.push(String(out.text).trim());

      self.postMessage({
        type: 'partial-transcript',
        jobId,
        chunks: allChunks,
        text: allChunks.map((c) => c.text).join(' ').trim() || textParts.join(' '),
      });
    }
  }

  const finalText = allChunks.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim() || textParts.join(' ').trim();
  self.postMessage({
    type: 'result',
    action: 'transcribe',
    jobId,
    text: finalText,
    chunks: allChunks,
    duration: totalSeconds,
  });
}

function splitSpeechUnits(text, maxChars = 240) {
  const cleaned = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  const paragraphs = cleaned.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const out = [];

  for (const para of paragraphs) {
    const sentences = para.match(/[^.!?।؟。！？\n]+[.!?।؟。！？]*/g) || [para];
    let current = '';
    for (const rawSentence of sentences) {
      const sentence = rawSentence.trim();
      if (!sentence) continue;
      if (sentence.length > maxChars) {
        if (current) {
          out.push(current.trim());
          current = '';
        }
        // Split very long sentence on commas/spaces cleanly
        const words = sentence.split(/\s+/);
        let piece = '';
        for (const w of words) {
          if ((piece + ' ' + w).trim().length > maxChars && piece) {
            out.push(piece.trim());
            piece = w;
          } else {
            piece = piece ? `${piece} ${w}` : w;
          }
        }
        if (piece.trim()) out.push(piece.trim());
      } else if ((current + ' ' + sentence).trim().length > maxChars && current) {
        out.push(current.trim());
        current = sentence;
      } else {
        current = current ? `${current} ${sentence}` : sentence;
      }
    }
    if (current.trim()) out.push(current.trim());
  }
  return out;
}

function concatSegmentsWithGaps(items, sampleRate, gapSec = 0.22) {
  const gapSamples = Math.max(0, Math.round(gapSec * sampleRate));
  let total = 0;
  items.forEach((pcm, idx) => {
    total += pcm.length;
    if (idx < items.length - 1) total += gapSamples;
  });
  const out = new Float32Array(total);
  let cursor = 0;
  items.forEach((pcm, idx) => {
    out.set(pcm, cursor);
    cursor += pcm.length;
    if (idx < items.length - 1) cursor += gapSamples;
  });
  return out;
}

function stitchTimedSegments(timedItems, sampleRate) {
  if (!timedItems.length) return new Float32Array(0);
  let cursor = 0;
  const placements = [];
  for (const item of timedItems) {
    const desiredStart = Math.max(0, Math.round((Number(item.startSec) || 0) * sampleRate));
    const startSample = Math.max(cursor, desiredStart);
    placements.push({ startSample, pcm: item.pcm });
    cursor = startSample + item.pcm.length + Math.round(0.08 * sampleRate);
  }
  const totalSamples = placements.reduce((mx, p) => Math.max(mx, p.startSample + p.pcm.length), 0);
  const out = new Float32Array(totalSamples);
  for (const p of placements) {
    out.set(p.pcm, p.startSample);
  }
  return out;
}

async function handleGenerateSpeech(payload, jobId) {
  const {
    engine = 'kokoro',
    modelId = 'Xenova/mms-tts-eng',
    voice = 'af_heart',
    speed = 1,
    text = '',
    timedCues = null, // optional [{ startSec, endSec, text }]
  } = payload;

  let tts = null;
  let mms = null;
  if (engine === 'kokoro') {
    tts = await getKokoroTts(jobId);
  } else {
    mms = await getMmsTts(modelId, jobId);
  }
  if (jobId !== activeJobId) return;

  const synthesizePiece = async (pieceText) => {
    if (engine === 'kokoro') {
      const raw = await tts.generate(pieceText, { voice, speed });
      return { pcm: new Float32Array(raw.audio), sampleRate: raw.sampling_rate || 24000 };
    }
    const raw = await mms(pieceText);
    return {
      pcm: new Float32Array(raw.audio),
      sampleRate: raw.sampling_rate || 16000,
    };
  };

  let finalPcm;
  let sampleRate = engine === 'kokoro' ? 24000 : 16000;

  if (Array.isArray(timedCues) && timedCues.length) {
    const rendered = [];
    for (let i = 0; i < timedCues.length; i++) {
      if (jobId !== activeJobId) return;
      const cue = timedCues[i];
      const cueText = String(cue.text || '').trim();
      if (!cueText) continue;
      self.postMessage({
        type: 'progress',
        jobId,
        phase: 'infer',
        percent: Math.min(97, Math.round((i / timedCues.length) * 100)),
        status: `Generating synced AI voice cue ${i + 1} / ${timedCues.length}...`,
      });
      const subParts = splitSpeechUnits(cueText, 220);
      const subAudio = [];
      for (const sp of subParts) {
        const res = await synthesizePiece(sp);
        sampleRate = res.sampleRate;
        subAudio.push(res.pcm);
      }
      const joined = subAudio.length === 1 ? subAudio[0] : concatSegmentsWithGaps(subAudio, sampleRate, 0.12);
      rendered.push({ startSec: cue.startSec, pcm: joined });
    }
    finalPcm = stitchTimedSegments(rendered, sampleRate);
  } else {
    const units = splitSpeechUnits(text, engine === 'kokoro' ? 240 : 280);
    if (!units.length) throw new Error('Enter or upload text to synthesize.');
    const segments = [];
    for (let i = 0; i < units.length; i++) {
      if (jobId !== activeJobId) return;
      self.postMessage({
        type: 'progress',
        jobId,
        phase: 'infer',
        percent: Math.min(97, Math.round((i / units.length) * 100)),
        status: `Generating AI voice segment ${i + 1} / ${units.length}...`,
      });
      const res = await synthesizePiece(units[i]);
      sampleRate = res.sampleRate;
      segments.push(res.pcm);
    }
    finalPcm = segments.length === 1 ? segments[0] : concatSegmentsWithGaps(segments, sampleRate, 0.22);
  }

  if (jobId !== activeJobId) return;
  self.postMessage(
    {
      type: 'result',
      action: 'tts',
      jobId,
      audio: finalPcm,
      sampleRate,
      duration: finalPcm.length / sampleRate,
    },
    [finalPcm.buffer]
  );
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

self.addEventListener('message', async (e) => {
  const { action, payload, jobId } = e.data || {};
  activeJobId = jobId;
  try {
    if (action === 'transcribe') {
      await handleTranscribe(payload, jobId);
    } else if (action === 'tts') {
      await handleGenerateSpeech(payload, jobId);
    }
  } catch (err) {
    if (jobId === activeJobId) {
      self.postMessage({
        type: 'error',
        jobId,
        error: err?.message || String(err) || 'Offline AI processing failed.',
      });
    }
  }
});
