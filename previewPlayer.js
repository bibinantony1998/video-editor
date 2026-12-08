import { getStudioTimelineLayout, getTimelineLayout, getVideoKeepSegments, isAudioTrackMuted } from './mediaUtils.js';

export class TimelinePreviewPlayer {
  constructor({
    videoEl,
    imageEl,
    mediaWrapperEl,
    cropFrameEl,
    transformLayerEl,
    redactBoxEl,
    textOverlayEl,
    onTimeUpdate,
    onPlayStateChange,
    onClipChange,
    onPlaybackEnded,
    onAudioBlocked,
  }) {
    this.videoEl = videoEl;
    this.imageEl = imageEl;
    this.mediaWrapperEl = mediaWrapperEl;
    this.cropFrameEl = cropFrameEl;
    this.transformLayerEl = transformLayerEl;
    this.redactBoxEl = redactBoxEl;
    this.textOverlayEl = textOverlayEl;
    this.onTimeUpdate = onTimeUpdate;
    this.onPlayStateChange = onPlayStateChange;
    this.onClipChange = onClipChange;
    this.onPlaybackEnded = onPlaybackEnded;
    this.onAudioBlocked = onAudioBlocked;

    this.project = null;
    this.currentTime = 0;
    this.totalDuration = 0;
    this.isPlaying = false;
    this.rafId = null;
    this.lastFrameTs = 0;
    this.activeClipId = null;
    this.pendingVideoSeek = null;
    this.showUncroppedForEditing = false;
    this.lastFrameRect = { x: 0, y: 0, w: 0, h: 0, orientedW: 1280, orientedH: 720 };
    this.lastSeekTs = 0;
    this._unlockingVideo = false;
    this._videoPlayPending = false;
    this._audioUnlocked = false;
    this._unlockingAudioIds = new Set();
    this._renderedMediaKey = null;
    this._activeAudioIds = new Set();
    this.audioPool = new Map(); // trackId -> HTMLAudioElement
  }

  setProject(project) {
    this.project = project;
    this.recalculateLayout();
    this.syncAudioPool();
    this.renderAtTime(this.currentTime, false);
  }

  setEditCropMode(isEditingUncropped) {
    this.showUncroppedForEditing = Boolean(isEditingUncropped);
    const active = this.getActiveItemAt(this.currentTime);
    if (active) {
      this.applyStageVisuals(active.clip);
    }
  }

  getFrameViewportRect() {
    return { ...this.lastFrameRect };
  }

  recalculateLayout() {
    if (!this.project || !this.project.clips.length) {
      this.layout = { items: [], totalDuration: 0 };
      this.totalDuration = 0;
      this.currentTime = 0;
      return;
    }
    this.layout = this.project.useTimelinePositions
      ? getStudioTimelineLayout(this.project.clips)
      : getTimelineLayout(
          this.project.clips,
          this.project.settings?.transition || 'none',
          this.project.settings?.transitionDuration || 0.5
        );
    this.totalDuration = this.layout.totalDuration;
    if (this.currentTime > this.totalDuration) {
      this.currentTime = Math.max(0, this.totalDuration);
    }
  }

  syncAudioPool() {
    if (!this.project) return;
    const validIds = new Set((this.project.audioTracks || []).map((t) => t.id));
    for (const [id, el] of this.audioPool.entries()) {
      if (!validIds.has(id)) {
        el.pause();
        el.src = '';
        this.audioPool.delete(id);
      }
    }
    for (const track of this.project.audioTracks || []) {
      if (!this.audioPool.has(track.id)) {
        const el = new Audio();
        el.preload = 'auto';
        el.src = track.url;
        this.audioPool.set(track.id, el);
      }
    }
  }

  getActiveItemAt(t) {
    const items = this.layout?.items || [];
    if (!items.length) return null;
    const clamped = Math.max(0, Math.min(t, this.totalDuration));
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const isLast = i === items.length - 1;
      if (clamped >= it.start && (isLast ? clamped <= it.end : clamped < it.end)) {
        return it;
      }
    }
    // In gap-aware Studio mode, t may fall inside an empty space gap!
    if (this.project?.useTimelinePositions) {
      return null;
    }
    return items[items.length - 1];
  }

  previewSourceFrame(clip, sourceTime) {
    if (!clip) return;
    this.applyStageVisuals(clip);
    if (clip.type === 'image') {
      if (!this.videoEl.paused) this.videoEl.pause();
      this.videoEl.classList.add('hidden');
      this.imageEl.classList.remove('hidden');
      if (this.imageEl.dataset.clipId !== String(clip.id)) {
        this.imageEl.src = clip.url;
        this.imageEl.dataset.clipId = String(clip.id);
      }
      return;
    }
    this.imageEl.classList.add('hidden');
    this.videoEl.classList.remove('hidden');
    this.videoEl.style.objectFit = 'fill';
    const clamped = Math.max(0, Math.min(sourceTime, clip.duration || 0));
    if (this.videoEl.dataset.clipUrl !== clip.url) {
      this.videoEl.dataset.clipId = String(clip.id);
      this.videoEl.dataset.clipUrl = clip.url;
      this.pendingVideoSeek = clamped;
      this.videoEl.src = clip.url;
      this.videoEl.onloadeddata = () => {
        if (this.pendingVideoSeek !== null) {
          try { this.videoEl.currentTime = this.pendingVideoSeek; } catch {}
          this.pendingVideoSeek = null;
        }
      };
    } else if (this.videoEl.readyState >= 1 && !this.videoEl.seeking) {
      this.videoEl.dataset.clipId = String(clip.id);
      try { this.videoEl.currentTime = clamped; } catch {}
    }
  }

  mapClipTimeToVideoSourceTime(clip, elapsedInClip) {
    const segs = getVideoKeepSegments(clip);
    const speed = Math.max(0.25, Math.min(4, Number(clip.speed) || 1));
    let remainingRaw = Math.max(0, elapsedInClip) * speed;

    for (const seg of segs) {
      const segDur = seg.end - seg.start;
      if (remainingRaw <= segDur + 0.001) {
        return Math.min(seg.end, seg.start + remainingRaw);
      }
      remainingRaw -= segDur;
    }
    return segs.length ? segs[segs.length - 1].end : 0;
  }

  layoutMediaFrame(clip) {
    if (!clip || !this.mediaWrapperEl || !this.cropFrameEl || !this.transformLayerEl) return;
    const availW = this.mediaWrapperEl.clientWidth;
    const availH = this.mediaWrapperEl.clientHeight;
    if (availW <= 0 || availH <= 0) return;

    const rot = Number(clip.rotation) || 0;
    const rawW = clip.width || 1280;
    const rawH = clip.height || 720;
    const orientedW = rot === 90 || rot === 270 ? rawH : rawW;
    const orientedH = rot === 90 || rot === 270 ? rawW : rawH;

    const crop = clip.crop;
    const hasKeepCrop =
      Boolean(crop?.enabled && crop.mode === 'keep' && crop.boxNorm) && !this.showUncroppedForEditing;
    const hasRedact =
      Boolean(crop?.enabled && crop.mode === 'remove' && crop.boxNorm);

    const b = hasKeepCrop ? crop.boxNorm : { x: 0, y: 0, w: 1, h: 1 };
    const safeW = Math.max(0.02, Math.min(1, b.w || 1));
    const safeH = Math.max(0.02, Math.min(1, b.h || 1));
    const safeX = Math.max(0, Math.min(1 - safeW, b.x || 0));
    const safeY = Math.max(0, Math.min(1 - safeH, b.y || 0));

    const viewW = orientedW * safeW;
    const viewH = orientedH * safeH;
    const scale = Math.min(availW / viewW, availH / viewH);
    const frameW = Math.max(10, viewW * scale);
    const frameH = Math.max(10, viewH * scale);
    const frameX = (availW - frameW) / 2;
    const frameY = (availH - frameH) / 2;

    this.cropFrameEl.style.width = `${frameW}px`;
    this.cropFrameEl.style.height = `${frameH}px`;
    this.cropFrameEl.style.left = `${frameX}px`;
    this.cropFrameEl.style.top = `${frameY}px`;
    this.cropFrameEl.style.backgroundColor = clip.type === 'image' ? (clip.bgColor || '#000000') : '#000000';

    this.lastFrameRect = { x: frameX, y: frameY, w: frameW, h: frameH, orientedW, orientedH };

    const fullOrientedW = orientedW * scale;
    const fullOrientedH = orientedH * scale;
    const offsetLeft = -safeX * fullOrientedW;
    const offsetTop = -safeY * fullOrientedH;

    const sx = clip.flipH ? -1 : 1;
    const sy = clip.flipV ? -1 : 1;

    if (rot === 90 || rot === 270) {
      this.transformLayerEl.style.width = `${fullOrientedH}px`;
      this.transformLayerEl.style.height = `${fullOrientedW}px`;
      this.transformLayerEl.style.left = `${offsetLeft + (fullOrientedW - fullOrientedH) / 2}px`;
      this.transformLayerEl.style.top = `${offsetTop + (fullOrientedH - fullOrientedW) / 2}px`;
    } else {
      this.transformLayerEl.style.width = `${fullOrientedW}px`;
      this.transformLayerEl.style.height = `${fullOrientedH}px`;
      this.transformLayerEl.style.left = `${offsetLeft}px`;
      this.transformLayerEl.style.top = `${offsetTop}px`;
    }
    this.transformLayerEl.style.transform = `scale(${sx}, ${sy}) rotate(${rot}deg)`;

    // Live Redact box preview (shows in both Crop tab and merged playback!)
    if (this.redactBoxEl) {
      if (hasRedact) {
        const rb = crop.boxNorm;
        this.redactBoxEl.classList.remove('hidden');
        this.redactBoxEl.style.left = `${(rb.x || 0) * 100}%`;
        this.redactBoxEl.style.top = `${(rb.y || 0) * 100}%`;
        this.redactBoxEl.style.width = `${(rb.w || 0) * 100}%`;
        this.redactBoxEl.style.height = `${(rb.h || 0) * 100}%`;
        if (crop.redactStyle === 'blur') {
          this.redactBoxEl.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
          this.redactBoxEl.style.backdropFilter = 'blur(18px)';
          this.redactBoxEl.style.webkitBackdropFilter = 'blur(18px)';
        } else {
          this.redactBoxEl.style.backgroundColor = crop.color || '#000000';
          this.redactBoxEl.style.backdropFilter = 'none';
          this.redactBoxEl.style.webkitBackdropFilter = 'none';
        }
      } else {
        this.redactBoxEl.classList.add('hidden');
      }
    }
  }

  applyStageVisuals(clip) {
    if (!clip) return;
    this.layoutMediaFrame(clip);

    // Color adjustments CSS preview
    const adj = this.project?.colorAdjust || {};
    const filters = [];
    if (adj.preset === 'bw') filters.push('grayscale(1)');
    else if (adj.preset === 'sepia') filters.push('sepia(1)');
    else if (adj.preset === 'vivid') filters.push('contrast(1.12) saturate(1.35)');
    else if (adj.preset === 'warm') filters.push('sepia(0.18) saturate(1.15)');
    else if (adj.preset === 'cool') filters.push('hue-rotate(10deg) saturate(1.05)');

    const b = Number(adj.brightness) || 0;
    const c = Number(adj.contrast ?? 1);
    const s = Number(adj.saturation ?? 1);
    if (Math.abs(b) > 0.005) filters.push(`brightness(${(1 + b).toFixed(2)})`);
    if (Math.abs(c - 1) > 0.005) filters.push(`contrast(${c.toFixed(2)})`);
    if (Math.abs(s - 1) > 0.005) filters.push(`saturate(${s.toFixed(2)})`);

    const filterCss = filters.length ? filters.join(' ') : 'none';
    this.videoEl.style.filter = filterCss;
    this.imageEl.style.filter = filterCss;

    // Text overlay preview
    const txt = this.project?.textOverlay;
    if (this.textOverlayEl) {
      const tStart = Number(txt?.startTime) || 0;
      const tEnd = Number(txt?.endTime);
      const inRange =
        !txt?.endTime ||
        tEnd <= tStart ||
        (this.currentTime >= tStart && this.currentTime <= tEnd);
      if (txt?.enabled && txt?.text?.trim() && inRange) {
        this.textOverlayEl.classList.remove('hidden');
        this.textOverlayEl.textContent = txt.text;
        this.textOverlayEl.style.left = `${txt.xPercent ?? 50}%`;
        this.textOverlayEl.style.top = `${txt.yPercent ?? 85}%`;
        this.textOverlayEl.style.color = txt.color || '#ffffff';
        this.textOverlayEl.style.fontWeight = txt.bold ? '700' : '500';
        this.textOverlayEl.style.fontSize = `${Math.max(12, Math.round((txt.fontSize || 42) * 0.55))}px`;
        const bgOp = txt.bgOpacity ?? 0.55;
        this.textOverlayEl.style.background =
          bgOp > 0 ? this.hexToRgba(txt.bgColor || '#000000', bgOp) : 'transparent';
        this.textOverlayEl.style.textShadow =
          txt.shadow !== false ? '0 2px 6px rgba(0,0,0,0.8)' : 'none';
      } else {
        this.textOverlayEl.classList.add('hidden');
      }
    }
  }

  hexToRgba(hex, alpha) {
    const c = hex.replace('#', '');
    if (c.length !== 6) return `rgba(0,0,0,${alpha})`;
    const r = parseInt(c.slice(0, 2), 16);
    const g = parseInt(c.slice(2, 4), 16);
    const b = parseInt(c.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  renderAtTime(t, forceSeek = false) {
    this.recalculateLayout();
    this.currentTime = Math.max(0, Math.min(t, this.totalDuration));

    const active = this.getActiveItemAt(this.currentTime);
    if (!active) {
      this._renderedMediaKey = 'gap';
      this.syncSilentHoldVideo();
      this.videoEl.classList.add('hidden');
      this.imageEl.classList.add('hidden');
      if (this.redactBoxEl) this.redactBoxEl.classList.add('hidden');
      this.syncExternalAudio();
      this.onTimeUpdate?.(this.currentTime, this.totalDuration, null);
      return;
    }

    const { clip, start } = active;
    if (this.activeClipId !== clip.id) {
      this.activeClipId = clip.id;
      this.onClipChange?.(clip);
    }

    const elapsedInClip = Math.max(0, this.currentTime - start);
    this.applyStageVisuals(clip);

    if (clip.type === 'image') {
      this._renderedMediaKey = `image:${clip.id}`;
      this.syncSilentHoldVideo();
      this.videoEl.classList.add('hidden');
      this.imageEl.classList.remove('hidden');
      if (this.imageEl.dataset.clipId !== String(clip.id)) {
        this.imageEl.src = clip.url;
        this.imageEl.dataset.clipId = String(clip.id);
      }
      this.imageEl.style.objectFit = clip.fitMode === 'cover' ? 'cover' : 'contain';
    } else {
      this._unlockingVideo = false;
      const targetMediaKey = `video:${clip.id}`;
      const enteredClipFromOtherState = this._renderedMediaKey !== targetMediaKey;
      this._renderedMediaKey = targetMediaKey;

      this.imageEl.classList.add('hidden');
      this.videoEl.classList.remove('hidden');
      this.videoEl.style.objectFit = 'fill';

      const targetSrcTime = this.mapClipTimeToVideoSourceTime(clip, elapsedInClip);
      const hasCuts = (clip.cutRegions || []).length > 0;
      const speed = Math.max(0.25, Math.min(4, Number(clip.speed) || 1));
      const muteAll = Boolean(this.project?.audio?.muteOriginalAudio || clip.muted);
      const origVol = muteAll
        ? 0
        : Math.min(1, Math.max(0, (clip.volume ?? 1) * (this.project?.audio?.originalVolume ?? 1)));

      const shouldMute = muteAll || origVol <= 0.001;
      if (this.videoEl.muted !== shouldMute) this.videoEl.muted = shouldMute;
      if (Math.abs(this.videoEl.volume - origVol) > 0.001) this.videoEl.volume = origVol;
      if (Math.abs((this.videoEl.playbackRate || 1) - speed) > 0.001) {
        this.videoEl.playbackRate = speed;
      }

      const attachLoadedHandler = () => {
        this.videoEl.onloadeddata = () => {
          if (this.pendingVideoSeek !== null) {
            try {
              this.lastSeekTs = performance.now();
              this.videoEl.currentTime = this.pendingVideoSeek;
            } catch {}
            this.pendingVideoSeek = null;
          }
          if (this.isPlaying && this.videoEl.paused) {
            this.attemptVideoPlay();
          }
        };
      };

      const needsNewSrc = this.videoEl.dataset.clipUrl !== clip.url;
      this.videoEl.dataset.clipId = String(clip.id);
      if (needsNewSrc) {
        this.videoEl.dataset.clipUrl = clip.url;
        this.pendingVideoSeek = targetSrcTime;
        this.lastSeekTs = performance.now();
        this.videoEl.src = clip.url;
        attachLoadedHandler();
      } else if (this.videoEl.readyState < 1) {
        if (enteredClipFromOtherState || forceSeek) {
          this.pendingVideoSeek = targetSrcTime;
          attachLoadedHandler();
        }
      } else {
        const settleElapsed = performance.now() - (this.lastSeekTs || 0);
        const drift = Math.abs(this.videoEl.currentTime - targetSrcTime);
        const needsSeek =
          forceSeek ||
          (enteredClipFromOtherState && drift > 0.05) ||
          (!this.isPlaying && drift > 0.04) ||
          (this.isPlaying && (hasCuts || this.videoEl.paused) && settleElapsed > 450 && drift > 0.85);
        if (!this.videoEl.seeking && needsSeek) {
          try {
            this.lastSeekTs = performance.now();
            this.videoEl.currentTime = targetSrcTime;
          } catch {}
        }
      }

      if (this.isPlaying) {
        if (this.videoEl.paused) {
          this.attemptVideoPlay();
        }
      } else if (!this.videoEl.paused) {
        this.videoEl.pause();
      }
    }

    this.syncExternalAudio();
    this.onTimeUpdate?.(this.currentTime, this.totalDuration, active);
  }

  syncExternalAudio() {
    if (!this.project) return;
    for (const track of this.project.audioTracks || []) {
      const el = this.audioPool.get(track.id);
      if (!el) continue;

      if (isAudioTrackMuted(this.project, track)) {
        this._activeAudioIds.delete(track.id);
        this._unlockingAudioIds.delete(track.id);
        if (!el.paused) el.pause();
        continue;
      }

      const offset = Math.max(0, Number(track.startOffset) || 0);
      const tStart = Math.max(0, Number(track.trimStart) || 0);
      const tEnd = Math.max(tStart + 0.1, Number(track.trimEnd ?? track.duration) || 1);
      const trimmedLen = tEnd - tStart;
      const rel = this.currentTime - offset;

      const isActive =
        rel >= 0 &&
        (track.loop || rel < trimmedLen) &&
        (track.fitToVideo === false || this.currentTime < this.totalDuration);

      if (!isActive) {
        this._activeAudioIds.delete(track.id);
        if ((!this.isPlaying || !this._unlockingAudioIds.has(track.id)) && !el.paused) {
          el.pause();
        }
        continue;
      }

      this._unlockingAudioIds.delete(track.id);
      const justActivated = !this._activeAudioIds.has(track.id);
      this._activeAudioIds.add(track.id);

      const targetAudioTime = tStart + (track.loop ? rel % trimmedLen : rel);
      let vol = Math.min(1, Math.max(0, Number(track.volume ?? 1)));
      const fadeIn = Number(track.fadeIn) || 0;
      const fadeOut = Number(track.fadeOut) || 0;
      if (fadeIn > 0 && rel < fadeIn) vol *= rel / fadeIn;
      const maxSpan = track.loop
        ? Math.max(0.1, this.totalDuration - offset)
        : Math.min(trimmedLen, Math.max(0.1, this.totalDuration - offset));
      if (fadeOut > 0 && rel > maxSpan - fadeOut) {
        vol *= Math.max(0, (maxSpan - rel) / fadeOut);
      }
      el.muted = false;
      el.volume = Math.min(1, Math.max(0, vol));

      const audioDriftTol = justActivated ? 0.08 : 0.35;
      if (el.readyState >= 1 && Math.abs(el.currentTime - targetAudioTime) > audioDriftTol) {
        try {
          el.currentTime = targetAudioTime;
        } catch {}
      }

      if (this.isPlaying && el.paused) {
        const ap = el.play();
        if (ap && typeof ap.then === 'function') {
          ap.catch((err) => {
            if (err?.name === 'NotAllowedError') {
              this.onAudioBlocked?.(true);
            }
          });
        }
      } else if (!this.isPlaying && !el.paused) {
        el.pause();
      }
    }
  }

  attemptVideoPlay() {
    if (!this.videoEl?.src || !this.videoEl.paused || this._videoPlayPending) return;
    this._videoPlayPending = true;
    const p = this.videoEl.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        this._audioUnlocked = true;
        this.onAudioBlocked?.(false);
      })
        .catch((err) => {
          if (err?.name === 'NotAllowedError') {
            this.onAudioBlocked?.(true);
          }
        })
        .finally(() => {
          this._videoPlayPending = false;
        });
    } else {
      this._videoPlayPending = false;
    }
  }

  /**
   * During active playback across gaps or image holds, keep the video element playing silently
   * instead of calling pause(), so Safari/Chrome retain unmuted user-gesture activation when
   * entering a subsequent video clip from requestAnimationFrame.
   */
  syncSilentHoldVideo() {
    if (!this.videoEl) return;
    if (!this.isPlaying) {
      if (!this.videoEl.paused) this.videoEl.pause();
      return;
    }
    const hasVideo = (this.project?.clips || []).some((c) => c.type === 'video');
    if (!hasVideo || !this.videoEl.src) {
      if (!this.videoEl.paused) this.videoEl.pause();
      return;
    }
    this.videoEl.muted = false;
    this.videoEl.volume = 0;
    if (
      Number.isFinite(this.videoEl.duration) &&
      this.videoEl.duration > 0.6 &&
      this.videoEl.currentTime >= this.videoEl.duration - 0.25 &&
      !this.videoEl.seeking
    ) {
      try {
        this.lastSeekTs = performance.now();
        this.videoEl.currentTime = 0;
      } catch {}
    }
    if (this.videoEl.paused) {
      this.attemptVideoPlay();
    }
  }

  retryAudioPlay() {
    if (!this.project) return;
    const active = this.getActiveItemAt(this.currentTime);
    if (active?.clip?.type === 'video' && this.videoEl?.src) {
      const clip = active.clip;
      const muteAll = Boolean(this.project?.audio?.muteOriginalAudio || clip.muted);
      const origVol = muteAll
        ? 0
        : Math.min(1, Math.max(0, (clip.volume ?? 1) * (this.project?.audio?.originalVolume ?? 1)));
      this.videoEl.muted = muteAll || origVol <= 0.001;
      this.videoEl.volume = origVol;
      this._videoPlayPending = false;
      this.attemptVideoPlay();
    }
    this.syncExternalAudio();
  }

  seek(globalTime) {
    this.renderAtTime(globalTime, true);
  }

  jumpToClip(clipId) {
    this.recalculateLayout();
    const item = (this.layout?.items || []).find((it) => it.clip.id === clipId);
    if (item) {
      this.seek(item.start);
    }
  }

  unlockMediaElements() {
    if (!this.project) return;
    const active = this.getActiveItemAt(this.currentTime);
    if ((!active || active.clip.type !== 'video') && this.videoEl) {
      if (!this.videoEl.src) {
        const firstVid = (this.project.clips || []).find((c) => c.type === 'video');
        if (firstVid) {
          this.videoEl.src = firstVid.url;
          this.videoEl.dataset.clipId = String(firstVid.id);
          this.videoEl.dataset.clipUrl = firstVid.url;
        }
      }
      if (this.videoEl.src) {
        this._unlockingVideo = true;
        this.videoEl.muted = false;
        this.videoEl.volume = 0;
        if (this.isPlaying) {
          this.attemptVideoPlay();
          this._unlockingVideo = false;
        } else {
          const p = this.videoEl.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              const curActive = this.getActiveItemAt(this.currentTime);
              if (!this.isPlaying || curActive?.clip?.type !== 'video') {
                if (!this.videoEl.paused) this.videoEl.pause();
              }
            })
              .catch(() => {})
              .finally(() => {
                this._unlockingVideo = false;
              });
          } else {
            this._unlockingVideo = false;
          }
        }
      }
    }

    for (const track of this.project.audioTracks || []) {
      const el = this.audioPool.get(track.id);
      if (!el || !el.paused || isAudioTrackMuted(this.project, track)) continue;
      const offset = Math.max(0, Number(track.startOffset) || 0);
      const tStart = Math.max(0, Number(track.trimStart) || 0);
      const tEnd = Math.max(tStart + 0.1, Number(track.trimEnd ?? track.duration) || 1);
      const rel = this.currentTime - offset;
      const isActiveNow = rel >= 0 && (track.loop || rel < tEnd - tStart);
      if (!isActiveNow && el.src) {
        this._unlockingAudioIds.add(track.id);
        el.muted = false;
        el.volume = 0;
        const ap = el.play();
        if (ap && typeof ap.then === 'function') {
          ap.then(() => {
            const r = this.currentTime - offset;
            const nowActive = r >= 0 && (track.loop || r < tEnd - tStart);
            if (!this.isPlaying || !nowActive) {
              if (!el.paused) el.pause();
            }
          })
            .catch(() => {})
            .finally(() => {
              this._unlockingAudioIds.delete(track.id);
            });
        } else {
          this._unlockingAudioIds.delete(track.id);
        }
      }
    }
  }

  play() {
    if (!this.project?.clips?.length) return;
    let didReset = false;
    if (this.currentTime >= this.totalDuration - 0.05) {
      this.currentTime = 0;
      didReset = true;
    }
    this.isPlaying = true;
    this.lastFrameTs = performance.now();
    this.unlockMediaElements();
    this.onPlayStateChange?.(true);
    this.renderAtTime(this.currentTime, didReset);
    this.scheduleTick();
  }

  pause() {
    this.isPlaying = false;
    this._unlockingVideo = false;
    this._videoPlayPending = false;
    this._unlockingAudioIds.clear();
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (!this.videoEl.paused) this.videoEl.pause();
    for (const el of this.audioPool.values()) {
      if (!el.paused) el.pause();
    }
    this.onPlayStateChange?.(false);
  }

  togglePlay() {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  scheduleTick() {
    if (!this.isPlaying) return;
    this.rafId = requestAnimationFrame((now) => {
      if (!this.isPlaying) return;
      const dt = Math.min(0.1, Math.max(0, (now - this.lastFrameTs) / 1000));
      this.lastFrameTs = now;

      let nextTime = this.currentTime + dt;
      const active = this.getActiveItemAt(this.currentTime);
      if (active?.clip?.type === 'video') {
        const clip = active.clip;
        const hasCuts = (clip.cutRegions || []).length > 0;
        if (this.videoEl.seeking || this.videoEl.readyState < 2) {
          nextTime = this.currentTime;
        } else if (!hasCuts && !this.videoEl.paused && performance.now() - (this.lastSeekTs || 0) > 250) {
          const speed = Math.max(0.25, Math.min(4, Number(clip.speed) || 1));
          const trimStart = Number(clip.trimStart) || 0;
          const trimEnd = Number(clip.trimEnd ?? clip.duration) || clip.duration;
          const vidT = Math.max(trimStart, Math.min(this.videoEl.currentTime, trimEnd + 0.1));
          const hwTimelineT = active.start + (vidT - trimStart) / speed;
          if (Number.isFinite(hwTimelineT) && hwTimelineT >= active.start && hwTimelineT <= active.end + 0.08) {
            nextTime = Math.max(this.currentTime, hwTimelineT);
          }
        }
      }

      if (nextTime >= this.totalDuration) {
        this.currentTime = this.totalDuration;
        this.pause();
        this.renderAtTime(this.totalDuration, false);
        this.onPlaybackEnded?.();
        return;
      }

      this.renderAtTime(nextTime, false);
      this.scheduleTick();
    });
  }

  destroy() {
    this.pause();
    for (const el of this.audioPool.values()) {
      el.pause();
      el.src = '';
    }
    this.audioPool.clear();
  }
}
