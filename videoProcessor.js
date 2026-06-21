import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import corePath from '@ffmpeg/core?url';
import wasmPath from '@ffmpeg/core/wasm?url';

let ffmpeg = null;
let ffmpegLoading = null;

export async function initFFmpeg(onProgress) {
  if (ffmpeg?.loaded) return ffmpeg;

  if (!ffmpegLoading) {
    ffmpegLoading = (async () => {
      const instance = new FFmpeg();

      instance.on('progress', ({ progress }) => {
        onProgress?.(Math.round(progress * 100));
      });

      instance.on('log', ({ message }) => {
        console.log('[FFmpeg]', message);
      });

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
    console.error('FFmpeg load error:', err);
    const errMsg = err?.message || String(err);
    throw new Error('Failed to load FFmpeg core: ' + errMsg);
  }
}

function getInputName(file) {
  const ext = file.name?.split('.').pop()?.toLowerCase();
  if (ext && ['mp4', 'webm', 'mov', 'mkv', 'avi'].includes(ext)) {
    return `input.${ext}`;
  }
  return 'input.mp4';
}


export async function processVideoCrop(file, cropData, onProgress) {
  const f = await initFFmpeg(onProgress);
  const inputName = getInputName(file);
  const outputName = 'output.mp4';

  await f.writeFile(inputName, await fetchFile(file));

  let filter = '';
  if (cropData.mode === 'keep') {
    filter = `crop=${cropData.w}:${cropData.h}:${cropData.x}:${cropData.y}`;
  } else if (cropData.mode === 'remove') {
    if (cropData.redactStyle === 'blur') {
      filter = `[0:v]crop=${cropData.w}:${cropData.h}:${cropData.x}:${cropData.y},boxblur=20:1[b];[0:v][b]overlay=${cropData.x}:${cropData.y}`;
    } else {
      filter = `drawbox=x=${cropData.x}:y=${cropData.y}:w=${cropData.w}:h=${cropData.h}:color=${cropData.color}@1.0:t=fill`;
    }
  }

  const ret = await f.exec([
    '-i', inputName,
    '-filter_complex', filter,
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-crf', '18',
    '-c:a', 'copy',
    outputName,
  ]);

  if (ret !== 0) {
    throw new Error(`FFmpeg crop failed with code ${ret}. See console for details.`);
  }

  const data = await f.readFile(outputName);

  await f.deleteFile(inputName);
  await f.deleteFile(outputName);

  return new Blob([data.buffer], { type: 'video/mp4' });
}

export async function processVideoTrim(file, trimData, videoDuration, onProgress) {
  const f = await initFFmpeg(onProgress);
  const inputName = getInputName(file);
  const outputName = 'output.mp4';

  await f.writeFile(inputName, await fetchFile(file));

  const regions = [...trimData.regions].sort((a, b) => a.start - b.start);

  let keepRegions = [];

  if (trimData.mode === 'keep') {
    keepRegions = regions;
  } else {
    let currentStart = 0;
    for (const r of regions) {
      if (r.start > currentStart) {
        keepRegions.push({ start: currentStart, end: r.start });
      }
      currentStart = Math.max(currentStart, r.end);
    }
    if (currentStart < videoDuration) {
      keepRegions.push({ start: currentStart, end: videoDuration });
    }
  }

  keepRegions = keepRegions.filter((r) => r.end > r.start);

  if (keepRegions.length === 0) {
    throw new Error('No video content left after trimming.');
  }

  // Build filter complex — try with audio first, fall back to video-only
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

    if (withAudio) {
      filterComplex += `${concatInputs}concat=n=${keepRegions.length}:v=1:a=1[outv][outa]`;
    } else {
      filterComplex += `${concatInputs}concat=n=${keepRegions.length}:v=1:a=0[outv]`;
    }

    const args = ['-i', inputName, '-filter_complex', filterComplex, '-map', '[outv]'];
    if (withAudio) args.push('-map', '[outa]');
    args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18');
    if (withAudio) args.push('-c:a', 'aac'); else args.push('-an');
    args.push(outputName);
    return args;
  };

  // Try with audio first
  let ret = await f.exec(buildArgs(true));

  // If failed (e.g. no audio stream), retry without audio
  if (ret !== 0) {
    console.warn('Trim with audio failed, retrying without audio...');
    try { await f.deleteFile(outputName); } catch {}
    ret = await f.exec(buildArgs(false));
  }

  if (ret !== 0) {
    throw new Error(`FFmpeg trim failed with code ${ret}. See console for details.`);
  }

  const data = await f.readFile(outputName);

  await f.deleteFile(inputName);
  await f.deleteFile(outputName);

  return new Blob([data.buffer], { type: 'video/mp4' });
}
