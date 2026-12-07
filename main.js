import './style.css';
import {
  classifyMediaFile,
  encodePcmChunksToWav,
  formatFileSize,
  formatTime,
  getClipEffectiveDuration,
  getTimelineLayout,
  inspectAudioFile,
  inspectImageFile,
  inspectVideoFile,
  makeEven,
  parseTime,
} from './mediaUtils.js';
import { TimelinePreviewPlayer } from './previewPlayer.js';
import { cancelFFmpeg, exportAudioOnly, exportProject } from './videoProcessor.js';

document.addEventListener('DOMContentLoaded', () => {
  // --- Core DOM Refs ---
  const uploadZone = document.getElementById('upload-zone');
  const fileInput = document.getElementById('file-input');
  const addVideoInput = document.getElementById('add-video-input');
  const addImageInput = document.getElementById('add-image-input');
  const addAudioInput = document.getElementById('add-audio-input');
  const browseFilesBtn = document.getElementById('browse-files-btn');

  const workspace = document.getElementById('editor-workspace');
  const resultWorkspace = document.getElementById('result-workspace');
  const topbarEditorActions = document.getElementById('topbar-editor-actions');
  const projectSummaryPill = document.getElementById('project-summary-pill');
  const editAgainBtn = document.getElementById('edit-again-btn');

  const mainVideo = document.getElementById('main-video');
  const mainImage = document.getElementById('main-image');
  const stageMediaWrapper = document.getElementById('stage-media-wrapper');
  const cropFrameEl = document.getElementById('media-crop-frame');
  const transformLayerEl = document.getElementById('media-transform-layer');
  const redactBoxEl = document.getElementById('redact-preview-box');
  const textPreviewOverlay = document.getElementById('text-preview-overlay');
  const cropCanvas = document.getElementById('crop-canvas');

  const restartBtn = document.getElementById('player-restart-btn');
  const playBtn = document.getElementById('player-play-btn');
  const playIconSvg = document.getElementById('play-icon-svg');
  const pauseIconSvg = document.getElementById('pause-icon-svg');
  const timeReadout = document.getElementById('player-time-readout');
  const playerScrubber = document.getElementById('player-scrubber');
  const scrubberSegments = document.getElementById('scrubber-segments');
  const activeClipBadge = document.getElementById('player-active-clip-badge');
  const playerMuteBtn = document.getElementById('player-mute-btn');
  const playerMuteLabel = document.getElementById('player-mute-label');
  const recordVoiceBtn = document.getElementById('record-voice-btn');
  const recordVoiceLabel = document.getElementById('record-voice-label');
  const cancelVoiceBtn = document.getElementById('cancel-voice-btn');
  const panelRecordVoiceBtn = document.getElementById('panel-record-voice-btn');
  const muteDuringRecordCheckbox = document.getElementById('mute-during-record');
  const recordStatusText = document.getElementById('record-status-text');

  const resultVideo = document.getElementById('result-video');
  const resultAudio = document.getElementById('result-audio');
  const resultMeta = document.getElementById('result-meta');
  const downloadBtn = document.getElementById('download-btn');
  const backToEditorBtn = document.getElementById('back-to-editor-btn');
  const continueEditingBtn = document.getElementById('continue-editing-btn');

  const processingOverlay = document.getElementById('processing-overlay');
  const progressStatus = document.getElementById('progress-status');
  const progressBarFill = document.getElementById('progress-bar-fill');
  const progressText = document.getElementById('progress-text');
  const cancelProcessingBtn = document.getElementById('cancel-processing-btn');

  // --- Project State ---
  let nextUid = 1;
  const uid = () => nextUid++;

  const createDefaultClipCrop = () => ({
    enabled: false,
    mode: 'keep',
    redactStyle: 'color',
    color: '#000000',
    aspect: 'free',
    boxNorm: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
  });

  const ensureClipCrop = (clip) => {
    if (!clip) return createDefaultClipCrop();
    if (!clip.crop) clip.crop = createDefaultClipCrop();
    if (!clip.crop.boxNorm) clip.crop.boxNorm = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
    return clip.crop;
  };

  const createInitialProject = () => ({
    clips: [],
    audioTracks: [],
    audio: {
      muteOriginalAudio: false,
      originalVolume: 1,
    },
    colorAdjust: {
      preset: 'none',
      brightness: 0,
      contrast: 1,
      saturation: 1,
    },
    textOverlay: {
      enabled: false,
      text: '',
      fontSize: 42,
      color: '#ffffff',
      bgColor: '#000000',
      bgOpacity: 0.55,
      xPercent: 50,
      yPercent: 85,
      bold: true,
      shadow: true,
    },
    settings: {
      resolution: 'auto',
      transition: 'none',
      transitionDuration: 0.5,
      crf: 18,
      fadeIn: 0,
      fadeOut: 0,
    },
  });

  let project = createInitialProject();
  let selectedClipId = null;
  let selectedAudioTrackId = null;
  let pendingImageInsertIndex = null;
  let currentTab = 'merge-panel';
  let currentDockTab = 'timeline';
  let touchedRegions = new Set();

  // Crop canvas box state
  let cropBox = { x: 60, y: 40, w: 220, h: 160 };
  let isDraggingCrop = false;
  let isResizingCrop = false;
  let isDrawingNewCrop = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let newCropStartX = 0;
  let newCropStartY = 0;
  let resizeHandle = '';
  let initialCropBox = null;

  // Export result state
  let currentResultBlob = null;
  let currentResultType = 'video'; // 'video' | 'audio'
  let currentResultUrl = '';

  // Voiceover recording state: 'idle' | 'armed' | 'recording' | 'paused'
  let recordState = 'idle';
  let recordingStream = null;
  let recAudioCtx = null;
  let recSourceNode = null;
  let recProcessorNode = null;
  let recSilentGain = null;
  let pcmChunks = [];
  let totalCapturedSamples = 0;
  let recordStartOffset = 0;
  let recordTimerId = null;
  let prevMuteBeforeRecord = null;
  let voiceoverCounter = 1;

  // --- Preview Player ---
  const player = new TimelinePreviewPlayer({
    videoEl: mainVideo,
    imageEl: mainImage,
    mediaWrapperEl: stageMediaWrapper,
    cropFrameEl,
    transformLayerEl,
    redactBoxEl,
    textOverlayEl: textPreviewOverlay,
    onTimeUpdate: (cur, total, activeItem) => {
      timeReadout.textContent = `${formatTime(cur, true)} / ${formatTime(total, true)}`;
      if (!isScrubbing) {
        playerScrubber.max = Math.max(0.1, total);
        playerScrubber.value = cur;
      }
      if (activeItem) {
        activeClipBadge.textContent = `#${activeItem.index + 1} ${activeItem.clip.type === 'image' ? 'Image' : 'Video'}`;
      }
    },
    onPlayStateChange: (playing) => {
      playIconSvg.classList.toggle('hidden', playing);
      pauseIconSvg.classList.toggle('hidden', !playing);
      handlePlaybackStateForRecording(playing);
    },
    onClipChange: (clip) => {
      if (selectedClipId !== clip.id) {
        selectedClipId = clip.id;
        renderTimelineClips();
        renderScrubberSegments();
        renderClipInspector();
        renderTrimRegions();
      }
      syncCropPanel();
      if (currentTab === 'crop-panel') {
        syncCropBoxFromClip();
        drawCropBox();
      }
    },
    onPlaybackEnded: () => {
      if (recordState === 'recording' || recordState === 'paused') {
        if (totalCapturedSamples > 0) {
          finalizeAndSaveVoiceRecording();
        } else {
          cancelVoiceRecording();
        }
      }
    },
  });

  function getSelectedClip() {
    if (!project.clips.length) return null;
    return project.clips.find((c) => c.id === selectedClipId) || project.clips[0];
  }

  function getSelectedVideoClip() {
    const sel = getSelectedClip();
    if (sel?.type === 'video') return sel;
    return project.clips.find((c) => c.type === 'video') || null;
  }

  // --- File Ingestion ---
  browseFilesBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });

  uploadZone.addEventListener('click', (e) => {
    if (e.target !== fileInput && e.target !== browseFilesBtn) {
      fileInput.click();
    }
  });

  uploadZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadZone.classList.add('dragover');
  });

  uploadZone.addEventListener('dragleave', () => {
    uploadZone.classList.remove('dragover');
  });

  uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('dragover');
    if (e.dataTransfer.files.length) {
      handleMediaFiles(Array.from(e.dataTransfer.files));
    }
  });

  // Also allow dropping files directly onto the open editor workspace
  workspace.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
    }
  });
  workspace.addEventListener('drop', (e) => {
    if (e.dataTransfer?.files?.length) {
      e.preventDefault();
      handleMediaFiles(Array.from(e.dataTransfer.files));
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
      handleMediaFiles(Array.from(e.target.files));
      fileInput.value = '';
    }
  });

  addVideoInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
      handleMediaFiles(Array.from(e.target.files), { expectedType: 'video' });
      addVideoInput.value = '';
    }
  });

  addImageInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
      handleMediaFiles(Array.from(e.target.files), {
        expectedType: 'image',
        insertAt: pendingImageInsertIndex,
      });
      pendingImageInsertIndex = null;
      addImageInput.value = '';
    }
  });

  addAudioInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
      handleMediaFiles(Array.from(e.target.files), { expectedType: 'audio' });
      addAudioInput.value = '';
    }
  });

  document.getElementById('top-add-video-btn').addEventListener('click', () => addVideoInput.click());
  document.getElementById('dock-add-video-btn').addEventListener('click', () => addVideoInput.click());

  document.getElementById('top-add-image-btn').addEventListener('click', () => {
    pendingImageInsertIndex = null;
    addImageInput.click();
  });
  document.getElementById('dock-add-image-btn').addEventListener('click', () => {
    pendingImageInsertIndex = null;
    addImageInput.click();
  });
  document.getElementById('dock-insert-image-btn').addEventListener('click', () => {
    const idx = project.clips.findIndex((c) => c.id === selectedClipId);
    pendingImageInsertIndex = idx >= 0 ? idx + 1 : project.clips.length;
    addImageInput.click();
  });

  document.getElementById('top-add-audio-btn').addEventListener('click', () => addAudioInput.click());
  document.getElementById('dock-add-audio-btn').addEventListener('click', () => addAudioInput.click());
  document.getElementById('panel-add-audio-btn').addEventListener('click', () => addAudioInput.click());

  async function handleMediaFiles(files, opts = {}) {
    const newClips = [];
    const newAudio = [];
    const errors = [];

    for (const file of files) {
      const kind = classifyMediaFile(file) || opts.expectedType;
      if (!kind) {
        errors.push(`Unsupported file: ${file.name}`);
        continue;
      }

      try {
        if (kind === 'video') {
          const meta = await inspectVideoFile(file);
          newClips.push({
            id: uid(),
            type: 'video',
            file,
            name: file.name,
            url: meta.url,
            thumbnailUrl: meta.thumbnailUrl,
            duration: meta.duration,
            width: meta.width,
            height: meta.height,
            trimStart: 0,
            trimEnd: meta.duration,
            cutMode: 'remove',
            cutRegions: [],
            muted: false,
            volume: 1,
            speed: 1,
            rotation: 0,
            flipH: false,
            flipV: false,
            fitMode: 'contain',
            crop: createDefaultClipCrop(),
          });
        } else if (kind === 'image') {
          const meta = await inspectImageFile(file);
          newClips.push({
            id: uid(),
            type: 'image',
            file,
            name: file.name,
            url: meta.url,
            thumbnailUrl: meta.thumbnailUrl,
            duration: 3,
            width: meta.width,
            height: meta.height,
            fitMode: 'contain',
            bgColor: '#000000',
            rotation: 0,
            flipH: false,
            flipV: false,
            crop: createDefaultClipCrop(),
          });
        } else if (kind === 'audio') {
          const meta = await inspectAudioFile(file);
          newAudio.push({
            id: uid(),
            file,
            name: file.name,
            url: meta.url,
            duration: meta.duration,
            enabled: true,
            volume: 1,
            startOffset: 0,
            trimStart: 0,
            trimEnd: meta.duration,
            loop: false,
            fitToVideo: true,
            fadeIn: 0,
            fadeOut: 0,
          });
        }
      } catch (err) {
        errors.push(err.message || `Failed to load ${file.name}`);
      }
    }

    if (errors.length) {
      alert(errors.join('\n'));
    }

    if (newClips.length > 0) {
      const insertAt =
        typeof opts.insertAt === 'number' && opts.insertAt >= 0 && opts.insertAt <= project.clips.length
          ? opts.insertAt
          : project.clips.length;
      project.clips.splice(insertAt, 0, ...newClips);
      if (!selectedClipId || insertAt < project.clips.length) {
        selectedClipId = newClips[0].id;
      }
    }

    if (newAudio.length > 0) {
      project.audioTracks.push(...newAudio);
      selectedAudioTrackId = newAudio[newAudio.length - 1].id;
    }

    if (project.clips.length === 0) {
      if (newAudio.length > 0) {
        alert('Audio added! Now select at least one video or image to build your timeline.');
      }
      return;
    }

    openEditorWorkspace();
    refreshAllUI({ jumpToSelected: newClips.length > 0 && typeof opts.insertAt === 'number' });
    if (newAudio.length > 0 && newClips.length === 0) {
      switchPanelTab('audio-panel');
    }
  }

  function openEditorWorkspace() {
    uploadZone.classList.add('hidden');
    resultWorkspace.classList.add('hidden');
    workspace.classList.remove('hidden');
    topbarEditorActions.classList.remove('hidden');
    projectSummaryPill.classList.remove('hidden');
    editAgainBtn.classList.remove('hidden');
    setTimeout(updateCropCanvasSize, 60);
  }

  function refreshAllUI(opts = {}) {
    if (!selectedClipId || !project.clips.some((c) => c.id === selectedClipId)) {
      selectedClipId = project.clips[0]?.id || null;
    }

    player.setProject(project);
    if (opts.jumpToSelected && selectedClipId) {
      player.jumpToClip(selectedClipId);
    }

    settingResolution.value = project.settings.resolution || 'auto';
    settingTransition.value = project.settings.transition || 'none';
    settingTransitionDur.value = project.settings.transitionDuration || 0.5;
    transitionDurVal.textContent = `${(project.settings.transitionDuration || 0.5).toFixed(1)}s`;
    transitionDurRow.classList.toggle('hidden', settingTransition.value === 'none');
    settingCrf.value = String(project.settings.crf ?? 18);

    updateProjectSummary();
    renderTimelineClips();
    renderTimelineAudioLane();
    renderScrubberSegments();
    renderClipInspector();
    renderAudioPanel();
    renderTrimRegions();
    syncEffectsPanel();
    syncCropPanel();
    updateTransportMuteUI();
  }

  function updateProjectSummary() {
    const { totalDuration } = getTimelineLayout(
      project.clips,
      project.settings.transition,
      project.settings.transitionDuration
    );
    const vCount = project.clips.filter((c) => c.type === 'video').length;
    const iCount = project.clips.filter((c) => c.type === 'image').length;
    const aCount = project.audioTracks.filter((t) => t.enabled !== false).length;

    const parts = [];
    if (vCount) parts.push(`${vCount} video${vCount > 1 ? 's' : ''}`);
    if (iCount) parts.push(`${iCount} image${iCount > 1 ? 's' : ''}`);
    if (aCount) parts.push(`${aCount} audio`);
    parts.push(formatTime(totalDuration));
    projectSummaryPill.textContent = parts.join(' • ');
  }

  // --- Transport Controls ---
  let isScrubbing = false;
  playBtn.addEventListener('click', () => player.togglePlay());

  function restartSequence() {
    player.seek(0);
    if (recordState === 'recording' || recordState === 'paused') {
      pcmChunks = [];
      totalCapturedSamples = 0;
      recordStartOffset = 0;
      if (!player.isPlaying) {
        recordState = 'armed';
      } else {
        recordState = 'recording';
      }
      updateRecordingUI();
    }
  }

  restartBtn.addEventListener('click', restartSequence);

  playerScrubber.addEventListener('input', (e) => {
    isScrubbing = true;
    const val = parseFloat(e.target.value);
    player.seek(val);
    if ((recordState === 'recording' || recordState === 'paused') && val <= 0.05 && totalCapturedSamples > 0) {
      pcmChunks = [];
      totalCapturedSamples = 0;
      recordStartOffset = 0;
      if (!player.isPlaying) recordState = 'armed';
      updateRecordingUI();
    }
  });
  playerScrubber.addEventListener('change', () => {
    isScrubbing = false;
  });

  playerMuteBtn.addEventListener('click', () => {
    project.audio.muteOriginalAudio = !project.audio.muteOriginalAudio;
    document.getElementById('master-mute-original').checked = project.audio.muteOriginalAudio;
    player.renderAtTime(player.currentTime, false);
    updateTransportMuteUI();
    renderTimelineAudioLane();
    renderAudioPanel();
  });

  function updateTransportMuteUI() {
    const muted = project.audio.muteOriginalAudio;
    playerMuteBtn.classList.toggle('is-muted', muted);
    playerMuteLabel.textContent = muted ? '🔇 Muted' : '🔊 Orig';
  }

  // --- Synced Voiceover Recording (Starts on Play, Pauses on Pause, Restarts on Restart) ---
  function getRecordedSeconds() {
    const sr = recAudioCtx?.sampleRate || 44100;
    return totalCapturedSamples / sr;
  }

  function applyMuteDuringRecording(active) {
    if (active) {
      if (muteDuringRecordCheckbox.checked && prevMuteBeforeRecord === null) {
        prevMuteBeforeRecord = project.audio.muteOriginalAudio;
        project.audio.muteOriginalAudio = true;
        player.renderAtTime(player.currentTime, false);
        updateTransportMuteUI();
        renderAudioPanel();
        renderTimelineAudioLane();
      }
    } else if (prevMuteBeforeRecord !== null) {
      project.audio.muteOriginalAudio = prevMuteBeforeRecord;
      prevMuteBeforeRecord = null;
      player.renderAtTime(player.currentTime, false);
      updateTransportMuteUI();
      renderAudioPanel();
      renderTimelineAudioLane();
    }
  }

  function updateRecordingUI() {
    const isArmed = recordState === 'armed';
    const isRec = recordState === 'recording';
    const isPaused = recordState === 'paused';
    const activeSession = recordState !== 'idle';

    recordVoiceBtn.classList.toggle('is-armed', isArmed);
    recordVoiceBtn.classList.toggle('is-recording', isRec);
    recordVoiceBtn.classList.toggle('is-paused', isPaused);
    panelRecordVoiceBtn.classList.toggle('is-armed', isArmed);
    panelRecordVoiceBtn.classList.toggle('is-recording', isRec);
    panelRecordVoiceBtn.classList.toggle('is-paused', isPaused);
    cancelVoiceBtn.classList.toggle('hidden', !activeSession);

    const recSec = getRecordedSeconds();
    const tStr = formatTime(recSec, true);

    if (recordState === 'idle') {
      recordVoiceLabel.textContent = '🎙️ Rec';
      panelRecordVoiceBtn.textContent = '🎙️ Arm Voiceover Recording';
      recordStatusText.classList.add('hidden');
      recordStatusText.textContent = '';
    } else if (isArmed) {
      recordVoiceLabel.textContent = '⏺ Ready (▶)';
      panelRecordVoiceBtn.textContent = '⏺ Armed — Press Play to Start';
      recordStatusText.classList.remove('hidden');
      recordStatusText.textContent = `Mic armed at ${formatTime(player.currentTime, true)} — press ▶ Play to start recording.`;
    } else if (isRec) {
      recordVoiceLabel.textContent = `⏹ Save ${tStr}`;
      panelRecordVoiceBtn.textContent = `⏹ Save Recording (${tStr})`;
      recordStatusText.classList.remove('hidden');
      recordStatusText.textContent = `🔴 Recording from ${formatTime(recordStartOffset, true)}... (${tStr})`;
    } else if (isPaused) {
      recordVoiceLabel.textContent = `⏸ Save ${tStr}`;
      panelRecordVoiceBtn.textContent = `⏸ Paused (${tStr}) — Click to Save`;
      recordStatusText.classList.remove('hidden');
      recordStatusText.textContent = `⏸ Paused at ${tStr} — press ▶ Play to resume, ⏮ Restart to redo, or Save.`;
    }
  }

  function handlePlaybackStateForRecording(playing) {
    if (recordState === 'idle') return;
    if (playing) {
      if (recordState === 'armed') {
        recordStartOffset = player.currentTime;
        pcmChunks = [];
        totalCapturedSamples = 0;
      }
      if (recAudioCtx && recAudioCtx.state === 'suspended') {
        recAudioCtx.resume().catch(() => {});
      }
      applyMuteDuringRecording(true);
      recordState = 'recording';
    } else {
      if (recordState === 'recording') {
        applyMuteDuringRecording(false);
        recordState = 'paused';
      }
    }
    updateRecordingUI();
  }

  async function cleanupRecordingResources() {
    if (recordTimerId) {
      clearInterval(recordTimerId);
      recordTimerId = null;
    }
    applyMuteDuringRecording(false);

    if (recProcessorNode) {
      try { recProcessorNode.disconnect(); } catch {}
      recProcessorNode.onaudioprocess = null;
      recProcessorNode = null;
    }
    if (recSourceNode) {
      try { recSourceNode.disconnect(); } catch {}
      recSourceNode = null;
    }
    if (recSilentGain) {
      try { recSilentGain.disconnect(); } catch {}
      recSilentGain = null;
    }
    if (recAudioCtx) {
      try { await recAudioCtx.close(); } catch {}
      recAudioCtx = null;
    }
    if (recordingStream) {
      recordingStream.getTracks().forEach((t) => t.stop());
      recordingStream = null;
    }
  }

  async function armVoiceRecording() {
    if (recordState !== 'idle' || !project.clips.length) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      alert('Microphone recording is not supported in this browser or context (requires HTTPS or localhost).');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') await ctx.resume();

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      processor.onaudioprocess = (ev) => {
        if (recordState !== 'recording') return;
        const ch0 = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(ch0.length);
        copy.set(ch0);
        pcmChunks.push(copy);
        totalCapturedSamples += copy.length;
      };

      recordingStream = stream;
      recAudioCtx = ctx;
      recSourceNode = source;
      recProcessorNode = processor;
      recSilentGain = silentGain;
      pcmChunks = [];
      totalCapturedSamples = 0;

      if (player.isPlaying) {
        recordStartOffset = player.currentTime;
        applyMuteDuringRecording(true);
        recordState = 'recording';
      } else {
        if (player.currentTime >= player.totalDuration - 0.1) {
          player.seek(0);
        }
        recordStartOffset = player.currentTime;
        recordState = 'armed';
      }

      updateRecordingUI();
      recordTimerId = setInterval(updateRecordingUI, 100);
    } catch (err) {
      console.error('Mic access error:', err);
      await cleanupRecordingResources();
      recordState = 'idle';
      updateRecordingUI();
      alert('Could not access microphone: ' + (err.message || err));
    }
  }

  async function finalizeAndSaveVoiceRecording() {
    if (recordState === 'idle') return;
    const chunksToEncode = pcmChunks;
    const sampleRate = recAudioCtx?.sampleRate || 44100;
    const capturedSamples = totalCapturedSamples;
    const startOffset = recordStartOffset;

    recordState = 'idle';
    pcmChunks = [];
    totalCapturedSamples = 0;

    if (player.isPlaying) {
      player.pause();
    }
    await cleanupRecordingResources();
    updateRecordingUI();

    if (capturedSamples <= 0) return;

    try {
      const labelNum = voiceoverCounter++;
      const encoded = encodePcmChunksToWav(chunksToEncode, sampleRate, `voiceover-${labelNum}.wav`);
      const meta = await inspectAudioFile(encoded.file, encoded.duration);
      const trackId = uid();
      project.audioTracks.push({
        id: trackId,
        file: encoded.file,
        name: encoded.file.name,
        url: meta.url,
        duration: meta.duration,
        enabled: true,
        volume: 1,
        startOffset,
        trimStart: 0,
        trimEnd: meta.duration,
        loop: false,
        fitToVideo: true,
        fadeIn: 0,
        fadeOut: 0,
      });
      selectedAudioTrackId = trackId;
      refreshAllUI();
    } catch (err) {
      console.error('Failed to save recorded audio:', err);
      alert('Failed to save recorded voiceover: ' + (err.message || err));
    }
  }

  async function cancelVoiceRecording() {
    if (recordState === 'idle') return;
    recordState = 'idle';
    pcmChunks = [];
    totalCapturedSamples = 0;
    await cleanupRecordingResources();
    updateRecordingUI();
  }

  function handleRecordButtonClick() {
    if (recordState === 'idle') {
      armVoiceRecording();
    } else if (recordState === 'armed') {
      cancelVoiceRecording();
    } else {
      finalizeAndSaveVoiceRecording();
    }
  }

  recordVoiceBtn.addEventListener('click', handleRecordButtonClick);
  panelRecordVoiceBtn.addEventListener('click', handleRecordButtonClick);
  cancelVoiceBtn.addEventListener('click', cancelVoiceRecording);

  document.addEventListener('keydown', (e) => {
    if (workspace.classList.contains('hidden')) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      player.togglePlay();
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      player.seek(Math.max(0, player.currentTime - 1));
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      player.seek(Math.min(player.totalDuration, player.currentTime + 1));
    }
  });

  function renderScrubberSegments() {
    const { items, totalDuration } = getTimelineLayout(
      project.clips,
      project.settings.transition,
      project.settings.transitionDuration
    );
    scrubberSegments.innerHTML = '';
    if (totalDuration <= 0) return;

    items.forEach((it) => {
      const seg = document.createElement('div');
      seg.className = 'scrubber-seg';
      if (it.clip.type === 'image') seg.classList.add('is-image');
      if (it.clip.id === selectedClipId) seg.classList.add('is-selected');
      const pct = Math.max(2, (it.duration / totalDuration) * 100);
      seg.style.width = `${pct}%`;
      seg.title = `#${it.index + 1} ${it.clip.name} (${formatTime(it.duration)})`;
      scrubberSegments.appendChild(seg);
    });
  }

  // --- Tabs (Right Panel & Bottom Dock) ---
  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabContents = document.querySelectorAll('.tab-content');

  function switchPanelTab(tabId) {
    currentTab = tabId;
    tabBtns.forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
    tabContents.forEach((c) => c.classList.toggle('active', c.id === tabId));

    if (tabId === 'crop-panel') {
      switchDockTab('crop');
      const previewCropped = cropPreviewModeCheckbox.checked;
      player.setEditCropMode(!previewCropped);
      cropCanvas.style.pointerEvents = previewCropped ? 'none' : 'auto';
      updateCropCanvasSize();
      syncCropBoxFromClip();
      if (previewCropped) {
        const ctx = cropCanvas.getContext('2d');
        ctx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
      } else {
        drawCropBox();
      }
    } else {
      player.setEditCropMode(false);
      cropCanvas.style.pointerEvents = 'none';
      const ctx = cropCanvas.getContext('2d');
      ctx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
      if (tabId === 'trim-panel') {
        switchDockTab('trim');
      } else {
        switchDockTab('timeline');
      }
    }
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => switchPanelTab(btn.dataset.tab));
  });

  const dockTabMap = {
    timeline: {
      btn: document.getElementById('dock-tab-timeline'),
      el: document.getElementById('timeline-dock-content'),
    },
    trim: {
      btn: document.getElementById('dock-tab-trim'),
      el: document.getElementById('trim-dock-content'),
    },
    crop: {
      btn: document.getElementById('dock-tab-crop'),
      el: document.getElementById('crop-dock-content'),
    },
  };

  function switchDockTab(dockKey) {
    currentDockTab = dockKey;
    Object.entries(dockTabMap).forEach(([k, obj]) => {
      obj.btn.classList.toggle('active', k === dockKey);
      obj.el.classList.toggle('hidden', k !== dockKey);
    });
  }

  Object.entries(dockTabMap).forEach(([key, obj]) => {
    obj.btn.addEventListener('click', () => switchDockTab(key));
  });

  // --- Timeline Dock Rendering & Drag-Reorder ---
  const timelineClipsList = document.getElementById('timeline-clips-list');
  const timelineAudioLane = document.getElementById('timeline-audio-lane');
  let dragClipId = null;

  function renderTimelineClips() {
    timelineClipsList.innerHTML = '';

    project.clips.forEach((clip, idx) => {
      const card = document.createElement('div');
      card.className = 'timeline-clip-card';
      if (clip.id === selectedClipId) card.classList.add('selected');
      card.draggable = true;
      card.dataset.clipId = clip.id;

      const effDur = getClipEffectiveDuration(clip);
      const isImg = clip.type === 'image';
      const statusBits = [];
      if (clip.type === 'video' && clip.muted) statusBits.push('🔇');
      if (
        clip.type === 'video' &&
        ((clip.trimStart || 0) > 0.05 ||
          (clip.trimEnd ?? clip.duration) < clip.duration - 0.05 ||
          (clip.cutRegions || []).some((r) => r.end > r.start + 0.02))
      ) {
        statusBits.push('✂️');
      }
      if (clip.crop?.enabled) statusBits.push('⛶');
      if (clip.type === 'video' && Math.abs((clip.speed || 1) - 1) > 0.01) statusBits.push(`${clip.speed}x`);
      if (clip.rotation) statusBits.push(`${clip.rotation}°`);

      card.innerHTML = `
        <div class="clip-thumb-box">
          ${clip.thumbnailUrl ? `<img src="${clip.thumbnailUrl}" alt="" />` : ''}
          <span class="clip-order-tag">#${idx + 1}</span>
          <span class="clip-type-tag ${isImg ? 'is-image' : ''}">${isImg ? 'IMG' : 'VID'}</span>
          <span class="clip-dur-tag">${formatTime(effDur)}</span>
        </div>
        <div class="clip-card-name" title="${escapeHtml(clip.name)}">${statusBits.join(' ')} ${escapeHtml(clip.name)}</div>
        <div class="clip-card-controls">
          <button type="button" class="clip-mini-btn act-left" title="Move Left" ${idx === 0 ? 'disabled' : ''}>◀</button>
          <button type="button" class="clip-mini-btn act-right" title="Move Right" ${idx === project.clips.length - 1 ? 'disabled' : ''}>▶</button>
          <button type="button" class="clip-mini-btn act-insert-img" title="Insert image after this clip">+Img</button>
          ${
            clip.type === 'video'
              ? `<button type="button" class="clip-mini-btn act-mute ${clip.muted ? 'is-muted' : ''}" title="Mute / Unmute this clip">${clip.muted ? '🔇' : '🔊'}</button>`
              : ''
          }
          <button type="button" class="clip-mini-btn act-dup" title="Duplicate">⧉</button>
          <button type="button" class="clip-mini-btn is-delete act-del" title="Remove">✖</button>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        selectedClipId = clip.id;
        player.jumpToClip(clip.id);
        renderTimelineClips();
        renderScrubberSegments();
        renderClipInspector();
        renderTrimRegions();
        syncCropPanel();
        if (currentTab === 'crop-panel') {
          syncCropBoxFromClip();
          drawCropBox();
        }
      });

      card.querySelector('.act-left').addEventListener('click', (e) => {
        e.stopPropagation();
        if (idx > 0) moveClip(idx, idx - 1);
      });

      card.querySelector('.act-right').addEventListener('click', (e) => {
        e.stopPropagation();
        if (idx < project.clips.length - 1) moveClip(idx, idx + 1);
      });

      card.querySelector('.act-insert-img').addEventListener('click', (e) => {
        e.stopPropagation();
        pendingImageInsertIndex = idx + 1;
        addImageInput.click();
      });

      const muteBtn = card.querySelector('.act-mute');
      if (muteBtn) {
        muteBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          clip.muted = !clip.muted;
          player.renderAtTime(player.currentTime, false);
          renderTimelineClips();
          renderClipInspector();
        });
      }

      card.querySelector('.act-dup').addEventListener('click', (e) => {
        e.stopPropagation();
        const copy = {
          ...clip,
          id: uid(),
          cutRegions: clip.cutRegions ? clip.cutRegions.map((r) => ({ ...r, id: uid() })) : [],
          crop: clip.crop
            ? { ...clip.crop, boxNorm: { ...(clip.crop.boxNorm || { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }) } }
            : createDefaultClipCrop(),
        };
        project.clips.splice(idx + 1, 0, copy);
        selectedClipId = copy.id;
        refreshAllUI({ jumpToSelected: true });
      });

      card.querySelector('.act-del').addEventListener('click', (e) => {
        e.stopPropagation();
        removeClip(clip.id);
      });

      // Drag and drop reordering
      card.addEventListener('dragstart', (e) => {
        dragClipId = clip.id;
        card.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
      });
      card.addEventListener('dragend', () => {
        dragClipId = null;
        card.classList.remove('dragging');
        document.querySelectorAll('.timeline-clip-card.drag-over').forEach((el) => el.classList.remove('drag-over'));
      });
      card.addEventListener('dragover', (e) => {
        if (dragClipId && dragClipId !== clip.id) {
          e.preventDefault();
          card.classList.add('drag-over');
        }
      });
      card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        card.classList.remove('drag-over');
        if (!dragClipId || dragClipId === clip.id) return;
        const fromIdx = project.clips.findIndex((c) => c.id === dragClipId);
        const toIdx = project.clips.findIndex((c) => c.id === clip.id);
        if (fromIdx >= 0 && toIdx >= 0) {
          moveClip(fromIdx, toIdx);
        }
      });

      timelineClipsList.appendChild(card);
    });
  }

  function moveClip(fromIdx, toIdx) {
    const [moved] = project.clips.splice(fromIdx, 1);
    project.clips.splice(toIdx, 0, moved);
    selectedClipId = moved.id;
    refreshAllUI({ jumpToSelected: true });
  }

  function removeClip(clipId) {
    if (project.clips.length <= 1) {
      alert('At least one clip must remain in the project. Use "New Project" to start over.');
      return;
    }
    const idx = project.clips.findIndex((c) => c.id === clipId);
    if (idx < 0) return;
    const removed = project.clips[idx];
    const stillUsed = project.clips.some((c) => c.id !== clipId && c.url === removed.url);
    if (!stillUsed && removed.url) {
      try { URL.revokeObjectURL(removed.url); } catch {}
    }
    project.clips.splice(idx, 1);
    if (selectedClipId === clipId) {
      selectedClipId = project.clips[Math.max(0, idx - 1)]?.id || null;
    }
    refreshAllUI({ jumpToSelected: true });
  }

  function removeAudioTrack(trackId) {
    const target = project.audioTracks.find((t) => t.id === trackId);
    if (!target) return;
    if (target.url) {
      try { URL.revokeObjectURL(target.url); } catch {}
    }
    project.audioTracks = project.audioTracks.filter((t) => t.id !== trackId);
    if (selectedAudioTrackId === trackId) {
      selectedAudioTrackId = project.audioTracks[0]?.id || null;
    }
    player.syncAudioPool();
    player.renderAtTime(player.currentTime, false);
    renderAudioPanel();
    renderTimelineAudioLane();
    updateProjectSummary();
  }

  function renderTimelineAudioLane() {
    timelineAudioLane.innerHTML = '';

    const origPill = document.createElement('button');
    origPill.type = 'button';
    origPill.className = `audio-lane-pill ${project.audio.muteOriginalAudio ? 'is-muted' : ''}`;
    origPill.textContent = project.audio.muteOriginalAudio
      ? '🔇 Original Video Audio: MUTED (click to unmute)'
      : `🔊 Original Video Audio: ${Math.round(project.audio.originalVolume * 100)}% (click to mute)`;
    origPill.addEventListener('click', () => {
      project.audio.muteOriginalAudio = !project.audio.muteOriginalAudio;
      document.getElementById('master-mute-original').checked = project.audio.muteOriginalAudio;
      player.renderAtTime(player.currentTime, false);
      updateTransportMuteUI();
      renderTimelineAudioLane();
      renderAudioPanel();
    });
    timelineAudioLane.appendChild(origPill);

    project.audioTracks.forEach((track) => {
      const pill = document.createElement('div');
      pill.className = `audio-lane-pill is-track${track.id === selectedAudioTrackId ? ' selected' : ''}${track.enabled === false ? ' is-disabled' : ''}`;

      const labelBtn = document.createElement('button');
      labelBtn.type = 'button';
      labelBtn.className = 'audio-pill-label';
      labelBtn.textContent = `🎵 ${track.name} (@${formatTime(track.startOffset)} • ${Math.round(track.volume * 100)}%${track.loop ? ' • Loop' : ''})`;
      labelBtn.title = 'Click to select & edit this audio track';
      labelBtn.addEventListener('click', () => {
        selectedAudioTrackId = track.id;
        switchPanelTab('audio-panel');
        renderTimelineAudioLane();
        renderAudioPanel();
        const card = audioTracksList.querySelector(`[data-track-id="${track.id}"]`);
        card?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });

      const muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.className = 'audio-pill-btn';
      muteBtn.title = track.enabled === false ? 'Enable audio track' : 'Mute audio track';
      muteBtn.textContent = track.enabled === false ? '🔇' : '🔊';
      muteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        track.enabled = track.enabled === false;
        player.syncExternalAudio();
        renderTimelineAudioLane();
        renderAudioPanel();
        updateProjectSummary();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'audio-pill-btn is-remove';
      delBtn.title = `Remove ${track.name}`;
      delBtn.textContent = '✖';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        removeAudioTrack(track.id);
      });

      pill.appendChild(labelBtn);
      pill.appendChild(muteBtn);
      pill.appendChild(delBtn);
      timelineAudioLane.appendChild(pill);
    });
  }

  // --- Merge & Selected Clip Inspector ---
  const clipTrimStartInput = document.getElementById('clip-trim-start');
  const clipTrimEndInput = document.getElementById('clip-trim-end');
  const clipMutedCheckbox = document.getElementById('clip-muted-checkbox');
  const clipVolumeSlider = document.getElementById('clip-volume-slider');
  const clipVolumeVal = document.getElementById('clip-volume-val');
  const imgDurationInput = document.getElementById('img-duration-input');
  const imgFitSelect = document.getElementById('img-fit-select');
  const imgBgColor = document.getElementById('img-bg-color');

  function renderClipInspector() {
    const clip = getSelectedClip();
    if (!clip) return;

    const badge = document.getElementById('inspector-clip-type');
    badge.textContent = clip.type === 'image' ? 'IMAGE' : 'VIDEO';
    badge.classList.toggle('is-image', clip.type === 'image');

    document.getElementById('inspector-clip-name').textContent = clip.name;
    document.getElementById('inspector-clip-meta').textContent = `${clip.width}×${clip.height} • ${formatTime(getClipEffectiveDuration(clip))}`;

    const vidControls = document.getElementById('video-clip-controls');
    const imgControls = document.getElementById('image-clip-controls');

    if (clip.type === 'video') {
      vidControls.classList.remove('hidden');
      imgControls.classList.add('hidden');
      clipTrimStartInput.value = formatTime(clip.trimStart || 0);
      clipTrimEndInput.value = formatTime(clip.trimEnd ?? clip.duration);
      clipMutedCheckbox.checked = Boolean(clip.muted);
      clipVolumeSlider.value = Math.round((clip.volume ?? 1) * 100);
      clipVolumeVal.textContent = `${clipVolumeSlider.value}%`;
      clipVolumeSlider.disabled = Boolean(clip.muted);

      document.querySelectorAll('#speed-chips .chip-btn').forEach((btn) => {
        btn.classList.toggle('active', Math.abs(parseFloat(btn.dataset.speed) - (clip.speed || 1)) < 0.01);
      });
    } else {
      vidControls.classList.add('hidden');
      imgControls.classList.remove('hidden');
      imgDurationInput.value = clip.duration;
      imgFitSelect.value = clip.fitMode || 'contain';
      imgBgColor.value = clip.bgColor || '#000000';
      document.getElementById('img-bg-row').classList.toggle('hidden', imgFitSelect.value === 'cover');
      document.querySelectorAll('#img-duration-presets .chip-btn').forEach((btn) => {
        btn.classList.toggle('active', Math.abs(parseFloat(btn.dataset.dur) - clip.duration) < 0.05);
      });
    }

    document.getElementById('flip-h-btn').classList.toggle('active', Boolean(clip.flipH));
    document.getElementById('flip-v-btn').classList.toggle('active', Boolean(clip.flipV));
  }

  clipTrimStartInput.addEventListener('change', () => {
    const clip = getSelectedClip();
    if (!clip || clip.type !== 'video') return;
    const val = Math.max(0, Math.min(parseTime(clipTrimStartInput.value), (clip.trimEnd ?? clip.duration) - 0.1));
    clip.trimStart = val;
    refreshAllUI({ jumpToSelected: true });
  });

  clipTrimEndInput.addEventListener('change', () => {
    const clip = getSelectedClip();
    if (!clip || clip.type !== 'video') return;
    const val = Math.min(clip.duration, Math.max(parseTime(clipTrimEndInput.value), (clip.trimStart || 0) + 0.1));
    clip.trimEnd = val;
    refreshAllUI();
    const item = player.layout?.items?.find((it) => it.clip.id === clip.id);
    if (item) {
      player.seek(Math.max(item.start, item.end - 0.05));
    }
  });

  function getCurrentSourceTimeForClip(clip) {
    const item = player.layout?.items?.find((it) => it.clip.id === clip.id);
    if (!item) return null;
    const rel = Math.max(0, Math.min(player.currentTime - item.start, item.duration));
    return player.mapClipTimeToVideoSourceTime(clip, rel);
  }

  document.getElementById('set-clip-in-btn').addEventListener('click', () => {
    const clip = getSelectedClip();
    if (!clip || clip.type !== 'video') return;
    const srcT = getCurrentSourceTimeForClip(clip);
    if (srcT !== null && srcT < (clip.trimEnd ?? clip.duration) - 0.1) {
      clip.trimStart = srcT;
      refreshAllUI({ jumpToSelected: true });
    }
  });

  document.getElementById('set-clip-out-btn').addEventListener('click', () => {
    const clip = getSelectedClip();
    if (!clip || clip.type !== 'video') return;
    const srcT = getCurrentSourceTimeForClip(clip);
    if (srcT !== null && srcT > (clip.trimStart || 0) + 0.1) {
      clip.trimEnd = srcT;
      refreshAllUI();
      const item = player.layout?.items?.find((it) => it.clip.id === clip.id);
      if (item) {
        player.seek(Math.max(item.start, item.end - 0.05));
      }
    }
  });

  clipMutedCheckbox.addEventListener('change', (e) => {
    const clip = getSelectedClip();
    if (!clip || clip.type !== 'video') return;
    clip.muted = e.target.checked;
    player.renderAtTime(player.currentTime, false);
    renderClipInspector();
    renderTimelineClips();
  });

  clipVolumeSlider.addEventListener('input', (e) => {
    const clip = getSelectedClip();
    if (!clip || clip.type !== 'video') return;
    clip.volume = parseInt(e.target.value, 10) / 100;
    clipVolumeVal.textContent = `${e.target.value}%`;
    player.renderAtTime(player.currentTime, false);
  });

  document.querySelectorAll('#speed-chips .chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const clip = getSelectedClip();
      if (!clip || clip.type !== 'video') return;
      clip.speed = parseFloat(btn.dataset.speed);
      refreshAllUI();
    });
  });

  imgDurationInput.addEventListener('change', () => {
    const clip = getSelectedClip();
    if (!clip || clip.type !== 'image') return;
    clip.duration = Math.max(0.2, Math.min(120, parseFloat(imgDurationInput.value) || 3));
    refreshAllUI();
  });

  document.querySelectorAll('#img-duration-presets .chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const clip = getSelectedClip();
      if (!clip || clip.type !== 'image') return;
      clip.duration = parseFloat(btn.dataset.dur);
      refreshAllUI();
    });
  });

  imgFitSelect.addEventListener('change', () => {
    const clip = getSelectedClip();
    if (!clip || clip.type !== 'image') return;
    clip.fitMode = imgFitSelect.value;
    player.renderAtTime(player.currentTime, false);
    renderClipInspector();
  });

  imgBgColor.addEventListener('input', () => {
    const clip = getSelectedClip();
    if (!clip || clip.type !== 'image') return;
    clip.bgColor = imgBgColor.value;
    player.renderAtTime(player.currentTime, false);
  });

  document.getElementById('rot-ccw-btn').addEventListener('click', () => {
    const clip = getSelectedClip();
    if (!clip) return;
    clip.rotation = ((clip.rotation || 0) + 270) % 360;
    player.renderAtTime(player.currentTime, false);
    renderTimelineClips();
    renderClipInspector();
  });

  document.getElementById('rot-cw-btn').addEventListener('click', () => {
    const clip = getSelectedClip();
    if (!clip) return;
    clip.rotation = ((clip.rotation || 0) + 90) % 360;
    player.renderAtTime(player.currentTime, false);
    renderTimelineClips();
    renderClipInspector();
  });

  document.getElementById('flip-h-btn').addEventListener('click', () => {
    const clip = getSelectedClip();
    if (!clip) return;
    clip.flipH = !clip.flipH;
    player.renderAtTime(player.currentTime, false);
    renderClipInspector();
  });

  document.getElementById('flip-v-btn').addEventListener('click', () => {
    const clip = getSelectedClip();
    if (!clip) return;
    clip.flipV = !clip.flipV;
    player.renderAtTime(player.currentTime, false);
    renderClipInspector();
  });

  // Global merge settings
  const settingResolution = document.getElementById('setting-resolution');
  const settingTransition = document.getElementById('setting-transition');
  const settingTransitionDur = document.getElementById('setting-transition-dur');
  const transitionDurRow = document.getElementById('transition-duration-row');
  const transitionDurVal = document.getElementById('transition-dur-val');
  const settingCrf = document.getElementById('setting-crf');

  settingResolution.addEventListener('change', () => {
    project.settings.resolution = settingResolution.value;
  });

  settingTransition.addEventListener('change', () => {
    project.settings.transition = settingTransition.value;
    transitionDurRow.classList.toggle('hidden', settingTransition.value === 'none');
    refreshAllUI();
  });

  settingTransitionDur.addEventListener('input', () => {
    project.settings.transitionDuration = parseFloat(settingTransitionDur.value);
    transitionDurVal.textContent = `${project.settings.transitionDuration.toFixed(1)}s`;
    refreshAllUI();
  });

  settingCrf.addEventListener('change', () => {
    project.settings.crf = parseInt(settingCrf.value, 10);
  });

  // --- Audio Panel ---
  const masterMuteOriginal = document.getElementById('master-mute-original');
  const masterOriginalVolume = document.getElementById('master-original-volume');
  const masterOrigVolVal = document.getElementById('master-orig-vol-val');
  const audioTracksList = document.getElementById('audio-tracks-list');
  const audioModeMixBtn = document.getElementById('audio-mode-mix');
  const audioModeReplaceBtn = document.getElementById('audio-mode-replace');

  masterMuteOriginal.addEventListener('change', () => {
    project.audio.muteOriginalAudio = masterMuteOriginal.checked;
    player.renderAtTime(player.currentTime, false);
    updateTransportMuteUI();
    renderTimelineAudioLane();
    renderAudioPanel();
  });

  masterOriginalVolume.addEventListener('input', () => {
    const pct = parseInt(masterOriginalVolume.value, 10);
    project.audio.originalVolume = pct / 100;
    masterOrigVolVal.textContent = `${pct}%`;
    if (pct > 0 && project.audio.muteOriginalAudio) {
      project.audio.muteOriginalAudio = false;
      masterMuteOriginal.checked = false;
    }
    player.renderAtTime(player.currentTime, false);
    updateTransportMuteUI();
    renderTimelineAudioLane();
  });

  audioModeMixBtn.addEventListener('click', () => {
    project.audio.muteOriginalAudio = false;
    if (project.audio.originalVolume === 0) project.audio.originalVolume = 1;
    player.renderAtTime(player.currentTime, false);
    updateTransportMuteUI();
    renderTimelineAudioLane();
    renderAudioPanel();
  });

  audioModeReplaceBtn.addEventListener('click', () => {
    project.audio.muteOriginalAudio = true;
    player.renderAtTime(player.currentTime, false);
    updateTransportMuteUI();
    renderTimelineAudioLane();
    renderAudioPanel();
  });

  function renderAudioPanel() {
    masterMuteOriginal.checked = project.audio.muteOriginalAudio;
    const volPct = Math.round(project.audio.originalVolume * 100);
    masterOriginalVolume.value = volPct;
    masterOrigVolVal.textContent = `${volPct}%`;
    masterOriginalVolume.disabled = project.audio.muteOriginalAudio;

    audioModeReplaceBtn.classList.toggle('active', project.audio.muteOriginalAudio);
    audioModeMixBtn.classList.toggle('active', !project.audio.muteOriginalAudio);

    audioTracksList.innerHTML = '';
    if (project.audioTracks.length === 0) {
      audioTracksList.innerHTML =
        '<p class="empty-hint">No audio tracks added yet. Add MP3, WAV, M4A, AAC, or OGG files.</p>';
      return;
    }

    project.audioTracks.forEach((track) => {
      const card = document.createElement('div');
      card.className = `audio-track-card${track.id === selectedAudioTrackId ? ' selected' : ''}`;
      card.dataset.trackId = track.id;
      const tVolPct = Math.round((track.volume ?? 1) * 100);
      card.innerHTML = `
        <div class="audio-track-header">
          <input type="checkbox" class="t-enabled" ${track.enabled !== false ? 'checked' : ''} title="Enable track" />
          <span class="audio-track-title" title="${escapeHtml(track.name)}">${escapeHtml(track.name)}</span>
          <span class="audio-track-dur">${formatTime(track.duration)}</span>
          <button type="button" class="danger-icon-btn t-remove" title="Remove audio">✖</button>
        </div>
        <div class="control-row">
          <div class="split-row">
            <label>Track Volume</label>
            <span class="val-pill t-vol-val">${tVolPct}%</span>
          </div>
          <input type="range" class="range-slider t-vol" min="0" max="200" step="5" value="${tVolPct}" />
        </div>
        <div class="split-row">
          <label style="font-size:0.75rem; color:var(--text-secondary);">Start At</label>
          <div class="time-set-box" style="max-width:135px;">
            <input type="text" class="compact-input t-offset" value="${formatTime(track.startOffset || 0)}" />
            <button type="button" class="tiny-btn t-use-playhead" title="Start at current playhead">Now</button>
          </div>
        </div>
        <div class="split-row">
          <label style="font-size:0.75rem; color:var(--text-secondary);">Audio Trim</label>
          <div class="inline-time-pair" style="max-width:165px;">
            <input type="text" class="compact-input t-start" value="${formatTime(track.trimStart || 0)}" />
            <span>-</span>
            <input type="text" class="compact-input t-end" value="${formatTime(track.trimEnd ?? track.duration)}" />
          </div>
        </div>
        <div class="split-row">
          <label class="checkbox-label"><input type="checkbox" class="t-loop" ${track.loop ? 'checked' : ''} /><span>Loop</span></label>
          <label class="checkbox-label"><input type="checkbox" class="t-fit" ${track.fitToVideo !== false ? 'checked' : ''} /><span>Stop at video end</span></label>
        </div>
        <div class="split-row" style="gap:0.5rem;">
          <div class="control-row" style="flex:1;">
            <label>Fade In (s)</label>
            <input type="number" class="compact-input t-fadein" min="0" max="10" step="0.5" value="${track.fadeIn || 0}" />
          </div>
          <div class="control-row" style="flex:1;">
            <label>Fade Out (s)</label>
            <input type="number" class="compact-input t-fadeout" min="0" max="10" step="0.5" value="${track.fadeOut || 0}" />
          </div>
        </div>
      `;

      card.querySelector('.t-enabled').addEventListener('change', (e) => {
        track.enabled = e.target.checked;
        player.syncExternalAudio();
        renderTimelineAudioLane();
        updateProjectSummary();
      });

      card.querySelector('.t-remove').addEventListener('click', () => {
        removeAudioTrack(track.id);
      });

      const volSlider = card.querySelector('.t-vol');
      const volVal = card.querySelector('.t-vol-val');
      volSlider.addEventListener('input', (e) => {
        track.volume = parseInt(e.target.value, 10) / 100;
        volVal.textContent = `${e.target.value}%`;
        player.syncExternalAudio();
      });

      card.querySelector('.t-offset').addEventListener('change', (e) => {
        track.startOffset = Math.max(0, parseTime(e.target.value));
        e.target.value = formatTime(track.startOffset);
        player.syncExternalAudio();
        renderTimelineAudioLane();
      });

      card.querySelector('.t-use-playhead').addEventListener('click', () => {
        track.startOffset = Math.max(0, player.currentTime);
        card.querySelector('.t-offset').value = formatTime(track.startOffset);
        player.syncExternalAudio();
        renderTimelineAudioLane();
      });

      card.querySelector('.t-start').addEventListener('change', (e) => {
        track.trimStart = Math.max(0, Math.min(parseTime(e.target.value), (track.trimEnd ?? track.duration) - 0.1));
        e.target.value = formatTime(track.trimStart);
        player.syncExternalAudio();
      });

      card.querySelector('.t-end').addEventListener('change', (e) => {
        track.trimEnd = Math.min(track.duration, Math.max(parseTime(e.target.value), (track.trimStart || 0) + 0.1));
        e.target.value = formatTime(track.trimEnd);
        player.syncExternalAudio();
      });

      card.querySelector('.t-loop').addEventListener('change', (e) => {
        track.loop = e.target.checked;
        player.syncExternalAudio();
        renderTimelineAudioLane();
      });

      card.querySelector('.t-fit').addEventListener('change', (e) => {
        track.fitToVideo = e.target.checked;
        player.syncExternalAudio();
      });

      card.querySelector('.t-fadein').addEventListener('change', (e) => {
        track.fadeIn = Math.max(0, parseFloat(e.target.value) || 0);
      });

      card.querySelector('.t-fadeout').addEventListener('change', (e) => {
        track.fadeOut = Math.max(0, parseFloat(e.target.value) || 0);
      });

      audioTracksList.appendChild(card);
    });
  }

  // --- Trim / Cut Regions (per Video Clip) ---
  const regionsList = document.getElementById('regions-list');
  const trimProcessError = document.getElementById('trim-process-error');
  const trimModeRadios = document.querySelectorAll('input[name="trim-mode"]');

  trimModeRadios.forEach((radio) => {
    radio.addEventListener('change', (e) => {
      const vClip = getSelectedVideoClip();
      if (!vClip) return;
      vClip.cutMode = e.target.value;
      refreshAllUI();
    });
  });

  function showTrimError(msg) {
    trimProcessError.textContent = '⚠ ' + msg;
    trimProcessError.classList.remove('hidden');
  }

  function clearTrimError() {
    trimProcessError.textContent = '';
    trimProcessError.classList.add('hidden');
  }

  function validateRegionsForClip(clip, validateAll = false) {
    const errors = {};
    let globalError = '';
    const regs = clip.cutRegions || [];

    for (const r of regs) {
      if (!validateAll && !touchedRegions.has(r.id)) continue;
      const msgs = [];
      if (r.start < 0) msgs.push('Start cannot be negative.');
      if (r.end < 0) msgs.push('End cannot be negative.');
      if (r.start >= r.end) msgs.push('Start must be less than end.');
      if (r.start > clip.duration) msgs.push(`Start exceeds clip length (${formatTime(clip.duration)}).`);
      if (r.end > clip.duration) msgs.push(`End exceeds clip length (${formatTime(clip.duration)}).`);
      if (msgs.length) errors[r.id] = msgs;
    }

    const toCheck = validateAll ? regs : regs.filter((r) => touchedRegions.has(r.id));
    const sorted = [...toCheck].sort((a, b) => a.start - b.start);
    for (let i = 0; i < sorted.length - 1; i++) {
      if (sorted[i].end > sorted[i + 1].start) {
        globalError = `Region ${regs.indexOf(sorted[i]) + 1} and Region ${regs.indexOf(sorted[i + 1]) + 1} overlap.`;
        break;
      }
    }

    return { errors, globalError };
  }

  function applyTrimValidationUI(clip, validateAll = false) {
    const { errors, globalError } = validateRegionsForClip(clip, validateAll);
    document.querySelectorAll('.region-item-wrapper').forEach((el) => {
      const id = parseInt(el.dataset.regionId, 10);
      if (!id) return;
      const msgEl = el.querySelector('.region-error');
      const inputs = el.querySelectorAll('input.time-input');
      if (errors[id]) {
        msgEl.textContent = errors[id].join(' ');
        msgEl.classList.remove('hidden');
        inputs.forEach((inp) => inp.classList.add('input-error'));
      } else {
        msgEl.textContent = '';
        msgEl.classList.add('hidden');
        inputs.forEach((inp) => inp.classList.remove('input-error'));
      }
    });

    let globalBanner = document.getElementById('trim-global-error');
    if (!globalBanner) {
      globalBanner = document.createElement('div');
      globalBanner.id = 'trim-global-error';
      globalBanner.className = 'trim-global-error hidden';
      regionsList.parentNode.insertBefore(globalBanner, regionsList);
    }
    if (globalError) {
      globalBanner.textContent = '⚠ ' + globalError;
      globalBanner.classList.remove('hidden');
    } else {
      globalBanner.textContent = '';
      globalBanner.classList.add('hidden');
    }

    return Object.keys(errors).length === 0 && !globalError;
  }

  function renderTrimRegions() {
    const vClip = getSelectedVideoClip();
    const badge = document.getElementById('trim-clip-badge');
    const info = document.getElementById('trim-clip-info');
    regionsList.innerHTML = '';

    if (!vClip) {
      badge.textContent = 'No Video';
      info.textContent = 'Trim regions apply to video clips. Add a video clip to cut segments.';
      regionsList.innerHTML = '<p class="empty-hint">No video clip available to trim.</p>';
      return;
    }

    const clipIdx = project.clips.findIndex((c) => c.id === vClip.id) + 1;
    badge.textContent = `Clip #${clipIdx}`;
    info.textContent = `Target: ${vClip.name} (${formatTime(vClip.duration)})`;

    document.querySelectorAll('input[name="trim-mode"]').forEach((r) => {
      r.checked = r.value === (vClip.cutMode || 'remove');
    });

    if (!vClip.cutRegions) vClip.cutRegions = [];

    vClip.cutRegions.forEach((r, idx) => {
      const el = document.createElement('div');
      el.className = 'region-item-wrapper';
      el.dataset.regionId = r.id;
      el.innerHTML = `
        <div class="region-error hidden"></div>
        <div class="region-item">
          <span>#${idx + 1}</span>
          <input type="text" class="time-input" value="${formatTime(r.start)}" data-id="${r.id}" data-prop="start" />
          <button type="button" class="tiny-btn set-start-btn" title="Set start to current playhead">In</button>
          <span>to</span>
          <input type="text" class="time-input" value="${formatTime(r.end)}" data-id="${r.id}" data-prop="end" />
          <button type="button" class="tiny-btn set-end-btn" title="Set end to current playhead">Out</button>
          <button type="button" class="remove-region" data-id="${r.id}">✖</button>
        </div>
      `;

      el.querySelectorAll('input.time-input').forEach((inp) => {
        inp.addEventListener('change', (e) => {
          r[e.target.dataset.prop] = parseTime(e.target.value);
          touchedRegions.add(r.id);
          applyTrimValidationUI(vClip);
          player.recalculateLayout();
          updateProjectSummary();
          renderTimelineClips();
          renderScrubberSegments();
        });
      });

      el.querySelector('.set-start-btn').addEventListener('click', () => {
        const srcT = getCurrentSourceTimeForClip(vClip);
        r.start = srcT !== null ? srcT : 0;
        touchedRegions.add(r.id);
        renderTrimRegions();
        applyTrimValidationUI(vClip);
        refreshAllUI();
      });

      el.querySelector('.set-end-btn').addEventListener('click', () => {
        const srcT = getCurrentSourceTimeForClip(vClip);
        r.end = srcT !== null ? srcT : vClip.duration;
        touchedRegions.add(r.id);
        renderTrimRegions();
        applyTrimValidationUI(vClip);
        refreshAllUI();
      });

      el.querySelector('.remove-region').addEventListener('click', () => {
        vClip.cutRegions = vClip.cutRegions.filter((reg) => reg.id !== r.id);
        touchedRegions.delete(r.id);
        refreshAllUI();
      });

      regionsList.appendChild(el);
    });

    const addWrap = document.createElement('div');
    addWrap.className = 'region-item-wrapper';
    addWrap.innerHTML = `
      <button type="button" id="add-region-btn" class="region-item" style="cursor:pointer; justify-content:center; background:rgba(255,255,255,0.05); font-weight:600; color:white;">
        + Add Cut Region
      </button>
    `;
    addWrap.querySelector('#add-region-btn').addEventListener('click', () => {
      vClip.cutRegions.push({ id: uid(), start: 0, end: 0 });
      renderTrimRegions();
    });
    regionsList.appendChild(addWrap);
  }

  document.getElementById('clear-trim-regions-btn').addEventListener('click', () => {
    const vClip = getSelectedVideoClip();
    if (!vClip) return;
    vClip.cutRegions = [];
    clearTrimError();
    refreshAllUI();
  });

  // --- Per-Clip Crop & Redact ---
  const cropEnabledCheckbox = document.getElementById('crop-enabled-checkbox');
  const cropPreviewModeCheckbox = document.getElementById('crop-preview-mode-checkbox');
  const cropClipBadge = document.getElementById('crop-clip-badge');
  const cropRadios = document.querySelectorAll('input[name="crop-mode"]');
  const redactStyleGroup = document.getElementById('redact-style-group');
  const cropAspectGroup = document.getElementById('crop-aspect-group');
  const redactStyleRadios = document.querySelectorAll('input[name="redact-style"]');
  const colorPickerWrapper = document.getElementById('color-picker-wrapper');
  const cropColorInput = document.getElementById('crop-color');

  function getFrameBounds() {
    const clip = getSelectedClip();
    if (clip) player.layoutMediaFrame(clip);
    const fr = player.getFrameViewportRect();
    if (fr.w > 0 && fr.h > 0) return fr;
    const cw = cropCanvas.width || 640;
    const ch = cropCanvas.height || 360;
    return { x: 0, y: 0, w: cw, h: ch, orientedW: clip?.width || 1280, orientedH: clip?.height || 720 };
  }

  function syncCropBoxFromClip() {
    const clip = getSelectedClip();
    if (!clip) return;
    const crop = ensureClipCrop(clip);
    const frame = getFrameBounds();
    const b = crop.boxNorm;
    cropBox = {
      x: frame.x + b.x * frame.w,
      y: frame.y + b.y * frame.h,
      w: Math.max(20, b.w * frame.w),
      h: Math.max(20, b.h * frame.h),
    };
  }

  function commitCropBoxToClip() {
    const clip = getSelectedClip();
    if (!clip) return;
    const crop = ensureClipCrop(clip);
    const frame = getFrameBounds();
    const nx = Math.max(0, Math.min(0.96, (cropBox.x - frame.x) / frame.w));
    const ny = Math.max(0, Math.min(0.96, (cropBox.y - frame.y) / frame.h));
    const nw = Math.max(0.04, Math.min(1 - nx, cropBox.w / frame.w));
    const nh = Math.max(0.04, Math.min(1 - ny, cropBox.h / frame.h));
    crop.boxNorm = { x: nx, y: ny, w: nw, h: nh };
    player.applyStageVisuals(clip);
  }

  function syncCropPanel() {
    const clip = getSelectedClip();
    if (!clip) return;
    const crop = ensureClipCrop(clip);
    const idx = project.clips.findIndex((c) => c.id === clip.id) + 1;
    cropClipBadge.textContent = `Clip #${idx}`;

    cropEnabledCheckbox.checked = Boolean(crop.enabled);
    cropRadios.forEach((r) => { r.checked = r.value === crop.mode; });
    redactStyleRadios.forEach((r) => { r.checked = r.value === crop.redactStyle; });
    cropColorInput.value = crop.color || '#000000';
    redactStyleGroup.classList.toggle('hidden', crop.mode !== 'remove');
    cropAspectGroup.classList.toggle('hidden', crop.mode === 'remove');
    colorPickerWrapper.classList.toggle('hidden', crop.redactStyle !== 'color');

    document.querySelectorAll('#crop-aspect-presets .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.aspect === (crop.aspect || 'free'));
    });

    if (currentTab === 'crop-panel') {
      syncCropBoxFromClip();
    }
  }

  cropEnabledCheckbox.addEventListener('change', () => {
    const clip = getSelectedClip();
    if (!clip) return;
    const crop = ensureClipCrop(clip);
    crop.enabled = cropEnabledCheckbox.checked;
    player.applyStageVisuals(clip);
    renderTimelineClips();
  });

  cropPreviewModeCheckbox.addEventListener('change', () => {
    if (currentTab !== 'crop-panel') return;
    const previewCropped = cropPreviewModeCheckbox.checked;
    player.setEditCropMode(!previewCropped);
    cropCanvas.style.pointerEvents = previewCropped ? 'none' : 'auto';
    if (previewCropped) {
      const ctx = cropCanvas.getContext('2d');
      ctx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
    } else {
      syncCropBoxFromClip();
      drawCropBox();
    }
  });

  cropRadios.forEach((radio) => {
    radio.addEventListener('change', (e) => {
      const clip = getSelectedClip();
      if (!clip) return;
      const crop = ensureClipCrop(clip);
      crop.mode = e.target.value;
      crop.enabled = true;
      syncCropPanel();
      player.applyStageVisuals(clip);
      renderTimelineClips();
      if (currentTab === 'crop-panel' && !cropPreviewModeCheckbox.checked) drawCropBox();
    });
  });

  redactStyleRadios.forEach((radio) => {
    radio.addEventListener('change', (e) => {
      const clip = getSelectedClip();
      if (!clip) return;
      const crop = ensureClipCrop(clip);
      crop.redactStyle = e.target.value;
      crop.enabled = true;
      syncCropPanel();
      player.applyStageVisuals(clip);
      renderTimelineClips();
    });
  });

  cropColorInput.addEventListener('input', () => {
    const clip = getSelectedClip();
    if (!clip) return;
    const crop = ensureClipCrop(clip);
    crop.color = cropColorInput.value;
    player.applyStageVisuals(clip);
  });

  function parseAspectRatio(str) {
    if (!str || str === 'free') return null;
    const [a, b] = str.split(':').map(Number);
    return a > 0 && b > 0 ? a / b : null;
  }

  document.querySelectorAll('#crop-aspect-presets .chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const clip = getSelectedClip();
      if (!clip) return;
      const crop = ensureClipCrop(clip);
      crop.aspect = btn.dataset.aspect;
      crop.enabled = true;
      syncCropPanel();

      const ratio = parseAspectRatio(crop.aspect);
      const frame = getFrameBounds();
      if (ratio && frame.w > 20 && frame.h > 20) {
        let w = frame.w * 0.78;
        let h = w / ratio;
        if (h > frame.h * 0.88) {
          h = frame.h * 0.88;
          w = h * ratio;
        }
        cropBox = {
          x: frame.x + (frame.w - w) / 2,
          y: frame.y + (frame.h - h) / 2,
          w,
          h,
        };
        commitCropBoxToClip();
        if (currentTab === 'crop-panel' && !cropPreviewModeCheckbox.checked) drawCropBox();
        renderTimelineClips();
      }
    });
  });

  document.getElementById('apply-crop-all-btn').addEventListener('click', () => {
    const src = getSelectedClip();
    if (!src) return;
    const srcCrop = ensureClipCrop(src);
    project.clips.forEach((c) => {
      c.crop = {
        ...srcCrop,
        boxNorm: { ...srcCrop.boxNorm },
      };
    });
    refreshAllUI();
  });

  document.getElementById('reset-crop-btn').addEventListener('click', () => {
    const clip = getSelectedClip();
    if (!clip) return;
    clip.crop = createDefaultClipCrop();
    syncCropPanel();
    syncCropBoxFromClip();
    player.applyStageVisuals(clip);
    renderTimelineClips();
    if (currentTab === 'crop-panel' && !cropPreviewModeCheckbox.checked) drawCropBox();
  });

  function updateCropCanvasSize() {
    if (!stageMediaWrapper) return;
    const rect = stageMediaWrapper.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    cropCanvas.width = rect.width;
    cropCanvas.height = rect.height;
    const clip = getSelectedClip();
    if (clip) player.layoutMediaFrame(clip);
    if (currentTab === 'crop-panel' && !cropPreviewModeCheckbox.checked) {
      syncCropBoxFromClip();
      drawCropBox();
    }
  }
  window.addEventListener('resize', updateCropCanvasSize);

  function computeRealCropRect() {
    const clip = getSelectedClip();
    const frame = getFrameBounds();
    const b = clip?.crop?.boxNorm || { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
    const ow = frame.orientedW || clip?.width || 1280;
    const oh = frame.orientedH || clip?.height || 720;

    const realX = Math.max(0, Math.min(ow - 4, Math.round(b.x * ow)));
    const realY = Math.max(0, Math.min(oh - 4, Math.round(b.y * oh)));
    let realW = makeEven(Math.min(Math.round(b.w * ow), ow - realX), 2);
    let realH = makeEven(Math.min(Math.round(b.h * oh), oh - realY), 2);
    if (realX + realW > ow) realW = makeEven(ow - realX, 2);
    if (realY + realH > oh) realH = makeEven(oh - realY, 2);
    return { x: realX, y: realY, w: realW, h: realH };
  }

  function drawCropBox() {
    if (currentTab !== 'crop-panel' || cropPreviewModeCheckbox.checked) return;
    const ctx = cropCanvas.getContext('2d');
    ctx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);

    ctx.fillStyle = 'rgba(0,0,0,0.58)';
    ctx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
    ctx.clearRect(cropBox.x, cropBox.y, cropBox.w, cropBox.h);

    ctx.strokeStyle = 'rgba(255,255,255,0.38)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cropBox.x + cropBox.w / 3, cropBox.y);
    ctx.lineTo(cropBox.x + cropBox.w / 3, cropBox.y + cropBox.h);
    ctx.moveTo(cropBox.x + (cropBox.w / 3) * 2, cropBox.y);
    ctx.lineTo(cropBox.x + (cropBox.w / 3) * 2, cropBox.y + cropBox.h);
    ctx.moveTo(cropBox.x, cropBox.y + cropBox.h / 3);
    ctx.lineTo(cropBox.x + cropBox.w, cropBox.y + cropBox.h / 3);
    ctx.moveTo(cropBox.x, cropBox.y + (cropBox.h / 3) * 2);
    ctx.lineTo(cropBox.x + cropBox.w, cropBox.y + (cropBox.h / 3) * 2);
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(cropBox.x, cropBox.y, cropBox.w, cropBox.h);

    ctx.fillStyle = '#06b6d4';
    const hs = 5;
    const handles = [
      { x: cropBox.x - hs, y: cropBox.y - hs },
      { x: cropBox.x + cropBox.w / 2 - hs, y: cropBox.y - hs },
      { x: cropBox.x + cropBox.w - hs, y: cropBox.y - hs },
      { x: cropBox.x - hs, y: cropBox.y + cropBox.h / 2 - hs },
      { x: cropBox.x + cropBox.w - hs, y: cropBox.y + cropBox.h / 2 - hs },
      { x: cropBox.x - hs, y: cropBox.y + cropBox.h - hs },
      { x: cropBox.x + cropBox.w / 2 - hs, y: cropBox.y + cropBox.h - hs },
      { x: cropBox.x + cropBox.w - hs, y: cropBox.y + cropBox.h - hs },
    ];
    handles.forEach((h) => {
      ctx.fillRect(h.x, h.y, 10, 10);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.strokeRect(h.x, h.y, 10, 10);
    });

    const real = computeRealCropRect();
    document.getElementById('corner-tl').textContent = `${real.x}, ${real.y}`;
    document.getElementById('corner-tr').textContent = `${real.x + real.w}, ${real.y}`;
    document.getElementById('corner-bl').textContent = `${real.x}, ${real.y + real.h}`;
    document.getElementById('corner-br').textContent = `${real.x + real.w}, ${real.y + real.h}`;
  }

  function getHoverRegion(mouseX, mouseY) {
    const hit = 14;
    const { x: cx, y: cy, w: cw, h: ch } = cropBox;
    const near = (x, y) => Math.abs(x - mouseX) < hit && Math.abs(y - mouseY) < hit;
    if (near(cx, cy)) return 'tl';
    if (near(cx + cw, cy)) return 'tr';
    if (near(cx, cy + ch)) return 'bl';
    if (near(cx + cw, cy + ch)) return 'br';
    if (near(cx + cw / 2, cy)) return 't';
    if (near(cx + cw / 2, cy + ch)) return 'b';
    if (near(cx, cy + ch / 2)) return 'l';
    if (near(cx + cw, cy + ch / 2)) return 'r';
    if (mouseX > cx && mouseX < cx + cw && mouseY > cy && mouseY < cy + ch) return 'inside';
    return null;
  }

  cropCanvas.addEventListener('mousemove', (e) => {
    if (isDraggingCrop || isResizingCrop || isDrawingNewCrop) return;
    const rect = cropCanvas.getBoundingClientRect();
    const r = getHoverRegion(e.clientX - rect.left, e.clientY - rect.top);
    if (r === 'tl' || r === 'br') cropCanvas.style.cursor = 'nwse-resize';
    else if (r === 'tr' || r === 'bl') cropCanvas.style.cursor = 'nesw-resize';
    else if (r === 't' || r === 'b') cropCanvas.style.cursor = 'ns-resize';
    else if (r === 'l' || r === 'r') cropCanvas.style.cursor = 'ew-resize';
    else if (r === 'inside') cropCanvas.style.cursor = 'move';
    else cropCanvas.style.cursor = 'crosshair';
  });

  cropCanvas.addEventListener('mousedown', (e) => {
    const clip = getSelectedClip();
    if (!clip) return;
    const crop = ensureClipCrop(clip);
    const frame = getFrameBounds();
    const rect = cropCanvas.getBoundingClientRect();
    const mx = Math.max(frame.x, Math.min(e.clientX - rect.left, frame.x + frame.w));
    const my = Math.max(frame.y, Math.min(e.clientY - rect.top, frame.y + frame.h));
    const region = getHoverRegion(mx, my);

    crop.enabled = true;
    cropEnabledCheckbox.checked = true;

    if (region === 'inside') {
      isDraggingCrop = true;
    } else if (region) {
      resizeHandle = region;
      isResizingCrop = true;
    } else {
      isDrawingNewCrop = true;
      newCropStartX = mx;
      newCropStartY = my;
      cropBox = { x: mx, y: my, w: 0, h: 0 };
    }
    dragStartX = mx;
    dragStartY = my;
    initialCropBox = { ...cropBox };
  });

  // Dock resizer
  const dockResizer = document.getElementById('dock-resizer');
  const timelineDock = document.getElementById('timeline-dock');
  let isResizingDock = false;
  let dockStartY = 0;
  let dockStartHeight = 0;

  dockResizer.addEventListener('mousedown', (e) => {
    isResizingDock = true;
    dockStartY = e.clientY;
    dockStartHeight = timelineDock.offsetHeight;
    document.body.style.cursor = 'ns-resize';
  });

  window.addEventListener('mousemove', (e) => {
    if (isResizingDock) {
      const dy = dockStartY - e.clientY;
      const newH = Math.max(120, Math.min(dockStartHeight + dy, window.innerHeight * 0.55));
      timelineDock.style.height = `${newH}px`;
      updateCropCanvasSize();
      return;
    }

    if (!isDraggingCrop && !isResizingCrop && !isDrawingNewCrop) return;
    const frame = getFrameBounds();
    const rect = cropCanvas.getBoundingClientRect();
    const mx = Math.max(frame.x, Math.min(e.clientX - rect.left, frame.x + frame.w));
    const my = Math.max(frame.y, Math.min(e.clientY - rect.top, frame.y + frame.h));
    const dx = mx - dragStartX;
    const dy = my - dragStartY;

    if (isDrawingNewCrop) {
      cropBox.w = Math.max(20, Math.abs(mx - newCropStartX));
      cropBox.h = Math.max(20, Math.abs(my - newCropStartY));
      cropBox.x = Math.min(mx, newCropStartX);
      cropBox.y = Math.min(my, newCropStartY);
    } else if (isDraggingCrop) {
      cropBox.x = Math.max(frame.x, Math.min(initialCropBox.x + dx, frame.x + frame.w - cropBox.w));
      cropBox.y = Math.max(frame.y, Math.min(initialCropBox.y + dy, frame.y + frame.h - cropBox.h));
    } else if (isResizingCrop) {
      if (resizeHandle.includes('l')) {
        let newX = Math.max(frame.x, initialCropBox.x + dx);
        let newW = initialCropBox.w - (newX - initialCropBox.x);
        if (newW < 20) {
          newX = initialCropBox.x + initialCropBox.w - 20;
          newW = 20;
        }
        cropBox.x = newX;
        cropBox.w = newW;
      }
      if (resizeHandle.includes('r')) {
        cropBox.w = Math.max(20, Math.min(initialCropBox.w + dx, frame.x + frame.w - initialCropBox.x));
      }
      if (resizeHandle.includes('t')) {
        let newY = Math.max(frame.y, initialCropBox.y + dy);
        let newH = initialCropBox.h - (newY - initialCropBox.y);
        if (newH < 20) {
          newY = initialCropBox.y + initialCropBox.h - 20;
          newH = 20;
        }
        cropBox.y = newY;
        cropBox.h = newH;
      }
      if (resizeHandle.includes('b')) {
        cropBox.h = Math.max(20, Math.min(initialCropBox.h + dy, frame.y + frame.h - initialCropBox.y));
      }
    }
    commitCropBoxToClip();
    drawCropBox();
  });

  window.addEventListener('mouseup', () => {
    if (isResizingDock) {
      isResizingDock = false;
      document.body.style.cursor = '';
      return;
    }
    if (isDraggingCrop || isResizingCrop || isDrawingNewCrop) {
      isDraggingCrop = false;
      isResizingCrop = false;
      isDrawingNewCrop = false;
      resizeHandle = '';
      if (cropBox.w < 20) cropBox.w = 20;
      if (cropBox.h < 20) cropBox.h = 20;
      commitCropBoxToClip();
      renderTimelineClips();
      drawCropBox();
    }
  });

  function handleTouch(e, mouseType) {
    if (e.touches && e.touches.length > 1) return;
    e.preventDefault();
    const touch = e.changedTouches[0];
    const ev = new MouseEvent(mouseType, {
      clientX: touch.clientX,
      clientY: touch.clientY,
      bubbles: true,
    });
    if (mouseType === 'mousedown') cropCanvas.dispatchEvent(ev);
    else window.dispatchEvent(ev);
  }
  cropCanvas.addEventListener('touchstart', (e) => handleTouch(e, 'mousedown'), { passive: false });
  window.addEventListener('touchmove', (e) => {
    if (isDraggingCrop || isResizingCrop || isDrawingNewCrop || isResizingDock) handleTouch(e, 'mousemove');
  }, { passive: false });
  window.addEventListener('touchend', (e) => {
    if (isDraggingCrop || isResizingCrop || isDrawingNewCrop || isResizingDock) handleTouch(e, 'mouseup');
  });

  // --- Effects & Text Overlay Panel ---
  const fxBrightness = document.getElementById('fx-brightness');
  const fxContrast = document.getElementById('fx-contrast');
  const fxSaturation = document.getElementById('fx-saturation');
  const fxFadeIn = document.getElementById('fx-fade-in');
  const fxFadeOut = document.getElementById('fx-fade-out');
  const textOverlayEnabled = document.getElementById('text-overlay-enabled');
  const textOverlayInput = document.getElementById('text-overlay-input');
  const textOverlaySize = document.getElementById('text-overlay-size');
  const textOverlayColor = document.getElementById('text-overlay-color');
  const textOverlayBgColor = document.getElementById('text-overlay-bgcolor');
  const textOverlayY = document.getElementById('text-overlay-y');

  function syncEffectsPanel() {
    fxBrightness.value = project.colorAdjust.brightness;
    document.getElementById('fx-bright-val').textContent = project.colorAdjust.brightness;
    fxContrast.value = project.colorAdjust.contrast;
    document.getElementById('fx-contrast-val').textContent = project.colorAdjust.contrast;
    fxSaturation.value = project.colorAdjust.saturation;
    document.getElementById('fx-sat-val').textContent = project.colorAdjust.saturation;

    document.querySelectorAll('#color-presets .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === project.colorAdjust.preset);
    });

    fxFadeIn.value = project.settings.fadeIn;
    fxFadeOut.value = project.settings.fadeOut;
    textOverlayEnabled.checked = project.textOverlay.enabled;
    textOverlayInput.value = project.textOverlay.text;
    textOverlaySize.value = project.textOverlay.fontSize;
    textOverlayColor.value = project.textOverlay.color;
    textOverlayBgColor.value = project.textOverlay.bgColor;
    textOverlayY.value = project.textOverlay.yPercent;
  }

  document.querySelectorAll('#color-presets .chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      project.colorAdjust.preset = btn.dataset.preset;
      syncEffectsPanel();
      player.renderAtTime(player.currentTime, false);
    });
  });

  document.getElementById('reset-color-btn').addEventListener('click', () => {
    project.colorAdjust = { preset: 'none', brightness: 0, contrast: 1, saturation: 1 };
    syncEffectsPanel();
    player.renderAtTime(player.currentTime, false);
  });

  fxBrightness.addEventListener('input', () => {
    project.colorAdjust.brightness = parseFloat(fxBrightness.value);
    document.getElementById('fx-bright-val').textContent = fxBrightness.value;
    player.renderAtTime(player.currentTime, false);
  });

  fxContrast.addEventListener('input', () => {
    project.colorAdjust.contrast = parseFloat(fxContrast.value);
    document.getElementById('fx-contrast-val').textContent = fxContrast.value;
    player.renderAtTime(player.currentTime, false);
  });

  fxSaturation.addEventListener('input', () => {
    project.colorAdjust.saturation = parseFloat(fxSaturation.value);
    document.getElementById('fx-sat-val').textContent = fxSaturation.value;
    player.renderAtTime(player.currentTime, false);
  });

  fxFadeIn.addEventListener('change', () => {
    project.settings.fadeIn = Math.max(0, Math.min(5, parseFloat(fxFadeIn.value) || 0));
  });

  fxFadeOut.addEventListener('change', () => {
    project.settings.fadeOut = Math.max(0, Math.min(5, parseFloat(fxFadeOut.value) || 0));
  });

  textOverlayEnabled.addEventListener('change', () => {
    project.textOverlay.enabled = textOverlayEnabled.checked;
    player.renderAtTime(player.currentTime, false);
  });

  textOverlayInput.addEventListener('input', () => {
    project.textOverlay.text = textOverlayInput.value;
    if (textOverlayInput.value.trim() && !project.textOverlay.enabled) {
      project.textOverlay.enabled = true;
      textOverlayEnabled.checked = true;
    }
    player.renderAtTime(player.currentTime, false);
  });

  textOverlaySize.addEventListener('change', () => {
    project.textOverlay.fontSize = Math.max(16, Math.min(120, parseInt(textOverlaySize.value, 10) || 42));
    player.renderAtTime(player.currentTime, false);
  });

  textOverlayColor.addEventListener('input', () => {
    project.textOverlay.color = textOverlayColor.value;
    player.renderAtTime(player.currentTime, false);
  });

  textOverlayBgColor.addEventListener('input', () => {
    project.textOverlay.bgColor = textOverlayBgColor.value;
    player.renderAtTime(player.currentTime, false);
  });

  textOverlayY.addEventListener('input', () => {
    project.textOverlay.yPercent = parseInt(textOverlayY.value, 10);
    player.renderAtTime(player.currentTime, false);
  });

  // --- Processing & Export ---
  function setProgress(pct) {
    const safe = Math.max(0, Math.min(100, Math.round(pct || 0)));
    progressBarFill.style.width = `${safe}%`;
    progressText.textContent = `${safe}%`;
  }

  function setStatus(msg) {
    progressStatus.textContent = msg;
  }

  async function showProcessing(initialStatus = 'Preparing media...') {
    if (recordState === 'recording' || recordState === 'paused') {
      await finalizeAndSaveVoiceRecording();
    } else if (recordState === 'armed') {
      await cancelVoiceRecording();
    }
    player.pause();
    processingOverlay.classList.remove('hidden');
    setStatus(initialStatus);
    setProgress(0);
  }

  function hideProcessing() {
    processingOverlay.classList.add('hidden');
  }

  cancelProcessingBtn.addEventListener('click', () => {
    cancelFFmpeg();
    hideProcessing();
  });

  function buildExportPayload(forceCropEnabled = false) {
    if (forceCropEnabled) {
      const clip = getSelectedClip();
      if (clip) {
        const crop = ensureClipCrop(clip);
        crop.enabled = true;
      }
    }
    return project;
  }

  async function runVideoExport({ forceCrop = false } = {}) {
    if (!project.clips.length) return;
    try {
      await showProcessing('Initializing FFmpeg engine...');
      const payload = buildExportPayload(forceCrop);
      const blob = await exportProject(payload, setProgress, setStatus);
      hideProcessing();
      showResult(blob, 'video');
    } catch (err) {
      hideProcessing();
      if (String(err?.message).includes('cancelled')) return;
      console.error(err);
      alert('Error processing video: ' + (err.message || err));
    }
  }

  document.getElementById('top-export-btn').addEventListener('click', () => runVideoExport());
  document.getElementById('export-from-merge-btn').addEventListener('click', () => runVideoExport());
  document.getElementById('export-from-audio-btn').addEventListener('click', () => runVideoExport());
  document.getElementById('export-from-effects-btn').addEventListener('click', () => runVideoExport());
  document.getElementById('apply-crop-btn').addEventListener('click', () => {
    const clip = getSelectedClip();
    if (clip) {
      ensureClipCrop(clip).enabled = true;
      cropEnabledCheckbox.checked = true;
    }
    runVideoExport({ forceCrop: true });
  });

  document.getElementById('apply-trim-btn').addEventListener('click', async () => {
    clearTrimError();
    const vClip = getSelectedVideoClip();
    if (!vClip) {
      showTrimError('No video clip available to trim.');
      return;
    }
    const hasCutRegions = (vClip.cutRegions || []).length > 0;
    const hasInOutTrim =
      (vClip.trimStart || 0) > 0.05 || (vClip.trimEnd ?? vClip.duration) < vClip.duration - 0.05;
    if (!hasCutRegions && !hasInOutTrim) {
      showTrimError('Add at least one cut region below before applying trim.');
      return;
    }
    if (hasCutRegions) {
      vClip.cutRegions.forEach((r) => touchedRegions.add(r.id));
      const valid = applyTrimValidationUI(vClip, true);
      if (!valid) return;
    }
    await runVideoExport();
  });

  document.getElementById('export-audio-only-btn').addEventListener('click', async () => {
    if (!project.clips.length) return;
    try {
      await showProcessing('Extracting audio track...');
      const blob = await exportAudioOnly(project, setProgress, setStatus);
      hideProcessing();
      showResult(blob, 'audio');
    } catch (err) {
      hideProcessing();
      if (String(err?.message).includes('cancelled')) return;
      console.error(err);
      alert('Audio extract failed: ' + (err.message || err));
    }
  });

  function showResult(blob, kind = 'video') {
    workspace.classList.add('hidden');
    topbarEditorActions.classList.add('hidden');
    resultWorkspace.classList.remove('hidden');

    if (currentResultUrl) {
      try { URL.revokeObjectURL(currentResultUrl); } catch {}
    }

    currentResultBlob = blob;
    currentResultType = kind;
    currentResultUrl = URL.createObjectURL(blob);

    continueEditingBtn.classList.toggle('hidden', kind === 'audio');

    if (kind === 'audio') {
      resultVideo.classList.add('hidden');
      resultVideo.src = '';
      resultAudio.classList.remove('hidden');
      resultAudio.src = currentResultUrl;
      resultMeta.textContent = `MP3 Audio • ${formatFileSize(blob.size)}`;
    } else {
      resultAudio.classList.add('hidden');
      resultAudio.src = '';
      resultVideo.classList.remove('hidden');
      resultVideo.src = currentResultUrl;
      const { totalDuration } = getTimelineLayout(
        project.clips,
        project.settings.transition,
        project.settings.transitionDuration
      );
      resultMeta.textContent = `MP4 Video • ~${formatTime(totalDuration)} • ${formatFileSize(blob.size)}`;
    }
  }

  downloadBtn.addEventListener('click', async () => {
    if (!currentResultBlob) return;
    const isAudio = currentResultType === 'audio';
    const suggestedName = isAudio ? 'extracted-audio.mp3' : 'edited-video.mp4';
    const mime = isAudio ? 'audio/mpeg' : 'video/mp4';
    const ext = isAudio ? '.mp3' : '.mp4';

    try {
      if (window.showSaveFilePicker) {
        const handle = await window.showSaveFilePicker({
          suggestedName,
          types: [{ description: isAudio ? 'MP3 Audio' : 'MP4 Video', accept: { [mime]: [ext] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(currentResultBlob);
        await writable.close();
      } else {
        const url = URL.createObjectURL(currentResultBlob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = suggestedName;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        }, 120);
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('Error saving file:', err);
        alert('Failed to save file.');
      }
    }
  });

  backToEditorBtn.addEventListener('click', () => {
    resultVideo.pause();
    resultAudio.pause();
    resultWorkspace.classList.add('hidden');
    workspace.classList.remove('hidden');
    topbarEditorActions.classList.remove('hidden');
    setTimeout(updateCropCanvasSize, 60);
  });

  continueEditingBtn.addEventListener('click', async () => {
    if (!currentResultBlob || currentResultType !== 'video') {
      alert('Continue editing works on exported video files.');
      return;
    }
    const file = new File([currentResultBlob], 'edited-video.mp4', { type: 'video/mp4' });
    resetProjectState();
    await handleMediaFiles([file]);
  });

  function resetProjectState() {
    if (recordState !== 'idle') cancelVoiceRecording();
    player.destroy();
    project.clips.forEach((c) => {
      if (c.url) try { URL.revokeObjectURL(c.url); } catch {}
    });
    project.audioTracks.forEach((t) => {
      if (t.url) try { URL.revokeObjectURL(t.url); } catch {}
    });
    project = createInitialProject();
    selectedClipId = null;
    selectedAudioTrackId = null;
    touchedRegions.clear();
    mainVideo.src = '';
    mainVideo.removeAttribute('data-clip-id');
    mainImage.src = '';
    mainImage.removeAttribute('data-clip-id');
  }

  editAgainBtn.addEventListener('click', () => {
    resetProjectState();
    resultVideo.pause();
    resultAudio.pause();
    resultVideo.src = '';
    resultAudio.src = '';
    resultWorkspace.classList.add('hidden');
    workspace.classList.add('hidden');
    topbarEditorActions.classList.add('hidden');
    projectSummaryPill.classList.add('hidden');
    editAgainBtn.classList.add('hidden');
    uploadZone.classList.remove('hidden');
  });

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
});
