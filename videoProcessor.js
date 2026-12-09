import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import corePath from '@ffmpeg/core?url';
import wasmPath from '@ffmpeg/core/wasm?url';
import {
  getActiveAudioTracks,
  getExtension,
  getVideoKeepSegments,
  makeEven,
  normalizeImageForFFmpeg,
  renderTextOverlayPng,
} from './mediaUtils.js';

let ffmpeg = null;
let ffmpegLoading = null;
let jobEpoch = 0;

const probeCache = new WeakMap();

export async function initFFmpeg(onStatus) {
  if (ffmpeg?.loaded) return ffmpeg;

  if (!ffmpegLoading) {
    ffmpegLoading = (async () => {
      onStatus?.('Loading FFmpeg engine (first run)...');
      const instance = new FFmpeg();
      await instance.load({
        coreURL: await toBlobURL(corePath, 'text/javascript'),
        wasmURL: await toBlobURL(wasmPath, 'application/wasm'),
      });
      ffmpeg = instance;
      return instance;
    })();
  }

  try {
    return await ffmpegLoading;
  } catch (err) {
    ffmpegLoading = null;
    ffmpeg = null;
    const errMsg = err?.message || String(err);
    throw new Error('Failed to load FFmpeg core: ' + errMsg);
  }
}

export function cancelFFmpeg() {
  jobEpoch++;
  if (ffmpeg) {
    try {
      ffmpeg.terminate();
    } catch {
      // ignore termination errors
    }
  }
  ffmpeg = null;
  ffmpegLoading = null;
}

function safeExt(file, fallback) {
  const ext = getExtension(file?.name || '');
  if (ext && /^[a-z0-9]{2,5}$/.test(ext)) return ext;
  return fallback;
}

function buildAtempoChain(speed) {
  const filters = [];
  let remaining = speed;
  while (remaining > 2.0) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1.0) > 0.005) {
    filters.push(`atempo=${remaining.toFixed(4)}`);
  }
  return filters;
}

function buildRotateFlipFilters(clip) {
  const filters = [];
  const rot = Number(clip.rotation) || 0;
  if (rot === 90) filters.push('transpose=1');
  else if (rot === 180) filters.push('transpose=1,transpose=1');
  else if (rot === 270) filters.push('transpose=2');
  if (clip.flipH) filters.push('hflip');
  if (clip.flipV) filters.push('vflip');
  return filters;
}

function buildColorFilters(colorAdjust) {
  if (!colorAdjust) return [];
  const filters = [];
  const preset = colorAdjust.preset || 'none';
  if (preset === 'bw') filters.push('hue=s=0');
  else if (preset === 'sepia') {
    filters.push('colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131');
  } else if (preset === 'vivid') {
    filters.push('eq=contrast=1.12:saturation=1.35');
  } else if (preset === 'warm') {
    filters.push('colorbalance=rs=.08:gs=.02:bs=-.08');
  } else if (preset === 'cool') {
    filters.push('colorbalance=rs=-.08:gs=0:bs=.08');
  }

  const b = Number(colorAdjust.brightness) || 0;
  const c = Number(colorAdjust.contrast ?? 1);
  const s = Number(colorAdjust.saturation ?? 1);
  if (Math.abs(b) > 0.005 || Math.abs(c - 1) > 0.005 || Math.abs(s - 1) > 0.005) {
    filters.push(`eq=brightness=${b.toFixed(3)}:contrast=${c.toFixed(3)}:saturation=${s.toFixed(3)}`);
  }
  return filters;
}

function ffmpegColorHex(hex = '#000000') {
  const clean = String(hex).replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `0x${clean}`;
  return '0x000000';
}

function parseLogTimeSeconds(msg) {
  const m = /time=(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(msg);
  if (!m) return null;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

async function runExec(f, args, expectedDuration, onProgress, myEpoch) {
  let maxPct = 0;
  const logs = [];

  const onProg = ({ progress }) => {
    if (myEpoch !== jobEpoch) return;
    if (Number.isFinite(progress) && progress >= 0 && progress <= 1.05) {
      const pct = Math.min(99, Math.max(maxPct, Math.round(progress * 100)));
      maxPct = pct;
      onProgress?.(pct);
    }
  };

  const onLog = ({ message }) => {
    logs.push(message);
    if (logs.length > 160) logs.shift();
    console.log('[FFmpeg]', message);
    if (myEpoch !== jobEpoch) return;
    if (expectedDuration > 0) {
      const t = parseLogTimeSeconds(message);
      if (t !== null && Number.isFinite(t)) {
        const pct = Math.min(99, Math.max(maxPct, Math.round((t / expectedDuration) * 100)));
        maxPct = pct;
        onProgress?.(pct);
      }
    }
  };

  f.on('progress', onProg);
  f.on('log', onLog);
  try {
    const code = await f.exec(args);
    if (myEpoch !== jobEpoch) {
      throw new Error('Processing cancelled.');
    }
    return { code, logs };
  } finally {
    try {
      f.off('progress', onProg);
      f.off('log', onLog);
    } catch {
      // ignore if terminated
    }
  }
}

async function probeVideoFile(f, inputName, file) {
  if (file && probeCache.has(file)) {
    return probeCache.get(file);
  }
  const logs = [];
  const onLog = ({ message }) => logs.push(message);
  f.on('log', onLog);
  try {
    await f.exec(['-i', inputName]);
  } catch {
    // -i without output exits non-zero; expected
  } finally {
    f.off('log', onLog);
  }

  const joined = logs.join('\n');
  const hasAudio = /Stream\s+#0:\d+[^:]*:\s*Audio:/i.test(joined);
  const vLine = /Stream\s+#0:\d+[^:]*:\s*Video:\s*([^\n]+)/i.exec(joined)?.[1] || '';
  const vMatch = /^([a-zA-Z0-9_]+)/.exec(vLine.trim());
  const dimMatch = /\b(\d{2,5})x(\d{2,5})\b/.exec(vLine);
  const aMatch = /Stream\s+#0:\d+[^:]*:\s*Audio:\s*([a-zA-Z0-9_]+)/i.exec(joined);
  const info = {
    hasAudio,
    videoCodec: vMatch ? vMatch[1].toLowerCase() : '',
    audioCodec: aMatch ? aMatch[1].toLowerCase() : '',
    width: dimMatch ? parseInt(dimMatch[1], 10) : 0,
    height: dimMatch ? parseInt(dimMatch[2], 10) : 0,
  };
  if (file) probeCache.set(file, info);
  return info;
}

function getClipOrientedDimensions(clip, meta) {
  const rawW = meta?.width || clip?.width || 1280;
  const rawH = meta?.height || clip?.height || 720;
  if (clip && (clip.rotation === 90 || clip.rotation === 270)) {
    return { width: rawH, height: rawW };
  }
  return { width: rawW, height: rawH };
}

function computeTargetDimensions(project, clipMeta = []) {
  const res = project.settings?.resolution || 'auto';
  if (res !== 'auto') {
    const [rw, rh] = res.split('x').map((n) => parseInt(n, 10));
    if (rw > 0 && rh > 0) {
      return { width: makeEven(rw, 2), height: makeEven(rh, 2) };
    }
  }

  const firstVidIdx = project.clips.findIndex((c) => c.type === 'video');
  const refIdx = firstVidIdx >= 0 ? firstVidIdx : 0;
  const ref = project.clips[refIdx];
  const refMeta = clipMeta[refIdx];
  let { width: w, height: h } = getClipOrientedDimensions(ref, refMeta);

  if (ref?.crop?.enabled && ref.crop.mode === 'keep' && ref.crop.boxNorm) {
    w = Math.max(4, w * ref.crop.boxNorm.w);
    h = Math.max(4, h * ref.crop.boxNorm.h);
  }

  // If pure image project, cap longest side at 1920 to avoid WASM OOM on huge photos
  if (firstVidIdx < 0 && Math.max(w, h) > 1920) {
    const scale = 1920 / Math.max(w, h);
    w *= scale;
    h *= scale;
  }

  return { width: makeEven(w, 2), height: makeEven(h, 2) };
}

function appendClipCropStage(inLabel, outLabel, clip, orientedW, orientedH, filterParts, prefix) {
  const crop = clip?.crop;
  if (!crop?.enabled || !crop.boxNorm) return null;
  const b = crop.boxNorm;
  const cx = Math.max(0, Math.min(Math.round((b.x || 0) * orientedW), orientedW - 4));
  const cy = Math.max(0, Math.min(Math.round((b.y || 0) * orientedH), orientedH - 4));
  let cw = makeEven(Math.min(Math.round((b.w || 1) * orientedW), orientedW - cx), 2);
  let ch = makeEven(Math.min(Math.round((b.h || 1) * orientedH), orientedH - cy), 2);
  cw = Math.max(2, cw);
  ch = Math.max(2, ch);

  if (crop.mode === 'keep') {
    filterParts.push(`[${inLabel}]crop=${cw}:${ch}:${cx}:${cy}[${outLabel}]`);
    return { width: cw, height: ch };
  }
  if (crop.redactStyle === 'blur') {
    filterParts.push(
      `[${inLabel}]split[${prefix}_cb][${prefix}_cc]`,
      `[${prefix}_cc]crop=${cw}:${ch}:${cx}:${cy},boxblur=20:1[${prefix}_blur]`,
      `[${prefix}_cb][${prefix}_blur]overlay=${cx}:${cy}[${outLabel}]`
    );
    return { width: orientedW, height: orientedH };
  }
  const colHex = ffmpegColorHex(crop.color || '#000000');
  filterParts.push(
    `[${inLabel}]drawbox=x=${cx}:y=${cy}:w=${cw}:h=${ch}:color=${colHex}@1.0:t=fill[${outLabel}]`
  );
  return { width: orientedW, height: orientedH };
}

function hasActiveColorAdjust(colorAdjust) {
  if (!colorAdjust) return false;
  if (colorAdjust.preset && colorAdjust.preset !== 'none') return true;
  if (Math.abs(Number(colorAdjust.brightness) || 0) > 0.005) return true;
  if (Math.abs(Number(colorAdjust.contrast ?? 1) - 1) > 0.005) return true;
  if (Math.abs(Number(colorAdjust.saturation ?? 1) - 1) > 0.005) return true;
  return false;
}

function buildAudioTrackFilter(track, inputIdx, totalVideoDur, outLabel) {
  const tStart = Math.max(0, Number(track.trimStart) || 0);
  const tEnd = Math.max(tStart + 0.1, Number(track.trimEnd ?? track.duration) || 1);
  const trimmedDur = tEnd - tStart;
  const startOffset = Math.max(0, Number(track.startOffset) || 0);
  const availableSpan = Math.max(0.1, totalVideoDur - startOffset);
  const usedStreamLoop =
    Boolean(track.loop) && tStart <= 0.02 && tEnd >= (track.duration || tEnd) - 0.05;

  const parts = [];
  if (usedStreamLoop) {
    parts.push(`atrim=0:${availableSpan.toFixed(4)}`, 'asetpts=PTS-STARTPTS');
  } else if (track.loop) {
    const loops = Math.max(1, Math.ceil(availableSpan / trimmedDur));
    const bufSize = Math.ceil(trimmedDur * 44100) + 4410;
    parts.push(
      `atrim=start=${tStart.toFixed(4)}:end=${tEnd.toFixed(4)}`,
      'asetpts=PTS-STARTPTS',
      `aloop=loop=${loops}:size=${bufSize}`,
      `atrim=0:${availableSpan.toFixed(4)}`,
      'asetpts=PTS-STARTPTS'
    );
  } else {
    parts.push(
      `atrim=start=${tStart.toFixed(4)}:end=${tEnd.toFixed(4)}`,
      'asetpts=PTS-STARTPTS'
    );
  }

  parts.push('aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo');

  const vol = Math.max(0, Number(track.volume ?? 1));
  if (Math.abs(vol - 1) > 0.01) {
    parts.push(`volume=${vol.toFixed(3)}`);
  }

  const activeLen = track.loop
    ? availableSpan
    : Math.min(trimmedDur, track.fitToVideo !== false ? availableSpan : trimmedDur);

  const fadeIn = Math.max(0, Number(track.fadeIn) || 0);
  const fadeOut = Math.max(0, Number(track.fadeOut) || 0);
  if (fadeIn > 0.02) {
    parts.push(`afade=t=in:st=0:d=${Math.min(fadeIn, activeLen * 0.5).toFixed(3)}`);
  }
  if (fadeOut > 0.02 && activeLen > 0.1) {
    const dOut = Math.min(fadeOut, activeLen * 0.5);
    parts.push(`afade=t=out:st=${Math.max(0, activeLen - dOut).toFixed(4)}:d=${dOut.toFixed(3)}`);
  }

  if (startOffset > 0.02) {
    const ms = Math.round(startOffset * 1000);
    parts.push(`adelay=${ms}|${ms}`);
  }

  if (track.fitToVideo !== false) {
    parts.push(`atrim=0:${totalVideoDur.toFixed(4)}`, 'asetpts=PTS-STARTPTS');
  }

  return {
    usedStreamLoop,
    chain: `[${inputIdx}:a]${parts.join(',')}[${outLabel}]`,
  };
}

/**
 * Unified export pipeline supporting:
 * - Multiple videos merged together
 * - Images inserted anywhere between videos with duration, fit/cover & bg color
 * - Per-clip trim In/Out, multi-region cut/extract, speed, rotate/flip
 * - Global crop & blur/color redaction
 * - Color adjustments & presets, fade in/out, text overlay
 * - Master mute video audio, per-clip mute/volume, external audio tracks (mix/replace/loop/offset/fade)
 */
export async function exportProject(project, onProgress, onStatus) {
  if (!project?.clips?.length) {
    throw new Error('Add at least one video or image clip before exporting.');
  }

  const myEpoch = jobEpoch;
  const f = await initFFmpeg(onStatus);
  if (myEpoch !== jobEpoch) throw new Error('Processing cancelled.');

  const writtenFiles = [];
  const outputName = `out_${Date.now()}.mp4`;
  writtenFiles.push(outputName);

  try {
    onStatus?.('Preparing media files...');
    onProgress?.(0);

    const rawClips = project.useTimelinePositions
      ? [...project.clips].sort((a, b) => (a.timelineStart || 0) - (b.timelineStart || 0))
      : project.clips;
    const clips = rawClips;
    const enabledAudioTracks = getActiveAudioTracks(project);
    const muteOriginal = Boolean(project.audio?.muteOriginalAudio);
    const origMasterVol = muteOriginal ? 0 : Math.max(0, Number(project.audio?.originalVolume ?? 1));

    // Write clip files into MEMFS and probe video streams
    const clipMeta = [];
    for (let i = 0; i < clips.length; i++) {
      if (myEpoch !== jobEpoch) throw new Error('Processing cancelled.');
      const c = clips[i];
      if (c.type === 'image') {
        const fname = `clip_${i}.png`;
        const norm = await normalizeImageForFFmpeg(c.file, 2560);
        await f.writeFile(fname, norm.bytes);
        writtenFiles.push(fname);
        clipMeta.push({ inputName: fname, width: norm.width, height: norm.height, probe: { hasAudio: false } });
      } else {
        const ext = safeExt(c.file, 'mp4');
        const fname = `clip_${i}.${ext}`;
        await f.writeFile(fname, await fetchFile(c.file));
        writtenFiles.push(fname);
        const probe = await probeVideoFile(f, fname, c.file);
        clipMeta.push({
          inputName: fname,
          width: probe.width || c.width,
          height: probe.height || c.height,
          probe,
        });
      }
    }

    const { width: targetW, height: targetH } = computeTargetDimensions(project, clipMeta);

    // Write external audio tracks
    const audioMeta = [];
    for (let j = 0; j < enabledAudioTracks.length; j++) {
      if (myEpoch !== jobEpoch) throw new Error('Processing cancelled.');
      const t = enabledAudioTracks[j];
      const ext = safeExt(t.file, 'mp3');
      const fname = `aud_${j}.${ext}`;
      await f.writeFile(fname, await fetchFile(t.file));
      writtenFiles.push(fname);
      audioMeta.push({ inputName: fname, track: t });
    }

    // Check if we can use the fast -c:v copy path for single H.264 MP4/MOV video with audio-only changes
    const single = clips.length === 1 && clips[0].type === 'video' ? clips[0] : null;
    const singleProbe = single ? clipMeta[0].probe : null;
    const singleSegs = single ? getVideoKeepSegments(single) : [];
    const singleFullSpan =
      single &&
      singleSegs.length === 1 &&
      singleSegs[0].start <= 0.05 &&
      Math.abs(singleSegs[0].end - single.duration) <= 0.08;

    const hasAnyGap = Boolean(
      project.useTimelinePositions &&
        (() => {
          let cur = 0;
          for (const c of clips) {
            const st = Math.max(cur, Number(c.timelineStart) || 0);
            if (st - cur > 0.03) return true;
            cur = st + getVideoKeepSegments(c).reduce((a, b) => a + (b.end - b.start), 0) / (c.speed || 1);
          }
          return false;
        })()
    );

    const canTryStreamCopy =
      Boolean(single) &&
      !hasAnyGap &&
      singleFullSpan &&
      ['mp4', 'mov', 'm4v'].includes(safeExt(single.file, '')) &&
      singleProbe?.videoCodec === 'h264' &&
      Math.abs((single.speed || 1) - 1) < 0.01 &&
      (single.rotation || 0) === 0 &&
      !single.flipH &&
      !single.flipV &&
      !single.crop?.enabled &&
      (project.settings?.resolution || 'auto') === 'auto' &&
      !project.crop?.enabled &&
      !hasActiveColorAdjust(project.colorAdjust) &&
      (!project.textOverlay?.enabled || !project.textOverlay?.text?.trim()) &&
      (project.settings?.fadeIn || 0) <= 0.02 &&
      (project.settings?.fadeOut || 0) <= 0.02;

    if (canTryStreamCopy) {
      const singleOrigVol = single.muted ? 0 : (single.volume ?? 1) * origMasterVol;
      const keepOrigAudio = Boolean(singleProbe.hasAudio && singleOrigVol > 0.005);

      if (!keepOrigAudio && enabledAudioTracks.length === 0) {
        onStatus?.('Muting audio (fast stream copy)...');
        const { code } = await runExec(
          f,
          ['-i', clipMeta[0].inputName, '-c:v', 'copy', '-an', '-movflags', '+faststart', outputName],
          single.duration,
          onProgress,
          myEpoch
        );
        if (code === 0) {
          onProgress?.(100);
          const outData = await f.readFile(outputName);
          return new Blob([outData.buffer], { type: 'video/mp4' });
        }
        try { await f.deleteFile(outputName); } catch {}
      } else if (enabledAudioTracks.length > 0) {
        onStatus?.('Applying audio with fast video stream copy...');
        const fastArgs = ['-i', clipMeta[0].inputName];
        const fcParts = [];
        const aLabels = [];

        if (keepOrigAudio) {
          const volPart = Math.abs(singleOrigVol - 1) > 0.01 ? `,volume=${singleOrigVol.toFixed(3)}` : '';
          fcParts.push(`[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${volPart}[origa]`);
          aLabels.push('[origa]');
        }

        for (let j = 0; j < audioMeta.length; j++) {
          const { track, inputName } = audioMeta[j];
          const tStart = Math.max(0, Number(track.trimStart) || 0);
          const tEnd = Math.max(tStart + 0.1, Number(track.trimEnd ?? track.duration) || 1);
          const usedLoop = Boolean(track.loop) && tStart <= 0.02 && tEnd >= (track.duration || tEnd) - 0.05;
          if (usedLoop) fastArgs.push('-stream_loop', '-1');
          fastArgs.push('-i', inputName);
          const built = buildAudioTrackFilter(track, j + 1, single.duration, `exta_${j}`);
          fcParts.push(built.chain);
          aLabels.push(`[exta_${j}]`);
        }

        if (aLabels.length === 1) {
          fcParts.push(`${aLabels[0]}anull[aout]`);
        } else {
          fcParts.push(
            `${aLabels.join('')}amix=inputs=${aLabels.length}:duration=longest:dropout_transition=0:normalize=0,atrim=0:${single.duration.toFixed(4)},asetpts=PTS-STARTPTS[aout]`
          );
        }

        fastArgs.push(
          '-filter_complex',
          fcParts.join('; '),
          '-map',
          '0:v',
          '-map',
          '[aout]',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-t',
          single.duration.toFixed(4),
          '-movflags',
          '+faststart',
          outputName
        );

        const { code } = await runExec(f, fastArgs, single.duration, onProgress, myEpoch);
        if (code === 0) {
          onProgress?.(100);
          const outData = await f.readFile(outputName);
          return new Blob([outData.buffer], { type: 'video/mp4' });
        }
        try { await f.deleteFile(outputName); } catch {}
      }
    }

    // --- Full Filter Complex Pipeline ---
    onStatus?.('Rendering video & mixing tracks...');

    const needsAudioInConcat = clips.some((c, idx) => {
      if (c.type !== 'video') return false;
      if (!clipMeta[idx].probe.hasAudio) return false;
      if (muteOriginal || c.muted) return false;
      return (c.volume ?? 1) * origMasterVol > 0.005;
    });

    const needsNormalize =
      hasAnyGap ||
      clips.length > 1 ||
      clips[0].type === 'image' ||
      (project.settings?.resolution || 'auto') !== 'auto' ||
      (clips[0].rotation || 0) !== 0 ||
      Boolean(project.textOverlay?.enabled && project.textOverlay?.text?.trim());

    const inputArgs = [];
    const filterParts = [];
    const clipOutDurs = [];
    let nextInputIdx = 0;

    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      const meta = clipMeta[i];
      const inIdx = nextInputIdx++;

      if (c.type === 'image') {
        const dur = Math.max(0.2, Number(c.duration) || 3);
        clipOutDurs.push(dur);
        inputArgs.push('-loop', '1', '-framerate', '30', '-t', dur.toFixed(4), '-i', meta.inputName);

        const oriented = getClipOrientedDimensions(c, meta);
        const rotFilters = buildRotateFlipFilters(c);
        let curLabel = `${inIdx}:v`;
        if (rotFilters.length > 0) {
          const rotLab = `irot_${i}`;
          filterParts.push(`[${curLabel}]${rotFilters.join(',')}[${rotLab}]`);
          curLabel = rotLab;
        }
        if (c.crop?.enabled && c.crop.boxNorm) {
          const croppedLab = `icrop_${i}`;
          appendClipCropStage(curLabel, croppedLab, c, oriented.width, oriented.height, filterParts, `icp_${i}`);
          curLabel = croppedLab;
        }

        const vf = [];
        const bgHex = ffmpegColorHex(c.bgColor || '#000000');
        if (c.fitMode === 'cover') {
          vf.push(
            `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase`,
            `crop=${targetW}:${targetH}`
          );
        } else {
          vf.push(
            `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease`,
            `pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:${bgHex}`
          );
        }
        vf.push('setsar=1', 'fps=30', 'format=yuv420p', 'setpts=PTS-STARTPTS', 'settb=AVTB');
        filterParts.push(`[${curLabel}]${vf.join(',')}[cv${i}]`);

        if (needsAudioInConcat) {
          filterParts.push(
            `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=0:${dur.toFixed(4)},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[ca${i}]`
          );
        }
      } else {
        inputArgs.push('-i', meta.inputName);
        const segs = getVideoKeepSegments(c);
        if (segs.length === 0) {
          throw new Error(`No video content left in "${c.name}" after trimming.`);
        }
        const oriented = getClipOrientedDimensions(c, meta);
        const speed = Math.max(0.25, Math.min(4, Number(c.speed) || 1));
        const clipVol = c.muted ? 0 : Math.max(0, Number(c.volume ?? 1)) * origMasterVol;
        let clipTotalDur = 0;

        const segVLabels = [];
        const segALabels = [];

        for (let sIdx = 0; sIdx < segs.length; sIdx++) {
          const seg = segs[sIdx];
          const segDur = (seg.end - seg.start) / speed;
          clipTotalDur += segDur;

          const vLab = segs.length === 1 ? `cv${i}` : `sv_${i}_${sIdx}`;
          const preFilters = [
            `trim=start=${seg.start.toFixed(4)}:end=${seg.end.toFixed(4)}`,
            'setpts=PTS-STARTPTS',
          ];
          if (Math.abs(speed - 1) > 0.005) {
            preFilters.push(`setpts=PTS/${speed.toFixed(4)}`);
          }
          preFilters.push(...buildRotateFlipFilters(c));

          let curSegLabel = `vpre_${i}_${sIdx}`;
          filterParts.push(`[${inIdx}:v]${preFilters.join(',')}[${curSegLabel}]`);

          if (c.crop?.enabled && c.crop.boxNorm) {
            const postCropLab = `vcrop_${i}_${sIdx}`;
            appendClipCropStage(
              curSegLabel,
              postCropLab,
              c,
              oriented.width,
              oriented.height,
              filterParts,
              `vcp_${i}_${sIdx}`
            );
            curSegLabel = postCropLab;
          }

          const postFilters = [];
          if (needsNormalize) {
            if (c.fitMode === 'cover') {
              postFilters.push(
                `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase`,
                `crop=${targetW}:${targetH}`
              );
            } else {
              postFilters.push(
                `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease`,
                `pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:black`
              );
            }
            postFilters.push('setsar=1', 'fps=30', 'format=yuv420p', 'settb=AVTB');
          } else {
            postFilters.push('format=yuv420p');
          }

          filterParts.push(`[${curSegLabel}]${postFilters.join(',')}[${vLab}]`);
          segVLabels.push(`[${vLab}]`);

          if (needsAudioInConcat) {
            const aLab = segs.length === 1 ? `ca${i}` : `sa_${i}_${sIdx}`;
            if (!meta.probe.hasAudio || clipVol <= 0.005) {
              filterParts.push(
                `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=0:${segDur.toFixed(4)},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[${aLab}]`
              );
            } else {
              const af = [
                `atrim=start=${seg.start.toFixed(4)}:end=${seg.end.toFixed(4)}`,
                'asetpts=PTS-STARTPTS',
                ...buildAtempoChain(speed),
              ];
              if (Math.abs(clipVol - 1) > 0.01) {
                af.push(`volume=${clipVol.toFixed(3)}`);
              }
              af.push('aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo');
              filterParts.push(`[${inIdx}:a]${af.join(',')}[${aLab}]`);
            }
            segALabels.push(`[${aLab}]`);
          }
        }

        clipOutDurs.push(clipTotalDur);

        if (segs.length > 1) {
          let concatStr = '';
          for (let sIdx = 0; sIdx < segs.length; sIdx++) {
            concatStr += segVLabels[sIdx];
            if (needsAudioInConcat) concatStr += segALabels[sIdx];
          }
          if (needsAudioInConcat) {
            filterParts.push(`${concatStr}concat=n=${segs.length}:v=1:a=1[cv${i}][ca${i}]`);
          } else {
            filterParts.push(`${concatStr}concat=n=${segs.length}:v=1:a=0[cv${i}]`);
          }
        }
      }
    }

    // Merge all clips (supporting empty space gaps when useTimelinePositions is true)
    const transition = project.settings?.transition || 'none';
    const reqTransDur = Math.max(0.2, Number(project.settings?.transitionDuration) || 0.5);
    let totalVideoDur = 0;

    if (hasAnyGap) {
      let cursor = 0;
      const seq = [];
      for (let i = 0; i < clips.length; i++) {
        const start = Math.max(cursor, Number(clips[i].timelineStart) || 0);
        const gapDur = start - cursor;
        if (gapDur > 0.03) {
          const gV = `vgap_${i}`;
          const gA = `agap_${i}`;
          filterParts.push(
            `color=c=black:s=${targetW}x${targetH}:r=30:d=${gapDur.toFixed(4)},setsar=1,format=yuv420p,settb=AVTB[${gV}]`
          );
          if (needsAudioInConcat) {
            filterParts.push(
              `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=0:${gapDur.toFixed(4)},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[${gA}]`
            );
          }
          seq.push({ v: `[${gV}]`, a: needsAudioInConcat ? `[${gA}]` : '', dur: gapDur });
          cursor += gapDur;
        }
        seq.push({ v: `[cv${i}]`, a: needsAudioInConcat ? `[ca${i}]` : '', dur: clipOutDurs[i] });
        cursor += clipOutDurs[i];
      }
      totalVideoDur = cursor;
      const concatInputs = seq.map((s) => `${s.v}${s.a}`).join('');
      if (needsAudioInConcat) {
        filterParts.push(`${concatInputs}concat=n=${seq.length}:v=1:a=1[vmerged][amerged]`);
      } else {
        filterParts.push(`${concatInputs}concat=n=${seq.length}:v=1:a=0[vmerged]`);
      }
    } else if (clips.length === 1) {
      totalVideoDur = clipOutDurs[0];
      filterParts.push('[cv0]null[vmerged]');
      if (needsAudioInConcat) filterParts.push('[ca0]anull[amerged]');
    } else if (transition === 'none') {
      totalVideoDur = clipOutDurs.reduce((a, b) => a + b, 0);
      let concatInputs = '';
      for (let i = 0; i < clips.length; i++) {
        concatInputs += `[cv${i}]`;
        if (needsAudioInConcat) concatInputs += `[ca${i}]`;
      }
      if (needsAudioInConcat) {
        filterParts.push(`${concatInputs}concat=n=${clips.length}:v=1:a=1[vmerged][amerged]`);
      } else {
        filterParts.push(`${concatInputs}concat=n=${clips.length}:v=1:a=0[vmerged]`);
      }
    } else {
      const xfadeMode = transition === 'fadeblack' ? 'fadeblack' : 'fade';
      let curV = 'cv0';
      let curA = 'ca0';
      let runningDur = clipOutDurs[0];

      for (let i = 1; i < clips.length; i++) {
        const d = Math.max(0.1, Math.min(reqTransDur, runningDur * 0.4, clipOutDurs[i] * 0.4));
        const offset = Math.max(0, runningDur - d);
        const outV = i === clips.length - 1 ? 'vmerged' : `vx_${i}`;
        filterParts.push(
          `[${curV}][cv${i}]xfade=transition=${xfadeMode}:duration=${d.toFixed(4)}:offset=${offset.toFixed(4)}[${outV}]`
        );
        curV = outV;

        if (needsAudioInConcat) {
          const outA = i === clips.length - 1 ? 'amerged' : `ax_${i}`;
          filterParts.push(`[${curA}][ca${i}]acrossfade=d=${d.toFixed(4)}:c1=tri:c2=tri[${outA}]`);
          curA = outA;
        }

        runningDur = offset + clipOutDurs[i];
      }
      totalVideoDur = runningDur;
    }

    // Post-merge video filters (Crop/Redact, Color Adjust, Text Overlay, Fade In/Out)
    let curVideoLabel = 'vmerged';
    let postW = targetW;
    let postH = targetH;

    if (project.crop?.enabled) {
      const crop = project.crop;
      const cx = Math.max(0, Math.min(Math.round(crop.x), targetW - 2));
      const cy = Math.max(0, Math.min(Math.round(crop.y), targetH - 2));
      const cw = makeEven(Math.min(Math.round(crop.w), targetW - cx), 2);
      const ch = makeEven(Math.min(Math.round(crop.h), targetH - cy), 2);

      if (crop.mode === 'keep') {
        filterParts.push(`[${curVideoLabel}]crop=${cw}:${ch}:${cx}:${cy}[vcrop]`);
        curVideoLabel = 'vcrop';
        postW = cw;
        postH = ch;
      } else if (crop.redactStyle === 'blur') {
        filterParts.push(
          `[${curVideoLabel}]split[vcb][vcc]`,
          `[vcc]crop=${cw}:${ch}:${cx}:${cy},boxblur=20:1[vcblur]`,
          `[vcb][vcblur]overlay=${cx}:${cy}[vcrop]`
        );
        curVideoLabel = 'vcrop';
      } else {
        const colHex = ffmpegColorHex(crop.color || '#000000');
        filterParts.push(
          `[${curVideoLabel}]drawbox=x=${cx}:y=${cy}:w=${cw}:h=${ch}:color=${colHex}@1.0:t=fill[vcrop]`
        );
        curVideoLabel = 'vcrop';
      }
    }

    const colorFilters = buildColorFilters(project.colorAdjust);
    if (colorFilters.length > 0) {
      filterParts.push(`[${curVideoLabel}]${colorFilters.join(',')}[vcol]`);
      curVideoLabel = 'vcol';
    }

    if (project.textOverlay?.enabled && project.textOverlay?.text?.trim()) {
      const overlayBytes = await renderTextOverlayPng(project.textOverlay, postW, postH);
      const overlayFile = 'text_overlay.png';
      await f.writeFile(overlayFile, overlayBytes);
      writtenFiles.push(overlayFile);
      const overlayInIdx = nextInputIdx++;
      inputArgs.push('-i', overlayFile);

      const tStart = Math.max(0, Number(project.textOverlay.startTime) || 0);
      const tEndRaw = Number(project.textOverlay.endTime);
      const hasRange =
        tStart > 0.05 || (Number.isFinite(tEndRaw) && tEndRaw > tStart && tEndRaw < totalVideoDur - 0.05);
      const enableExpr = hasRange
        ? `:enable='between(t,${tStart.toFixed(2)},${Math.min(totalVideoDur, tEndRaw || totalVideoDur).toFixed(2)})'`
        : '';
      filterParts.push(`[${curVideoLabel}][${overlayInIdx}:v]overlay=0:0${enableExpr}[vtext]`);
      curVideoLabel = 'vtext';
    }

    const pFadeIn = Math.max(0, Number(project.settings?.fadeIn) || 0);
    const pFadeOut = Math.max(0, Number(project.settings?.fadeOut) || 0);
    const vFadeFilters = [];
    if (pFadeIn > 0.02) {
      vFadeFilters.push(`fade=t=in:st=0:d=${Math.min(pFadeIn, totalVideoDur * 0.45).toFixed(3)}`);
    }
    if (pFadeOut > 0.02 && totalVideoDur > 0.2) {
      const dOut = Math.min(pFadeOut, totalVideoDur * 0.45);
      vFadeFilters.push(
        `fade=t=out:st=${Math.max(0, totalVideoDur - dOut).toFixed(4)}:d=${dOut.toFixed(3)}`
      );
    }
    if (vFadeFilters.length > 0) {
      filterParts.push(`[${curVideoLabel}]${vFadeFilters.join(',')}[vfinal]`);
      curVideoLabel = 'vfinal';
    } else {
      filterParts.push(`[${curVideoLabel}]format=yuv420p[vfinal]`);
      curVideoLabel = 'vfinal';
    }

    // External audio tracks
    const mixAudioLabels = [];
    if (needsAudioInConcat) {
      mixAudioLabels.push('[amerged]');
    }

    for (let j = 0; j < audioMeta.length; j++) {
      const { inputName, track } = audioMeta[j];
      const tStart = Math.max(0, Number(track.trimStart) || 0);
      const tEnd = Math.max(tStart + 0.1, Number(track.trimEnd ?? track.duration) || 1);
      const usedLoop = Boolean(track.loop) && tStart <= 0.02 && tEnd >= (track.duration || tEnd) - 0.05;
      const audIdx = nextInputIdx++;
      if (usedLoop) inputArgs.push('-stream_loop', '-1');
      inputArgs.push('-i', inputName);

      const built = buildAudioTrackFilter(track, audIdx, totalVideoDur, `exta_${j}`);
      filterParts.push(built.chain);
      mixAudioLabels.push(`[exta_${j}]`);
    }

    let hasFinalAudio = false;
    if (mixAudioLabels.length === 1) {
      hasFinalAudio = true;
      const aFade = [];
      if (pFadeIn > 0.02) aFade.push(`afade=t=in:st=0:d=${Math.min(pFadeIn, totalVideoDur * 0.45).toFixed(3)}`);
      if (pFadeOut > 0.02 && totalVideoDur > 0.2) {
        const dOut = Math.min(pFadeOut, totalVideoDur * 0.45);
        aFade.push(`afade=t=out:st=${Math.max(0, totalVideoDur - dOut).toFixed(4)}:d=${dOut.toFixed(3)}`);
      }
      if (aFade.length > 0) {
        filterParts.push(`${mixAudioLabels[0]}${aFade.join(',')}[afinal]`);
      } else {
        filterParts.push(`${mixAudioLabels[0]}anull[afinal]`);
      }
    } else if (mixAudioLabels.length > 1) {
      hasFinalAudio = true;
      const aFade = [];
      if (pFadeIn > 0.02) aFade.push(`afade=t=in:st=0:d=${Math.min(pFadeIn, totalVideoDur * 0.45).toFixed(3)}`);
      if (pFadeOut > 0.02 && totalVideoDur > 0.2) {
        const dOut = Math.min(pFadeOut, totalVideoDur * 0.45);
        aFade.push(`afade=t=out:st=${Math.max(0, totalVideoDur - dOut).toFixed(4)}:d=${dOut.toFixed(3)}`);
      }
      const postMix = aFade.length ? `,${aFade.join(',')}` : '';
      filterParts.push(
        `${mixAudioLabels.join('')}amix=inputs=${mixAudioLabels.length}:duration=longest:dropout_transition=0:normalize=0,atrim=0:${totalVideoDur.toFixed(4)},asetpts=PTS-STARTPTS${postMix}[afinal]`
      );
    }

    const crf = String(project.settings?.crf ?? 18);
    const execArgs = [
      ...inputArgs,
      '-filter_complex',
      filterParts.join('; '),
      '-map',
      `[${curVideoLabel}]`,
    ];

    if (hasFinalAudio) {
      execArgs.push('-map', '[afinal]');
    }

    execArgs.push(
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      crf,
      '-pix_fmt',
      'yuv420p'
    );

    if (hasFinalAudio) {
      execArgs.push('-c:a', 'aac', '-b:a', '192k');
    } else {
      execArgs.push('-an');
    }

    execArgs.push('-t', totalVideoDur.toFixed(4), '-movflags', '+faststart', outputName);

    const { code, logs } = await runExec(f, execArgs, totalVideoDur, onProgress, myEpoch);
    if (code !== 0) {
      const tail = logs.slice(-6).join(' | ');
      throw new Error(`FFmpeg export failed (code ${code}). ${tail}`);
    }

    onProgress?.(100);
    const data = await f.readFile(outputName);
    return new Blob([data.buffer], { type: 'video/mp4' });
  } finally {
    if (ffmpeg?.loaded) {
      for (const fname of writtenFiles) {
        try {
          await f.deleteFile(fname);
        } catch {
          // ignore cleanup errors
        }
      }
    }
  }
}

/**
 * Extracts & mixes all active project audio into an MP3 file.
 */
export async function exportAudioOnly(project, onProgress, onStatus) {
  if (!project?.clips?.length) {
    throw new Error('Add at least one clip first.');
  }
  const myEpoch = jobEpoch;
  const f = await initFFmpeg(onStatus);
  if (myEpoch !== jobEpoch) throw new Error('Processing cancelled.');

  const writtenFiles = [];
  const outputName = `audio_${Date.now()}.mp3`;
  writtenFiles.push(outputName);

  try {
    onStatus?.('Extracting & mixing audio...');
    onProgress?.(0);

    const rawClips = project.useTimelinePositions
      ? [...project.clips].sort((a, b) => (a.timelineStart || 0) - (b.timelineStart || 0))
      : project.clips;
    const clips = rawClips;
    const enabledAudioTracks = getActiveAudioTracks(project);
    const muteOriginal = Boolean(project.audio?.muteOriginalAudio);
    const origMasterVol = muteOriginal ? 0 : Math.max(0, Number(project.audio?.originalVolume ?? 1));

    const clipMeta = [];
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      if (c.type === 'video') {
        const fname = `aclip_${i}.${safeExt(c.file, 'mp4')}`;
        await f.writeFile(fname, await fetchFile(c.file));
        writtenFiles.push(fname);
        const probe = await probeVideoFile(f, fname, c.file);
        clipMeta.push({ inputName: fname, probe });
      } else {
        clipMeta.push({ inputName: null, probe: { hasAudio: false } });
      }
    }

    const hasOrigAudio = clips.some(
      (c, i) =>
        c.type === 'video' &&
        clipMeta[i].probe.hasAudio &&
        !muteOriginal &&
        !c.muted &&
        (c.volume ?? 1) * origMasterVol > 0.005
    );

    if (!hasOrigAudio && enabledAudioTracks.length === 0) {
      throw new Error('No unmuted audio source to extract.');
    }

    const inputArgs = [];
    const filterParts = [];
    const clipDurs = [];
    let nextIdx = 0;

    if (hasOrigAudio) {
      const concatA = [];
      for (let i = 0; i < clips.length; i++) {
        const c = clips[i];
        if (c.type === 'image') {
          const dur = Math.max(0.2, Number(c.duration) || 3);
          clipDurs.push(dur);
          filterParts.push(
            `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=0:${dur.toFixed(4)},asetpts=PTS-STARTPTS[ca${i}]`
          );
          concatA.push(`[ca${i}]`);
        } else {
          const inIdx = nextIdx++;
          inputArgs.push('-i', clipMeta[i].inputName);
          const segs = getVideoKeepSegments(c);
          const speed = Math.max(0.25, Math.min(4, Number(c.speed) || 1));
          const clipVol = c.muted ? 0 : Math.max(0, Number(c.volume ?? 1)) * origMasterVol;
          let durSum = 0;
          const segLabs = [];
          for (let sIdx = 0; sIdx < segs.length; sIdx++) {
            const s = segs[sIdx];
            const sd = (s.end - s.start) / speed;
            durSum += sd;
            const lab = `sa_${i}_${sIdx}`;
            if (!clipMeta[i].probe.hasAudio || clipVol <= 0.005) {
              filterParts.push(
                `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=0:${sd.toFixed(4)},asetpts=PTS-STARTPTS[${lab}]`
              );
            } else {
              const af = [
                `atrim=start=${s.start.toFixed(4)}:end=${s.end.toFixed(4)}`,
                'asetpts=PTS-STARTPTS',
                ...buildAtempoChain(speed),
              ];
              if (Math.abs(clipVol - 1) > 0.01) af.push(`volume=${clipVol.toFixed(3)}`);
              af.push('aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo');
              filterParts.push(`[${inIdx}:a]${af.join(',')}[${lab}]`);
            }
            segLabs.push(`[${lab}]`);
          }
          clipDurs.push(durSum);
          if (segLabs.length === 1) {
            concatA.push(segLabs[0]);
          } else {
            filterParts.push(`${segLabs.join('')}concat=n=${segLabs.length}:v=0:a=1[ca${i}]`);
            concatA.push(`[ca${i}]`);
          }
        }
      }
      if (concatA.length === 1) {
        filterParts.push(`${concatA[0]}anull[amerged]`);
      } else {
        filterParts.push(`${concatA.join('')}concat=n=${concatA.length}:v=0:a=1[amerged]`);
      }
    } else {
      for (const c of clips) {
        if (c.type === 'image') clipDurs.push(Math.max(0.2, Number(c.duration) || 3));
        else {
          const segs = getVideoKeepSegments(c);
          const speed = Math.max(0.25, Math.min(4, Number(c.speed) || 1));
          clipDurs.push(segs.reduce((a, b) => a + (b.end - b.start), 0) / speed);
        }
      }
    }

    const totalDur = clipDurs.reduce((a, b) => a + b, 0);
    const mixLabels = hasOrigAudio ? ['[amerged]'] : [];

    for (let j = 0; j < enabledAudioTracks.length; j++) {
      const t = enabledAudioTracks[j];
      const fname = `aaud_${j}.${safeExt(t.file, 'mp3')}`;
      await f.writeFile(fname, await fetchFile(t.file));
      writtenFiles.push(fname);
      const tStart = Math.max(0, Number(t.trimStart) || 0);
      const tEnd = Math.max(tStart + 0.1, Number(t.trimEnd ?? t.duration) || 1);
      const usedLoop = Boolean(t.loop) && tStart <= 0.02 && tEnd >= (t.duration || tEnd) - 0.05;
      const aIdx = nextIdx++;
      if (usedLoop) inputArgs.push('-stream_loop', '-1');
      inputArgs.push('-i', fname);
      const built = buildAudioTrackFilter(t, aIdx, totalDur, `exta_${j}`);
      filterParts.push(built.chain);
      mixLabels.push(`[exta_${j}]`);
    }

    if (mixLabels.length === 1) {
      filterParts.push(`${mixLabels[0]}anull[afinal]`);
    } else {
      filterParts.push(
        `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=0:normalize=0,atrim=0:${totalDur.toFixed(4)},asetpts=PTS-STARTPTS[afinal]`
      );
    }

    const { code, logs } = await runExec(
      f,
      [
        ...inputArgs,
        '-filter_complex',
        filterParts.join('; '),
        '-map',
        '[afinal]',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '192k',
        outputName,
      ],
      totalDur,
      onProgress,
      myEpoch
    );
    if (code !== 0) {
      throw new Error(`Audio export failed (code ${code}): ${logs.slice(-4).join(' | ')}`);
    }
    onProgress?.(100);
    const data = await f.readFile(outputName);
    return new Blob([data.buffer], { type: 'audio/mpeg' });
  } finally {
    if (ffmpeg?.loaded) {
      for (const fname of writtenFiles) {
        try { await f.deleteFile(fname); } catch {}
      }
    }
  }
}

/**
 * Legacy Classic Mode: Fast single-video crop or solid/blur redaction (matching original v1 pipeline).
 */
export async function processVideoCrop(file, cropData, onProgress) {
  const myEpoch = ++jobEpoch;
  const f = await initFFmpeg();
  const inputName = `classic_in.${safeExt(file, 'mp4')}`;
  const outputName = `classic_out_${Date.now()}.mp4`;

  await f.writeFile(inputName, await fetchFile(file));
  try {
    let filter = '';
    if (cropData.mode === 'keep') {
      filter = `crop=${cropData.w}:${cropData.h}:${cropData.x}:${cropData.y}`;
    } else if (cropData.redactStyle === 'blur') {
      filter = `[0:v]crop=${cropData.w}:${cropData.h}:${cropData.x}:${cropData.y},boxblur=20:1[b];[0:v][b]overlay=${cropData.x}:${cropData.y}`;
    } else {
      filter = `drawbox=x=${cropData.x}:y=${cropData.y}:w=${cropData.w}:h=${cropData.h}:color=${cropData.color}@1.0:t=fill`;
    }

    const { code } = await runExec(
      f,
      ['-i', inputName, '-filter_complex', filter, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-c:a', 'copy', outputName],
      0,
      onProgress,
      myEpoch
    );
    if (code !== 0) {
      throw new Error(`FFmpeg crop failed with code ${code}. See console for details.`);
    }
    onProgress?.(100);
    const data = await f.readFile(outputName);
    return new Blob([data.buffer], { type: 'video/mp4' });
  } finally {
    if (ffmpeg?.loaded) {
      try { await f.deleteFile(inputName); } catch {}
      try { await f.deleteFile(outputName); } catch {}
    }
  }
}

/**
 * Legacy Classic Mode: Multi-region cut or extract single-video trim (matching original v1 pipeline).
 */
export async function processVideoTrim(file, trimData, videoDuration, onProgress) {
  const myEpoch = ++jobEpoch;
  const f = await initFFmpeg();
  const inputName = `classic_trim_in.${safeExt(file, 'mp4')}`;
  const outputName = `classic_trim_out_${Date.now()}.mp4`;

  await f.writeFile(inputName, await fetchFile(file));
  try {
    const regions = [...trimData.regions].sort((a, b) => a.start - b.start);
    let keepRegions = [];
    if (trimData.mode === 'keep') {
      keepRegions = regions;
    } else {
      let currentStart = 0;
      for (const r of regions) {
        if (r.start > currentStart) keepRegions.push({ start: currentStart, end: r.start });
        currentStart = Math.max(currentStart, r.end);
      }
      if (currentStart < videoDuration) keepRegions.push({ start: currentStart, end: videoDuration });
    }
    keepRegions = keepRegions.filter((r) => r.end > r.start);
    if (!keepRegions.length) throw new Error('No video content left after trimming.');

    const buildArgs = (withAudio) => {
      let filterComplex = '';
      let concatInputs = '';
      for (let i = 0; i < keepRegions.length; i++) {
        const r = keepRegions[i];
        filterComplex += `[0:v]trim=start=${r.start}:end=${r.end},setpts=PTS-STARTPTS[v${i}]; `;
        if (withAudio) {
          filterComplex += `[0:a]atrim=start=${r.start}:end=${r.end},asetpts=PTS-STARTPTS[a${i}]; `;
          concatInputs += `[v${i}][a${i}]`;
        } else {
          concatInputs += `[v${i}]`;
        }
      }
      filterComplex += withAudio
        ? `${concatInputs}concat=n=${keepRegions.length}:v=1:a=1[outv][outa]`
        : `${concatInputs}concat=n=${keepRegions.length}:v=1:a=0[outv]`;

      const args = ['-i', inputName, '-filter_complex', filterComplex, '-map', '[outv]'];
      if (withAudio) args.push('-map', '[outa]');
      args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18');
      if (withAudio) args.push('-c:a', 'aac'); else args.push('-an');
      args.push(outputName);
      return args;
    };

    let { code } = await runExec(f, buildArgs(true), videoDuration, onProgress, myEpoch);
    if (code !== 0) {
      try { await f.deleteFile(outputName); } catch {}
      ({ code } = await runExec(f, buildArgs(false), videoDuration, onProgress, myEpoch));
    }
    if (code !== 0) throw new Error(`FFmpeg trim failed with code ${code}. See console for details.`);
    onProgress?.(100);
    const data = await f.readFile(outputName);
    return new Blob([data.buffer], { type: 'video/mp4' });
  } finally {
    if (ffmpeg?.loaded) {
      try { await f.deleteFile(inputName); } catch {}
      try { await f.deleteFile(outputName); } catch {}
    }
  }
}

/**
 * Extract audio track from any video/media file using FFmpeg WASM (100% offline).
 * Supports MP3, WAV (or 16kHz mono WAV), and M4A (with optional trim range).
 */
export async function extractAudioFromVideoFile(file, options = {}, onProgress, onStatus) {
  const {
    format = 'mp3',
    startTime = 0,
    endTime = null,
    bitrate = '192k',
    mono16k = false,
    normalize = false,
  } = options;

  const myEpoch = ++jobEpoch;
  const f = await initFFmpeg(onStatus);
  const inputName = `aextract_in_${Date.now()}.${safeExt(file, 'mp4')}`;
  const outExt = format === 'wav' ? 'wav' : format === 'm4a' ? 'm4a' : 'mp3';
  const outputName = `aextract_out_${Date.now()}.${outExt}`;

  await f.writeFile(inputName, await fetchFile(file));

  try {
    onStatus?.('Inspecting media audio stream...');
    const probe = await probeVideoFile(f, inputName, file);
    if (!probe.hasAudio) {
      throw new Error('No audio track was found inside this file.');
    }

    const totalDur = probe.duration || 0;
    const safeStart = Math.max(0, Number(startTime) || 0);
    const safeEnd =
      endTime != null && Number.isFinite(Number(endTime)) && Number(endTime) > safeStart
        ? Math.min(Number(endTime), totalDur || Number(endTime))
        : totalDur || null;
    const clipDur = safeEnd != null ? Math.max(0.1, safeEnd - safeStart) : 0;
    const isTrimmed = safeStart > 0.02 || (safeEnd != null && totalDur > 0 && safeEnd < totalDur - 0.05);

    const buildArgs = (allowStreamCopy) => {
      const args = [];
      if (isTrimmed && safeStart > 0) {
        args.push('-ss', safeStart.toFixed(3));
      }
      args.push('-i', inputName);
      if (isTrimmed && safeEnd != null) {
        args.push('-t', clipDur.toFixed(3));
      }
      args.push('-vn');

      const afList = [];
      if (normalize) afList.push('dynaudnorm');

      if (outExt === 'wav') {
        if (afList.length) args.push('-af', afList.join(','));
        args.push('-c:a', 'pcm_s16le');
        if (mono16k) args.push('-ar', '16000', '-ac', '1');
        else args.push('-ar', '44100', '-ac', '2');
      } else if (outExt === 'm4a') {
        if (allowStreamCopy && !isTrimmed && !normalize) {
          args.push('-c:a', 'copy');
        } else {
          if (afList.length) args.push('-af', afList.join(','));
          args.push('-c:a', 'aac', '-b:a', bitrate);
        }
      } else {
        if (afList.length) args.push('-af', afList.join(','));
        args.push('-c:a', 'libmp3lame', '-b:a', bitrate, '-ar', '44100', '-ac', '2');
      }

      args.push(outputName);
      return args;
    };

    onStatus?.(`Extracting ${outExt.toUpperCase()} audio locally...`);
    let { code, logs } = await runExec(f, buildArgs(true), clipDur || totalDur || 10, onProgress, myEpoch);
    if (code !== 0 && outExt === 'm4a') {
      try { await f.deleteFile(outputName); } catch {}
      ({ code, logs } = await runExec(f, buildArgs(false), clipDur || totalDur || 10, onProgress, myEpoch));
    }
    if (code !== 0) {
      throw new Error(`Audio extraction failed (code ${code}): ${logs.slice(-4).join(' | ')}`);
    }

    onProgress?.(100);
    const data = await f.readFile(outputName);
    const mime =
      outExt === 'wav' ? 'audio/wav' : outExt === 'm4a' ? 'audio/mp4' : 'audio/mpeg';
    const baseName = String(file?.name || 'audio').replace(/\.[^.]+$/, '') || 'audio';
    const filename = `${baseName}-extracted.${outExt}`;
    const blob = new Blob([data.buffer], { type: mime });
    return { blob, filename, mime, format: outExt, duration: clipDur || totalDur };
  } finally {
    if (ffmpeg?.loaded) {
      try { await f.deleteFile(inputName); } catch {}
      try { await f.deleteFile(outputName); } catch {}
    }
  }
}

/**
 * Fallback decoder for Whisper: converts any video/audio file into 16kHz mono Float32Array PCM.
 */
export async function decodeMediaTo16kPcmViaFFmpeg(file, onProgress, onStatus) {
  const myEpoch = ++jobEpoch;
  const f = await initFFmpeg(onStatus);
  const inputName = `whisper_in_${Date.now()}.${safeExt(file, 'mp4')}`;
  const outputName = `whisper_out_${Date.now()}.f32`;
  await f.writeFile(inputName, await fetchFile(file));

  try {
    const probe = await probeVideoFile(f, inputName, file);
    if (!probe.hasAudio) {
      throw new Error('No audio track was found inside this file.');
    }
    onStatus?.('Preparing 16kHz mono audio for AI transcription...');
    const { code, logs } = await runExec(
      f,
      ['-i', inputName, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', outputName],
      probe.duration || 10,
      onProgress,
      myEpoch
    );
    if (code !== 0) {
      throw new Error(`Audio decode failed (code ${code}): ${logs.slice(-4).join(' | ')}`);
    }
    const data = await f.readFile(outputName);
    const copy = new Uint8Array(data).buffer;
    return {
      pcm: new Float32Array(copy),
      duration: probe.duration || data.byteLength / (4 * 16000),
    };
  } finally {
    if (ffmpeg?.loaded) {
      try { await f.deleteFile(inputName); } catch {}
      try { await f.deleteFile(outputName); } catch {}
    }
  }
}

/**
 * Convert an in-memory WAV Blob (e.g., from AI TTS) into compressed MP3 via FFmpeg WASM.
 */
export async function convertWavBlobToMp3(wavBlob, bitrate = '192k', onProgress, onStatus) {
  const myEpoch = ++jobEpoch;
  const f = await initFFmpeg(onStatus);
  const inputName = `tts_in_${Date.now()}.wav`;
  const outputName = `tts_out_${Date.now()}.mp3`;
  await f.writeFile(inputName, await fetchFile(wavBlob));

  try {
    onStatus?.('Encoding AI audio to MP3...');
    const { code, logs } = await runExec(
      f,
      ['-i', inputName, '-c:a', 'libmp3lame', '-b:a', bitrate, outputName],
      10,
      onProgress,
      myEpoch
    );
    if (code !== 0) {
      throw new Error(`MP3 encoding failed (code ${code}): ${logs.slice(-4).join(' | ')}`);
    }
    const data = await f.readFile(outputName);
    return new Blob([data.buffer], { type: 'audio/mpeg' });
  } finally {
    if (ffmpeg?.loaded) {
      try { await f.deleteFile(inputName); } catch {}
      try { await f.deleteFile(outputName); } catch {}
    }
  }
}
