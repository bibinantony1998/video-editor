import { getTimelineLayout, getVideoKeepSegments } from './mediaUtils.js';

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
    this.layout = getTimelineLayout(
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
    return items[items.length - 1];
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
      this.videoEl.classList.add('hidden');
      this.imageEl.classList.add('hidden');
      this.onTimeUpdate?.(0, 0, null);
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
      if (!this.videoEl.paused) this.videoEl.pause();
      this.videoEl.classList.add('hidden');
      this.imageEl.classList.remove('hidden');
      if (this.imageEl.dataset.clipId !== String(clip.id)) {
        this.imageEl.src = clip.url;
        this.imageEl.dataset.clipId = String(clip.id);
      }
      this.imageEl.style.objectFit = clip.fitMode === 'cover' ? 'cover' : 'contain';
    } else {
      this.imageEl.classList.add('hidden');
      this.videoEl.classList.remove('hidden');
      this.videoEl.style.objectFit = 'fill';

      const targetSrcTime = this.mapClipTimeToVideoSourceTime(clip, elapsedInClip);
      const speed = Math.max(0.25, Math.min(4, Number(clip.speed) || 1));
      const muteAll = Boolean(this.project?.audio?.muteOriginalAudio || clip.muted);
      const origVol = muteAll
        ? 0
        : Math.min(1, Math.max(0, (clip.volume ?? 1) * (this.project?.audio?.originalVolume ?? 1)));

      this.videoEl.muted = muteAll || origVol <= 0.001;
      this.videoEl.volume = origVol;
      this.videoEl.playbackRate = speed;

      const needsNewSrc = this.videoEl.dataset.clipId !== String(clip.id);
      if (needsNewSrc) {
        this.videoEl.dataset.clipId = String(clip.id);
        this.pendingVideoSeek = targetSrcTime;
        this.videoEl.src = clip.url;
        this.videoEl.onloadeddata = () => {
          if (this.pendingVideoSeek !== null) {
            try {
              this.videoEl.currentTime = this.pendingVideoSeek;
            } catch {}
            this.pendingVideoSeek = null;
          }
          if (this.isPlaying && this.videoEl.paused) {
            this.videoEl.play().catch(() => {});
          }
        };
      } else if (
        this.videoEl.readyState >= 1 &&
        !this.videoEl.seeking &&
        (forceSeek ||
          (!this.isPlaying && Math.abs(this.videoEl.currentTime - targetSrcTime) > 0.04) ||
          (this.isPlaying && Math.abs(this.videoEl.currentTime - targetSrcTime) > 0.65))
      ) {
        try {
          this.videoEl.currentTime = targetSrcTime;
        } catch {}
      }

      if (this.isPlaying && this.videoEl.paused && this.videoEl.readyState >= 2) {
        this.videoEl.play().catch(() => {});
      } else if (!this.isPlaying && !this.videoEl.paused) {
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

      if (track.enabled === false) {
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
        if (!el.paused) el.pause();
        continue;
      }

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
      el.volume = Math.min(1, Math.max(0, vol));

      if (el.readyState >= 1 && Math.abs(el.currentTime - targetAudioTime) > 0.35) {
        try {
          el.currentTime = targetAudioTime;
        } catch {}
      }

      if (this.isPlaying && el.paused) {
        el.play().catch(() => {});
      } else if (!this.isPlaying && !el.paused) {
        el.pause();
      }
    }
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

  play() {
    if (!this.project?.clips?.length) return;
    if (this.currentTime >= this.totalDuration - 0.05) {
      this.currentTime = 0;
    }
    this.isPlaying = true;
    this.lastFrameTs = performance.now();
    this.onPlayStateChange?.(true);
    this.renderAtTime(this.currentTime, false);
    this.scheduleTick();
  }

  pause() {
    this.isPlaying = false;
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

      const nextTime = this.currentTime + dt;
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
