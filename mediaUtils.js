/**
 * Media inspection, time formatting, canvas image normalization, and timeline math helpers.
 */

const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'ogv', '3gp']);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif', 'tiff']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'aac', 'm4a', 'ogg', 'flac', 'opus', 'wma', 'weba']);

export function getExtension(filename = '') {
  const parts = filename.split('.');
  return parts.length > 1 ? parts.pop().toLowerCase() : '';
}

export function classifyMediaFile(file) {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';

  const ext = getExtension(file.name);
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  return null;
}

export function formatTime(seconds, forceTenths = false) {
  if (!Number.isFinite(seconds) || seconds < 0) return forceTenths ? '00:00.0' : '00:00';
  const totalSec = Math.floor(seconds);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const tenths = Math.floor((seconds % 1) * 10);

  const mStr = m.toString().padStart(2, '0');
  const sStr = s.toString().padStart(2, '0');
  const base = h > 0 ? `${h}:${mStr}:${sStr}` : `${mStr}:${sStr}`;
  if (forceTenths || tenths > 0) return `${base}.${tenths}`;
  return base;
}

export function parseTime(str) {
  if (typeof str === 'number') return Number.isFinite(str) ? str : 0;
  if (!str) return 0;
  const cleaned = String(str).trim();
  const parts = cleaned.split(':').map((p) => parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return parts[0] || 0;
}

export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, i);
  return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function makeEven(n, min = 2) {
  const rounded = Math.max(min, Math.round(n));
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

/**
 * Computes kept sub-segments for a video clip based on its trimStart/trimEnd
 * and optional multi-region cutRegions + cutMode.
 */
export function getVideoKeepSegments(clip) {
  const duration = Math.max(0.1, Number(clip.duration) || 0.1);
  const trimStart = Math.max(0, Math.min(Number(clip.trimStart) || 0, duration));
  const trimEnd = Math.max(trimStart + 0.05, Math.min(Number(clip.trimEnd ?? duration), duration));

  const validRegions = (clip.cutRegions || [])
    .map((r) => ({
      start: Math.max(trimStart, Number(r.start) || 0),
      end: Math.min(trimEnd, Number(r.end) || 0),
    }))
    .filter((r) => r.end > r.start + 0.02)
    .sort((a, b) => a.start - b.start);

  if (validRegions.length === 0) {
    return [{ start: trimStart, end: trimEnd }];
  }

  if (clip.cutMode === 'keep') {
    return validRegions;
  }

  // cutMode === 'remove'
  const keep = [];
  let cursor = trimStart;
  for (const r of validRegions) {
    if (r.start > cursor + 0.02) {
      keep.push({ start: cursor, end: r.start });
    }
    cursor = Math.max(cursor, r.end);
  }
  if (cursor < trimEnd - 0.02) {
    keep.push({ start: cursor, end: trimEnd });
  }
  return keep;
}

export function getClipEffectiveDuration(clip) {
  if (clip.type === 'image') {
    return Math.max(0.2, Number(clip.duration) || 3);
  }
  const segs = getVideoKeepSegments(clip);
  const rawDur = segs.reduce((sum, s) => sum + (s.end - s.start), 0);
  const speed = Math.max(0.25, Math.min(4, Number(clip.speed) || 1));
  return rawDur / speed;
}

/**
 * Computes timeline layout for all clips, including transition overlaps.
 */
export function getTimelineLayout(clips, transition = 'none', transitionDuration = 0.5) {
  const items = [];
  let cursor = 0;

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const dur = getClipEffectiveDuration(clip);
    const start = cursor;
    const end = start + dur;

    let overlapAfter = 0;
    if (transition !== 'none' && i < clips.length - 1) {
      const nextDur = getClipEffectiveDuration(clips[i + 1]);
      overlapAfter = Math.max(0, Math.min(transitionDuration, dur * 0.4, nextDur * 0.4));
    }

    items.push({
      clip,
      index: i,
      duration: dur,
      start,
      end,
      overlapAfter,
    });

    cursor = end - overlapAfter;
  }

  const totalDuration = items.length > 0 ? items[items.length - 1].end : 0;
  return { items, totalDuration };
}

/**
 * Computes gap-aware timeline layout for Studio mode using each clip's timelineStart.
 */
export function getStudioTimelineLayout(clips) {
  const sorted = [...clips].sort((a, b) => (a.timelineStart || 0) - (b.timelineStart || 0));
  const items = [];
  let maxEnd = 0;

  for (let i = 0; i < sorted.length; i++) {
    const clip = sorted[i];
    const dur = getClipEffectiveDuration(clip);
    const start = Math.max(0, Number(clip.timelineStart) || 0);
    const end = start + dur;
    maxEnd = Math.max(maxEnd, end);
    items.push({
      clip,
      index: i,
      duration: dur,
      start,
      end,
      overlapAfter: 0,
    });
  }

  return { items, totalDuration: maxEnd };
}

/**
 * Decodes an audio file and computes normalized waveform peaks for timeline rendering.
 */
export async function extractAudioWaveform(file, bars = 120) {
  const fallback = Array.from({ length: bars }, (_, i) => 0.22 + 0.45 * Math.abs(Math.sin(i * 0.42)));
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return fallback;

  let ctx;
  try {
    ctx = new AudioCtx();
    const buf = await file.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(buf);
    const ch = audioBuf.getChannelData(0);
    const step = Math.max(1, Math.floor(ch.length / bars));
    const peaks = [];
    for (let i = 0; i < bars; i++) {
      const start = i * step;
      const end = Math.min(ch.length, start + step);
      let max = 0;
      const stride = Math.max(1, Math.floor((end - start) / 48));
      for (let j = start; j < end; j += stride) {
        const v = Math.abs(ch[j]);
        if (v > max) max = v;
      }
      peaks.push(Math.min(1, max));
    }
    return peaks;
  } catch {
    return fallback;
  } finally {
    if (ctx && typeof ctx.close === 'function') {
      try { await ctx.close(); } catch {}
    }
  }
}

/**
 * Captures a single video frame at `timeSec` as a PNG File (used for Freeze Frame).
 */
export async function captureVideoFrameAt(file, timeSec = 0, name = 'freeze-frame.png') {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const video = document.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      video.src = url;
      video.onerror = () => reject(new Error('Could not decode video frame.'));
      video.onloadeddata = () => {
        const target = Math.max(0, Math.min(timeSec, video.duration || timeSec));
        const render = () => {
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth || 1280;
          canvas.height = video.videoHeight || 720;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((blob) => {
            if (!blob) reject(new Error('Frame capture failed.'));
            else resolve(new File([blob], name, { type: 'image/png' }));
          }, 'image/png');
        };
        if (Math.abs(video.currentTime - target) < 0.05) {
          render();
        } else {
          video.onseeked = render;
          video.currentTime = target;
        }
      };
    });
  } finally {
    // Allow brief delay before revoking while loading if needed; handled safely after resolve
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch {}
    }, 500);
  }
}

/**
 * Generates a thumbnail + metadata for a video File.
 */
export async function inspectVideoFile(file) {
  const url = URL.createObjectURL(file);

  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = url;

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      reject(err);
    };

    video.onerror = () => fail(new Error(`Could not load video: ${file.name}`));

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;

      // Best-effort browser audio detection (FFmpeg probes definitively at export)
      const hasAudioHint =
        (video.audioTracks && video.audioTracks.length > 0) ||
        Boolean(video.mozHasAudio) ||
        Boolean(video.webkitAudioDecodedByteCount) ||
        true; // default optimistic; FFmpeg probe checks definitively

      const captureThumb = () => {
        try {
          const canvas = document.createElement('canvas');
          const tw = 192;
          const th = Math.max(108, Math.round((height / width) * tw));
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(video, 0, 0, tw, th);
          return canvas.toDataURL('image/jpeg', 0.72);
        } catch {
          return '';
        }
      };

      const seekTarget = Math.min(0.4, duration * 0.15);
      const timer = setTimeout(() => {
        finish({
          url,
          duration,
          width,
          height,
          hasAudioHint,
          thumbnailUrl: captureThumb(),
        });
      }, 900);

      video.onseeked = () => {
        clearTimeout(timer);
        finish({
          url,
          duration,
          width,
          height,
          hasAudioHint,
          thumbnailUrl: captureThumb(),
        });
      };

      try {
        video.currentTime = seekTarget;
      } catch {
        clearTimeout(timer);
        finish({
          url,
          duration,
          width,
          height,
          hasAudioHint,
          thumbnailUrl: captureThumb(),
        });
      }
    };
  });
}

/**
 * Inspects an image File and produces a thumbnail + dimensions.
 */
export async function inspectImageFile(file) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth || 1280;
      const height = img.naturalHeight || 720;
      let thumbnailUrl = url;
      try {
        const canvas = document.createElement('canvas');
        const tw = 192;
        const th = Math.max(80, Math.round((height / width) * tw));
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, tw, th);
        thumbnailUrl = canvas.toDataURL('image/jpeg', 0.78);
      } catch {
        // Fallback to object URL
      }
      resolve({ url, width, height, thumbnailUrl });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Could not load image: ${file.name}`));
    };
    img.src = url;
  });
}

/**
 * Inspects an audio File and extracts its duration (with fallback for blobs lacking header duration).
 */
export async function inspectAudioFile(file, fallbackDuration = 10) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.src = url;
    audio.onloadedmetadata = () => {
      const duration =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : fallbackDuration;
      resolve({ url, duration });
    };
    audio.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Could not load audio: ${file.name}`));
    };
  });
}

/**
 * Encodes captured Float32Array mono PCM chunks into a standard 16-bit PCM WAV File.
 */
export function encodePcmChunksToWav(chunks, sampleRate = 44100, filename = 'voiceover.wav') {
  const totalSamples = chunks.reduce((sum, arr) => sum + arr.length, 0);
  const bytesPerSample = 2;
  const blockAlign = bytesPerSample;
  const dataSize = totalSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const sample = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  const wavBlob = new Blob([buffer], { type: 'audio/wav' });
  const duration = totalSamples / Math.max(1, sampleRate);
  return {
    file: new File([wavBlob], filename, { type: 'audio/wav' }),
    duration,
  };
}

/**
 * Decodes a recorded MediaRecorder audio Blob and encodes it as a standard PCM WAV File
 * so HTMLAudioElement seeking/duration and FFmpeg decoding work reliably everywhere.
 */
export async function encodeAudioBlobToWav(blob, filename = 'voiceover.wav', fallbackDuration = 1) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    return {
      file: new File([blob], filename.replace(/\.wav$/i, '.webm'), { type: blob.type || 'audio/webm' }),
      duration: fallbackDuration,
    };
  }

  let ctx;
  try {
    ctx = new AudioCtx();
    const arrayBuf = await blob.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrayBuf);
    const numChannels = Math.min(2, audioBuf.numberOfChannels || 1);
    const sampleRate = audioBuf.sampleRate || 44100;
    const length = audioBuf.length;

    const bytesPerSample = 2;
    const blockAlign = numChannels * bytesPerSample;
    const dataSize = length * blockAlign;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    const channels = [];
    for (let ch = 0; ch < numChannels; ch++) {
      channels.push(audioBuf.getChannelData(ch));
    }

    let offset = 44;
    for (let i = 0; i < length; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const sample = Math.max(-1, Math.min(1, channels[ch][i]));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        offset += 2;
      }
    }

    const wavBlob = new Blob([buffer], { type: 'audio/wav' });
    return {
      file: new File([wavBlob], filename, { type: 'audio/wav' }),
      duration: audioBuf.duration || fallbackDuration,
    };
  } catch {
    return {
      file: new File([blob], filename.replace(/\.wav$/i, '.webm'), { type: blob.type || 'audio/webm' }),
      duration: fallbackDuration,
    };
  } finally {
    if (ctx && typeof ctx.close === 'function') {
      try { await ctx.close(); } catch { }
    }
  }
}

/**
 * Decodes an image file in the browser (respecting EXIF orientation and supporting
 * WebP/AVIF/SVG/GIF/PNG/JPEG) and exports bounded-resolution PNG bytes for FFmpeg.
 */
export async function normalizeImageForFFmpeg(file, maxDim = 2560) {
  let bitmap = null;
  let imgEl = null;
  let srcW = 0;
  let srcH = 0;

  if (typeof createImageBitmap === 'function') {
    try {
      bitmap = await createImageBitmap(file);
      srcW = bitmap.width;
      srcH = bitmap.height;
    } catch {
      bitmap = null;
    }
  }

  if (!bitmap) {
    const url = URL.createObjectURL(file);
    try {
      imgEl = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`Failed to decode image ${file.name}`));
        img.src = url;
      });
      srcW = imgEl.naturalWidth || 1280;
      srcH = imgEl.naturalHeight || 720;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const scale = Math.min(1, maxDim / Math.max(srcW, srcH, 1));
  const outW = makeEven(srcW * scale, 2);
  const outH = makeEven(srcH * scale, 2);

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap || imgEl, 0, 0, outW, outH);
  if (bitmap && typeof bitmap.close === 'function') bitmap.close();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const buf = await blob.arrayBuffer();
  return { bytes: new Uint8Array(buf), width: outW, height: outH };
}

/**
 * Renders a styled text / watermark overlay onto a transparent PNG matching output dimensions.
 */
export async function renderTextOverlayPng(overlay, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);

  const text = (overlay.text || '').trim();
  if (!text) {
    const emptyBlob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    return new Uint8Array(await emptyBlob.arrayBuffer());
  }

  const scaleFactor = Math.max(0.5, width / 1280);
  const fontSize = Math.max(14, Math.round((overlay.fontSize || 42) * scaleFactor));
  const fontWeight = overlay.bold ? '700' : '500';
  ctx.font = `${fontWeight} ${fontSize}px Inter, system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const lines = text.split('\n');
  const lineHeight = fontSize * 1.25;
  const maxLineWidth = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const blockW = maxLineWidth + fontSize * 0.9;
  const blockH = lines.length * lineHeight + fontSize * 0.45;

  const cx = Math.max(blockW / 2 + 12, Math.min(width - blockW / 2 - 12, (overlay.xPercent / 100) * width));
  const cy = Math.max(blockH / 2 + 12, Math.min(height - blockH / 2 - 12, (overlay.yPercent / 100) * height));

  if ((overlay.bgOpacity ?? 0.55) > 0) {
    ctx.save();
    ctx.globalAlpha = overlay.bgOpacity ?? 0.55;
    ctx.fillStyle = overlay.bgColor || '#000000';
    const rx = cx - blockW / 2;
    const ry = cy - blockH / 2;
    const radius = Math.min(14 * scaleFactor, blockH / 3);
    ctx.beginPath();
    ctx.roundRect(rx, ry, blockW, blockH, radius);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.fillStyle = overlay.color || '#ffffff';
  if (overlay.shadow !== false) {
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = 8 * scaleFactor;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 2 * scaleFactor;
  }

  const startY = cy - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, idx) => {
    ctx.fillText(line, cx, startY + idx * lineHeight);
  });
  ctx.restore();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Returns true if an audio track is muted directly or belongs to a muted audio lane.
 */
export function isAudioTrackMuted(project, track) {
  if (!track || track.enabled === false) return true;
  if (track.laneId != null && project?.audioLanes?.length) {
    const lane = project.audioLanes.find((l) => l.id === track.laneId);
    if (lane?.muted) return true;
  }
  return false;
}

/**
 * Filters project audio tracks to only unmuted tracks across unmuted lanes.
 */
export function getActiveAudioTracks(project) {
  return (project?.audioTracks || []).filter((t) => !isAudioTrackMuted(project, t));
}
