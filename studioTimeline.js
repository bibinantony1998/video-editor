import { formatTime, getClipEffectiveDuration } from './mediaUtils.js';

export class StudioTimeline {
  constructor({
    scrollEl,
    rulerEl,
    tracksAreaEl,
    videoLaneEl,
    audioHeadersEl,
    audioLanesContainerEl,
    playheadEl,
    tooltipEl,
    onSelectClip,
    onSelectAudio,
    onSelectAudioLane,
    onContextMenu,
    onAddAudioLane,
    onRemoveAudioLane,
    onToggleAudioLaneMute,
    onScrub,
    onChange,
    onDragStart,
    onClearSelection,
    onLockedAttempt,
    onEdgePreview,
    onMediaDropOnTrack,
    onFileDropOnTrack,
  }) {
    this.scrollEl = scrollEl;
    this.rulerEl = rulerEl;
    this.tracksAreaEl = tracksAreaEl;
    this.videoLaneEl = videoLaneEl;
    this.audioHeadersEl = audioHeadersEl;
    this.audioLanesContainerEl = audioLanesContainerEl;
    this.playheadEl = playheadEl;
    this.tooltipEl = tooltipEl;

    this.onSelectClip = onSelectClip;
    this.onSelectAudio = onSelectAudio;
    this.onSelectAudioLane = onSelectAudioLane;
    this.onContextMenu = onContextMenu;
    this.onAddAudioLane = onAddAudioLane;
    this.onRemoveAudioLane = onRemoveAudioLane;
    this.onToggleAudioLaneMute = onToggleAudioLaneMute;
    this.onScrub = onScrub;
    this.onChange = onChange;
    this.onDragStart = onDragStart;
    this.onClearSelection = onClearSelection;
    this.onLockedAttempt = onLockedAttempt;
    this.onEdgePreview = onEdgePreview;
    this.onMediaDropOnTrack = onMediaDropOnTrack;
    this.onFileDropOnTrack = onFileDropOnTrack;

    this.project = null;
    this.selectedClipId = null;
    this.selectedAudioTrackId = null;
    this.selectedAudioLaneId = null;
    this.currentTime = 0;
    this.pxPerSec = 55;
    this.dragState = null;

    this.bindGlobalEvents();
  }

  getAudioLanes() {
    if (this.project?.audioLanes?.length) return this.project.audioLanes;
    return [{ id: 1, name: 'Audio 1', muted: false }];
  }

  setState({ project, selectedClipId, selectedAudioTrackId, selectedAudioLaneId, currentTime }) {
    this.project = project;
    this.selectedClipId = selectedClipId;
    this.selectedAudioTrackId = selectedAudioTrackId;
    if (selectedAudioLaneId !== undefined) this.selectedAudioLaneId = selectedAudioLaneId;
    if (typeof currentTime === 'number') this.currentTime = currentTime;
    this.render();
  }

  setPlayheadTime(t) {
    this.currentTime = Math.max(0, t || 0);
    if (this.playheadEl) {
      this.playheadEl.style.left = `${this.currentTime * this.pxPerSec}px`;
    }
  }

  setZoom(pxPerSec) {
    this.pxPerSec = Math.max(12, Math.min(240, Number(pxPerSec) || 55));
    this.render();
  }

  fitToWidth() {
    const totalDur = this.getMaxTimelineDuration();
    const availW = Math.max(320, (this.scrollEl?.clientWidth || 800) - 60);
    if (totalDur > 0.5) {
      this.pxPerSec = Math.max(12, Math.min(180, availW / (totalDur + 1.5)));
    } else {
      this.pxPerSec = 55;
    }
    this.render();
    return this.pxPerSec;
  }

  getMaxTimelineDuration() {
    if (!this.project) return 10;
    let maxT = 0;
    for (const c of this.project.clips || []) {
      const end = (c.timelineStart || 0) + getClipEffectiveDuration(c);
      if (end > maxT) maxT = end;
    }
    for (const a of this.project.audioTracks || []) {
      const dur = Math.max(0.1, (a.trimEnd ?? a.duration) - (a.trimStart || 0));
      const end = (a.startOffset || 0) + dur;
      if (end > maxT) maxT = end;
    }
    return Math.max(6, maxT);
  }

  getSnapPoints(excludeId) {
    const pts = [0, this.currentTime];
    for (const c of this.project?.clips || []) {
      if (c.id === excludeId) continue;
      const st = c.timelineStart || 0;
      const en = st + getClipEffectiveDuration(c);
      pts.push(st, en);
    }
    for (const a of this.project?.audioTracks || []) {
      if (a.id === excludeId) continue;
      const st = a.startOffset || 0;
      const dur = Math.max(0.1, (a.trimEnd ?? a.duration) - (a.trimStart || 0));
      pts.push(st, st + dur);
    }
    return pts;
  }

  snapTime(t, excludeId, disableSnap = false) {
    if (disableSnap) return Math.max(0, t);
    const threshSec = Math.min(0.25, 9 / this.pxPerSec);
    let best = t;
    let bestDist = threshSec;
    for (const pt of this.getSnapPoints(excludeId)) {
      const d = Math.abs(t - pt);
      if (d < bestDist) {
        bestDist = d;
        best = pt;
      }
    }
    return Math.max(0, best);
  }

  bindGlobalEvents() {
    // Ruler scrub
    this.rulerEl.addEventListener('mousedown', (e) => {
      const rect = this.rulerEl.getBoundingClientRect();
      const x = Math.max(0, e.clientX - rect.left);
      const t = x / this.pxPerSec;
      this.dragState = { type: 'scrub' };
      this.setPlayheadTime(t);
      this.onScrub?.(t);
    });

    // Drag media bin items or external OS files onto specific lanes
    this.wireLaneDrop(this.videoLaneEl, 'video', null);

    // Clicking empty background on video lane clears selection
    this.videoLaneEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('.track-clip')) return;
      this.onClearSelection?.();
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.dragState) return;
      if (this.dragState.type === 'scrub') {
        const rect = this.rulerEl.getBoundingClientRect();
        const x = Math.max(0, e.clientX - rect.left);
        const t = x / this.pxPerSec;
        this.setPlayheadTime(t);
        this.onScrub?.(t);
        return;
      }
      if (this.dragState.locked) {
        if (!this.dragState.warned && Math.abs(e.clientX - this.dragState.startX) > 5) {
          this.dragState.warned = true;
          this.onLockedAttempt?.();
        }
        return;
      }
      this.handleDragMove(e);
    });

    window.addEventListener('mouseup', () => {
      if (!this.dragState) return;
      const wasScrub = this.dragState.type === 'scrub';
      const wasLocked = Boolean(this.dragState.locked);
      this.dragState = null;
      this.hideTooltip();
      if (!wasScrub && !wasLocked) {
        this.onChange?.();
      }
    });
  }

  showItemTooltip(kind, id, text) {
    const selector = kind === 'audio' ? `[data-track-id="${id}"]` : `[data-clip-id="${id}"]`;
    const el = this.tracksAreaEl?.querySelector(selector);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    this.showTooltip(rect.left + Math.min(80, rect.width / 2), rect.top, text);
    clearTimeout(this._nudgeTipTimer);
    this._nudgeTipTimer = setTimeout(() => this.hideTooltip(), 950);
  }

  showTooltip(clientX, clientY, text) {
    if (!this.tooltipEl) return;
    this.tooltipEl.textContent = text;
    this.tooltipEl.classList.remove('hidden');
    this.tooltipEl.style.left = `${clientX}px`;
    this.tooltipEl.style.top = `${Math.max(10, clientY - 38)}px`;
  }

  hideTooltip() {
    if (this.tooltipEl) this.tooltipEl.classList.add('hidden');
  }

  handleDragMove(e) {
    const ds = this.dragState;
    if (!ds) return;
    const dx = e.clientX - ds.startX;
    const dt = dx / this.pxPerSec;
    const noSnap = e.shiftKey;

    if (ds.kind === 'video') {
      const clip = ds.clip;
      const sortedOthers = (this.project.clips || [])
        .filter((c) => c.id !== clip.id)
        .map((c) => ({ item: c, st: c.timelineStart || 0, en: (c.timelineStart || 0) + getClipEffectiveDuration(c) }))
        .sort((a, b) => a.st - b.st);

      if (ds.edge === 'move') {
        const dur = getClipEffectiveDuration(clip);
        let targetStart = Math.max(0, this.snapTime(ds.origTimelineStart + dt, clip.id, noSnap));
        targetStart = resolveNonOverlappingStart(targetStart, dur, sortedOthers, clip.timelineStart || 0);
        clip.timelineStart = targetStart;
        this.renderBlocksOnly();
        this.showTooltip(
          e.clientX,
          e.clientY,
          `Start: ${formatTime(clip.timelineStart, true)} • End: ${formatTime(clip.timelineStart + dur, true)}`
        );
      } else if (ds.edge === 'left') {
        const speed = Math.max(0.25, Math.min(4, Number(clip.speed) || 1));
        const anchorEnd = ds.origTimelineStart + ds.origEffDur;
        const { prevEnd } = findLineNeighbors(ds.origTimelineStart, sortedOthers);

        if (clip.type === 'image') {
          let newSt = this.snapTime(ds.origTimelineStart + dt, clip.id, noSnap);
          newSt = Math.max(prevEnd, Math.min(anchorEnd - 0.2, newSt));
          clip.timelineStart = newSt;
          clip.duration = Math.max(0.2, anchorEnd - newSt);
          this.renderBlocksOnly();
          this.showTooltip(
            e.clientX,
            e.clientY,
            `Start: ${formatTime(newSt, true)} • Dur: ${formatTime(clip.duration, true)}`
          );
          this.onEdgePreview?.(clip, 0);
        } else {
          const maxExtendLeft = ds.origTrimStart / speed;
          const minSt = Math.max(prevEnd, ds.origTimelineStart - maxExtendLeft);
          const maxSt = anchorEnd - 0.2 / speed;
          let newSt = this.snapTime(ds.origTimelineStart + dt, clip.id, noSnap);
          newSt = Math.max(minSt, Math.min(maxSt, newSt));
          const newTrimStart = Math.max(0, ds.origTrimEnd - (anchorEnd - newSt) * speed);
          clip.timelineStart = newSt;
          clip.trimStart = newTrimStart;
          this.renderBlocksOnly();
          this.showTooltip(
            e.clientX,
            e.clientY,
            `In: ${formatTime(clip.trimStart, true)} • Timeline: ${formatTime(newSt, true)}`
          );
          this.onEdgePreview?.(clip, clip.trimStart);
        }
      } else if (ds.edge === 'right') {
        const speed = Math.max(0.25, Math.min(4, Number(clip.speed) || 1));
        const { nextStart } = findLineNeighbors(ds.origTimelineStart + ds.origEffDur, sortedOthers);

        if (clip.type === 'image') {
          let newEnd = this.snapTime(ds.origTimelineStart + ds.origEffDur + dt, clip.id, noSnap);
          newEnd = Math.min(nextStart, Math.max(ds.origTimelineStart + 0.2, newEnd));
          clip.duration = Math.max(0.2, newEnd - clip.timelineStart);
          this.renderBlocksOnly();
          this.showTooltip(
            e.clientX,
            e.clientY,
            `End: ${formatTime(newEnd, true)} • Dur: ${formatTime(clip.duration, true)}`
          );
          this.onEdgePreview?.(clip, 0);
        } else {
          const maxEndTimeline = Math.min(
            nextStart,
            clip.timelineStart + (clip.duration - clip.trimStart) / speed
          );
          let newEnd = this.snapTime(ds.origTimelineStart + ds.origEffDur + dt, clip.id, noSnap);
          newEnd = Math.max(clip.timelineStart + 0.2 / speed, Math.min(maxEndTimeline, newEnd));
          clip.trimEnd = Math.min(
            clip.duration,
            Math.max(clip.trimStart + 0.2, clip.trimStart + (newEnd - clip.timelineStart) * speed)
          );
          const newDur = getClipEffectiveDuration(clip);
          this.renderBlocksOnly();
          this.showTooltip(
            e.clientX,
            e.clientY,
            `Out: ${formatTime(clip.trimEnd, true)} • Dur: ${formatTime(newDur, true)}`
          );
          this.onEdgePreview?.(clip, clip.trimEnd);
        }
      }
    } else if (ds.kind === 'audio') {
      const track = ds.track;
      const lanes = this.getAudioLanes();
      const firstLaneId = lanes[0].id;

      // Allow dragging audio clip vertically between Audio Lanes
      if (ds.edge === 'move' && this.audioLanesContainerEl) {
        const laneEls = this.audioLanesContainerEl.querySelectorAll('.audio-lane');
        for (const le of laneEls) {
          const lr = le.getBoundingClientRect();
          if (e.clientY >= lr.top && e.clientY <= lr.bottom) {
            const targetId = Number(le.dataset.laneId);
            if (!Number.isNaN(targetId)) track.laneId = targetId;
            break;
          }
        }
      }

      const activeLaneId = track.laneId ?? firstLaneId;
      const sortedOthers = (this.project.audioTracks || [])
        .filter((t) => t.id !== track.id && (t.laneId ?? firstLaneId) === activeLaneId)
        .map((t) => {
          const tIn = t.trimStart || 0;
          const tOut = t.trimEnd ?? t.duration;
          const tDur = Math.max(0.1, tOut - tIn);
          const st = t.startOffset || 0;
          return { item: t, st, en: st + tDur };
        })
        .sort((a, b) => a.st - b.st);

      if (ds.edge === 'move') {
        const dur = Math.max(0.1, (track.trimEnd ?? track.duration) - (track.trimStart || 0));
        let targetStart = Math.max(0, this.snapTime(ds.origStartOffset + dt, track.id, noSnap));
        targetStart = resolveNonOverlappingStart(targetStart, dur, sortedOthers, track.startOffset || 0);
        track.startOffset = targetStart;
        this.renderBlocksOnly();
        this.showTooltip(
          e.clientX,
          e.clientY,
          `Start: ${formatTime(track.startOffset, true)} • End: ${formatTime(track.startOffset + dur, true)}`
        );
      } else if (ds.edge === 'left') {
        const anchorEnd = ds.origStartOffset + (ds.origTrimEnd - ds.origTrimStart);
        const { prevEnd } = findLineNeighbors(ds.origStartOffset, sortedOthers);
        const minSt = Math.max(prevEnd, anchorEnd - ds.origTrimEnd);
        const maxSt = anchorEnd - 0.1;
        let newSt = this.snapTime(ds.origStartOffset + dt, track.id, noSnap);
        newSt = Math.max(minSt, Math.min(maxSt, newSt));
        track.startOffset = newSt;
        track.trimStart = Math.max(0, ds.origTrimEnd - (anchorEnd - newSt));
        this.renderBlocksOnly();
        this.showTooltip(
          e.clientX,
          e.clientY,
          `Start: ${formatTime(newSt, true)} • Audio In: ${formatTime(track.trimStart, true)}`
        );
      } else if (ds.edge === 'right') {
        const origEndTimeline = ds.origStartOffset + (ds.origTrimEnd - ds.origTrimStart);
        const { nextStart } = findLineNeighbors(origEndTimeline, sortedOthers);
        let newEndTimeline = this.snapTime(origEndTimeline + dt, track.id, noSnap);
        const maxEndBySource = track.startOffset + (track.duration - track.trimStart);
        newEndTimeline = Math.max(
          track.startOffset + 0.1,
          Math.min(nextStart, maxEndBySource, newEndTimeline)
        );
        track.trimEnd = Math.min(
          track.duration,
          Math.max(track.trimStart + 0.1, track.trimStart + (newEndTimeline - track.startOffset))
        );
        this.renderBlocksOnly();
        this.showTooltip(
          e.clientX,
          e.clientY,
          `Audio Out: ${formatTime(track.trimEnd, true)} • Dur: ${formatTime(track.trimEnd - track.trimStart, true)}`
        );
      }
    }
  }

  wireLaneDrop(laneEl, expectedTrack, laneId) {
    if (!laneEl) return;
    laneEl.addEventListener('dragover', (e) => {
      const types = e.dataTransfer?.types;
      if (types?.includes('application/x-studio-media') || types?.includes('Files')) {
        e.preventDefault();
        e.stopPropagation();
        laneEl.classList.add('lane-drop-active');
      }
    });
    laneEl.addEventListener('dragleave', () => laneEl.classList.remove('lane-drop-active'));
    laneEl.addEventListener('drop', (e) => {
      laneEl.classList.remove('lane-drop-active');
      const rect = laneEl.getBoundingClientRect();
      const dropTime = Math.max(0, (e.clientX - rect.left) / this.pxPerSec);
      const mediaId = e.dataTransfer?.getData('application/x-studio-media');
      if (mediaId) {
        e.preventDefault();
        e.stopPropagation();
        this.onMediaDropOnTrack?.(parseInt(mediaId, 10), expectedTrack, dropTime, laneId);
        return;
      }
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        e.stopPropagation();
        this.onFileDropOnTrack?.(Array.from(e.dataTransfer.files), expectedTrack, dropTime, laneId);
      }
    });
  }

  renderRuler(widthPx, totalSec) {
    this.rulerEl.style.width = `${widthPx}px`;
    this.rulerEl.innerHTML = '';

    // Choose clean step interval
    const targetPxPerLabel = 85;
    const rawSec = targetPxPerLabel / this.pxPerSec;
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300];
    const majorStep = steps.find((s) => s >= rawSec) || 300;
    const minorCount = majorStep >= 10 ? 5 : 2;
    const minorStep = majorStep / minorCount;

    const maxSec = Math.ceil(totalSec) + 2;
    for (let s = 0; s <= maxSec; s += minorStep) {
      const isMajor = Math.abs(s % majorStep) < 0.001 || Math.abs((s % majorStep) - majorStep) < 0.001;
      const tick = document.createElement('div');
      tick.className = `ruler-tick ${isMajor ? 'major' : 'minor'}`;
      tick.style.left = `${s * this.pxPerSec}px`;
      if (isMajor) {
        const lbl = document.createElement('span');
        lbl.textContent = formatTime(Math.round(s));
        tick.appendChild(lbl);
      }
      this.rulerEl.appendChild(tick);
    }

    // Video End Marker
    let videoEnd = 0;
    for (const c of this.project?.clips || []) {
      videoEnd = Math.max(videoEnd, (c.timelineStart || 0) + getClipEffectiveDuration(c));
    }
    if (videoEnd > 0) {
      const badge = document.createElement('div');
      badge.className = 'ruler-end-badge';
      badge.style.left = `${videoEnd * this.pxPerSec}px`;
      badge.textContent = `${Math.round(videoEnd)}s`;
      this.rulerEl.appendChild(badge);
    }
  }

  renderBlocksOnly() {
    this.render({ skipRuler: true });
  }

  render(opts = {}) {
    if (!this.project) return;
    const maxSec = this.getMaxTimelineDuration();
    const minWidth = Math.max(600, (this.scrollEl?.clientWidth || 760) - 24);
    const widthPx = Math.max(minWidth, (maxSec + 5) * this.pxPerSec);

    if (!opts.skipRuler) {
      this.renderRuler(widthPx, widthPx / this.pxPerSec);
    }
    this.tracksAreaEl.style.width = `${widthPx}px`;
    this.setPlayheadTime(this.currentTime);

    // Render Video Lane
    const origMuted = Boolean(this.project?.audio?.muteOriginalAudio);
    this.videoLaneEl.classList.toggle('is-lane-muted', origMuted);
    this.videoLaneEl.innerHTML = '';
    const clips = [...(this.project.clips || [])].sort(
      (a, b) => (a.timelineStart || 0) - (b.timelineStart || 0)
    );

    if (clips.length === 0) {
      const hint = document.createElement('div');
      hint.className = 'lane-empty-hint';
      hint.textContent = 'Drag media here or click "+ Add" in My Media';
      this.videoLaneEl.appendChild(hint);
    }

    clips.forEach((clip, idx) => {
      const dur = getClipEffectiveDuration(clip);
      const leftPx = (clip.timelineStart || 0) * this.pxPerSec;
      const wPx = Math.max(22, dur * this.pxPerSec);

      const block = document.createElement('div');
      block.className = `track-clip video-track-clip${clip.id === this.selectedClipId ? ' selected' : ''}${clip.type === 'image' ? ' is-image' : ''}${clip.locked ? ' is-locked' : ''}`;
      block.dataset.clipId = String(clip.id);
      block.style.left = `${leftPx}px`;
      block.style.width = `${wPx}px`;
      if (clip.thumbnailUrl) {
        block.style.backgroundImage = `url("${clip.thumbnailUrl}")`;
      }

      const badges = [];
      if (clip.locked) badges.push('🔒');
      if (clip.type === 'video' && (clip.muted || origMuted)) badges.push('🔇');
      if (clip.crop?.enabled) badges.push('⛶');
      if (clip.type === 'video' && Math.abs((clip.speed || 1) - 1) > 0.01) badges.push(`${clip.speed}x`);

      block.innerHTML = `
        <div class="clip-edge-handle left" title="Drag left edge to trim start"><span></span></div>
        <div class="track-clip-overlay">
          <span class="track-clip-title">${badges.join(' ')} #${idx + 1} ${escapeHtml(clip.name)}</span>
          <span class="track-clip-dur">${formatTime(dur, true)}</span>
        </div>
        <div class="clip-edge-handle right" title="Drag right edge to trim end"><span></span></div>
      `;

      block.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        this.onSelectClip?.(clip.id);
        if (clip.locked) {
          this.dragState = { kind: 'video', locked: true, warned: false, startX: e.clientX };
          return;
        }
        this.onDragStart?.();
        const isLeft = e.target.closest('.clip-edge-handle.left');
        const isRight = e.target.closest('.clip-edge-handle.right');
        this.dragState = {
          kind: 'video',
          clip,
          edge: isLeft ? 'left' : isRight ? 'right' : 'move',
          startX: e.clientX,
          origTimelineStart: clip.timelineStart || 0,
          origTrimStart: clip.trimStart || 0,
          origTrimEnd: clip.trimEnd ?? clip.duration,
          origEffDur: dur,
        };
      });

      block.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onSelectClip?.(clip.id);
        this.onContextMenu?.({ kind: 'video', id: clip.id, clientX: e.clientX, clientY: e.clientY });
      });

      block.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this.onSelectClip?.(clip.id);
        this.onContextMenu?.({ kind: 'video', id: clip.id, clientX: e.clientX, clientY: e.clientY });
      });

      this.videoLaneEl.appendChild(block);
    });

    // Render Explicit Multi-Track Single-Line Audio Lanes & Headers
    const audioLanes = this.getAudioLanes();
    const firstLaneId = audioLanes[0].id;
    const tracks = this.project.audioTracks || [];
    const laneHeight = 48;

    if (!opts.skipHeaders && this.audioHeadersEl) {
      this.audioHeadersEl.innerHTML = '';
      audioLanes.forEach((lane, idx) => {
        const hdr = document.createElement('div');
        hdr.className = `track-header-cell audio-header-cell${lane.id === this.selectedAudioLaneId ? ' is-active-lane' : ''}${lane.muted ? ' is-lane-muted' : ''}`;
        hdr.dataset.laneId = lane.id;
        hdr.innerHTML = `
          <span>🎵 ${escapeHtml(lane.name || `Audio ${idx + 1}`)}</span>
          <div class="track-hdr-actions">
            <button type="button" class="track-hdr-btn lane-mute-btn${lane.muted ? ' is-muted' : ''}" title="${lane.muted ? 'Unmute this Audio Track' : 'Mute this Audio Track'}">${lane.muted ? '🔇' : '🔊'}</button>
            <button type="button" class="track-hdr-btn add-lane-btn" title="Add another Audio Track">+</button>
            ${audioLanes.length > 1 ? '<button type="button" class="track-hdr-btn remove-lane-btn" title="Remove this Audio Track">×</button>' : ''}
          </div>
        `;
        hdr.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          this.onSelectAudioLane?.(lane.id);
        });
        hdr.querySelector('.lane-mute-btn').addEventListener('click', (e) => {
          e.stopPropagation();
          this.onToggleAudioLaneMute?.(lane.id);
        });
        hdr.querySelector('.add-lane-btn').addEventListener('click', (e) => {
          e.stopPropagation();
          this.onAddAudioLane?.();
        });
        const rmBtn = hdr.querySelector('.remove-lane-btn');
        if (rmBtn) {
          rmBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.onRemoveAudioLane?.(lane.id);
          });
        }
        this.audioHeadersEl.appendChild(hdr);
      });
    }

    if (this.audioLanesContainerEl) {
      this.audioLanesContainerEl.innerHTML = '';
      audioLanes.forEach((lane, laneIdx) => {
        const laneEl = document.createElement('div');
        laneEl.className = `studio-track-lane audio-lane${lane.id === this.selectedAudioLaneId ? ' is-active-lane' : ''}${lane.muted ? ' is-lane-muted' : ''}`;
        laneEl.dataset.laneId = lane.id;
        laneEl.style.height = `${laneHeight}px`;

        this.wireLaneDrop(laneEl, 'audio', lane.id);

        laneEl.addEventListener('mousedown', (e) => {
          if (e.button !== 0 || e.target.closest('.track-clip')) return;
          this.onClearSelection?.();
          this.onSelectAudioLane?.(lane.id);
        });

        const laneTracks = tracks.filter((t) => {
          const matched = t.laneId != null && audioLanes.some((l) => l.id === t.laneId);
          return (matched ? t.laneId : firstLaneId) === lane.id;
        });

        if (laneTracks.length === 0) {
          const hint = document.createElement('div');
          hint.className = 'lane-empty-hint';
          hint.textContent =
            laneIdx === 0
              ? 'Drop audio / video audio here — right-click any clip to edit points or crop'
              : 'Drop audio here to layer with other Audio Tracks';
          laneEl.appendChild(hint);
        }

        laneTracks.forEach((track) => {
          const tStart = track.trimStart || 0;
          const tEnd = track.trimEnd ?? track.duration;
          const dur = Math.max(0.1, tEnd - tStart);
          const leftPx = (track.startOffset || 0) * this.pxPerSec;
          const wPx = Math.max(24, dur * this.pxPerSec);
          const isMuted = track.enabled === false || lane.muted;

          const block = document.createElement('div');
          block.className = `track-clip audio-track-clip${track.id === this.selectedAudioTrackId ? ' selected' : ''}${isMuted ? ' is-frozen' : ''}${track.locked ? ' is-locked' : ''}`;
          block.dataset.trackId = String(track.id);
          block.style.left = `${leftPx}px`;
          block.style.width = `${wPx}px`;
          block.style.top = '4px';
          block.style.height = `${laneHeight - 8}px`;

          const badges = [];
          if (track.locked) badges.push('🔒');
          if (isMuted) badges.push('🔇');

          block.innerHTML = `
            <div class="clip-edge-handle left" title="Drag left edge to trim audio start"><span></span></div>
            <canvas class="audio-wave-canvas"></canvas>
            <div class="track-clip-overlay audio-overlay">
              <span class="track-clip-title">${badges.join(' ')} 🎵 ${escapeHtml(track.name)}</span>
              <span class="track-clip-dur">${formatTime(dur, true)}</span>
            </div>
            <div class="clip-edge-handle right" title="Drag right edge to trim audio end"><span></span></div>
          `;

          this.drawWaveOnCanvas(block.querySelector('.audio-wave-canvas'), { ...track, enabled: !isMuted }, wPx, laneHeight - 8);

          block.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            this.onSelectAudio?.(track.id);
            if (track.locked) {
              this.dragState = { kind: 'audio', locked: true, warned: false, startX: e.clientX };
              return;
            }
            this.onDragStart?.();
            const isLeft = e.target.closest('.clip-edge-handle.left');
            const isRight = e.target.closest('.clip-edge-handle.right');
            this.dragState = {
              kind: 'audio',
              track,
              edge: isLeft ? 'left' : isRight ? 'right' : 'move',
              startX: e.clientX,
              origStartOffset: track.startOffset || 0,
              origTrimStart: tStart,
              origTrimEnd: tEnd,
            };
          });

          block.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.onSelectAudio?.(track.id);
            this.onContextMenu?.({ kind: 'audio', id: track.id, clientX: e.clientX, clientY: e.clientY });
          });

          block.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            this.onSelectAudio?.(track.id);
            this.onContextMenu?.({ kind: 'audio', id: track.id, clientX: e.clientX, clientY: e.clientY });
          });

          laneEl.appendChild(block);
        });

        this.audioLanesContainerEl.appendChild(laneEl);
      });
    }
  }

  drawWaveOnCanvas(canvas, track, widthPx, heightPx) {
    if (!canvas) return;
    const w = Math.max(20, Math.round(widthPx));
    const h = Math.max(20, Math.round(heightPx));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const peaks = track.waveform;
    if (!peaks || !peaks.length) return;

    const totalDur = Math.max(0.1, track.duration || 1);
    const startFrac = Math.max(0, Math.min(1, (track.trimStart || 0) / totalDur));
    const endFrac = Math.max(startFrac + 0.01, Math.min(1, (track.trimEnd ?? totalDur) / totalDur));

    const barW = 3;
    const gap = 2;
    const step = barW + gap;
    const count = Math.max(1, Math.floor(w / step));

    ctx.fillStyle = track.enabled === false ? 'rgba(148, 163, 184, 0.35)' : 'rgba(196, 181, 253, 0.6)';
    const midY = h / 2;

    for (let i = 0; i < count; i++) {
      const frac = startFrac + (i / Math.max(1, count - 1)) * (endFrac - startFrac);
      const pIdx = Math.min(peaks.length - 1, Math.floor(frac * peaks.length));
      const amp = peaks[pIdx] || 0.2;
      const barH = Math.max(3, amp * (h - 10));
      ctx.fillRect(i * step, midY - barH / 2, barW, barH);
    }
  }
}

function findLineNeighbors(centerT, sortedIntervals) {
  let prevEnd = 0;
  let nextStart = Infinity;
  for (const o of sortedIntervals) {
    if (o.en <= centerT + 0.05) prevEnd = Math.max(prevEnd, o.en);
    if (o.st >= centerT - 0.05 && o.st < nextStart) nextStart = o.st;
  }
  return { prevEnd, nextStart };
}

function resolveNonOverlappingStart(desiredStart, dur, sortedIntervals, fallbackStart) {
  let targetStart = Math.max(0, desiredStart);
  const overlaps = sortedIntervals.filter(
    (o) => targetStart < o.en - 0.01 && targetStart + dur > o.st + 0.01
  );
  if (overlaps.length > 0) {
    const blocker = overlaps[0];
    const bMid = (blocker.st + blocker.en) / 2;
    const myMid = targetStart + dur / 2;
    targetStart = myMid < bMid ? Math.max(0, blocker.st - dur) : blocker.en;
    const stillOverlaps = sortedIntervals.some(
      (o) => targetStart < o.en - 0.01 && targetStart + dur > o.st + 0.01
    );
    if (stillOverlaps) return fallbackStart;
  }
  return targetStart;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
