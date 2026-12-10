(function () {
  window.timelineStartYear = null;
  window.timelineEndYear = null;
  window._timelineBounds = { min: 1990, max: 2026 };
  window._timelineTimer = null;
  window._timelinePlayCursor = null;

  window.syncTimelineBounds = function () {
    const metaMap = window.graphState?.metadata || {};
    const years = Object.values(metaMap)
      .map((m) => parseInt(String(m?.year || "").slice(0, 4), 10))
      .filter((y) => Number.isFinite(y) && y >= 1500 && y <= 2100);

    const bar = document.getElementById("timeline-hud");
    if (!bar) return;

    if (years.length < 2) {
      bar.classList.add("hidden");
      window.timelineStartYear = null;
      window.timelineEndYear = null;
      window._timelinePlayCursor = null;
      return;
    }

    const minY = Math.min(...years);
    const maxY = Math.max(...years);
    window._timelineBounds = { min: minY, max: maxY };

    const minSlider = document.getElementById("timeline-min-slider");
    const maxSlider = document.getElementById("timeline-max-slider");

    if (window.timelineStartYear === null || window.timelineStartYear < minY || window.timelineStartYear > maxY) {
      window.timelineStartYear = minY;
    }
    if (window.timelineEndYear === null || window.timelineEndYear > maxY || window.timelineEndYear < minY) {
      window.timelineEndYear = maxY;
    }
    if (window.timelineStartYear > window.timelineEndYear) {
      window.timelineStartYear = minY;
      window.timelineEndYear = maxY;
    }

    if (minSlider && maxSlider) {
      minSlider.min = String(minY);
      minSlider.max = String(maxY);
      minSlider.value = String(window.timelineStartYear);

      maxSlider.min = String(minY);
      maxSlider.max = String(maxY);
      maxSlider.value = String(window.timelineEndYear);
    }

    bar.classList.remove("hidden");
    updateTimelineReadout();
  };

  window.getActiveTimelineWindow = function () {
    if (window.timelineStartYear === null || window.timelineEndYear === null) return null;
    const upper = window._timelinePlayCursor !== null ? window._timelinePlayCursor : window.timelineEndYear;
    return { start: window.timelineStartYear, end: upper };
  };

  function updateTimelineReadout() {
    const label = document.getElementById("timeline-year-label");
    const fill = document.getElementById("timeline-range-fill");
    const { min, max } = window._timelineBounds;
    const s = window.timelineStartYear ?? min;
    const e = window.timelineEndYear ?? max;
    const activeUpper = window._timelinePlayCursor !== null ? window._timelinePlayCursor : e;

    if (label) {
      if (window._timelinePlayCursor !== null) {
        label.textContent = `${s} → ${activeUpper}`;
      } else if (s === min && e === max) {
        label.textContent = `${min} — ${max}`;
      } else {
        label.textContent = `${s} — ${e}`;
      }
    }

    if (fill && max > min) {
      const leftPct = ((s - min) / (max - min)) * 100;
      const rightPct = ((activeUpper - min) / (max - min)) * 100;
      fill.style.left = `${leftPct}%`;
      fill.style.width = `${Math.max(0, rightPct - leftPct)}%`;
    }
  }

  window.onTimelineRangeInput = function (which) {
    stopTimelinePlay(false);
    const minSlider = document.getElementById("timeline-min-slider");
    const maxSlider = document.getElementById("timeline-max-slider");
    if (!minSlider || !maxSlider) return;

    const { min, max } = window._timelineBounds;
    const minGap = (max - min) >= 2 ? 1 : 0;

    let s = parseInt(minSlider.value, 10);
    let e = parseInt(maxSlider.value, 10);

    if (which === "min") {
      if (s > e - minGap) {
        s = Math.max(min, e - minGap);
        minSlider.value = String(s);
      }
      minSlider.style.zIndex = "4";
      maxSlider.style.zIndex = "3";
    } else {
      if (e < s + minGap) {
        e = Math.min(max, s + minGap);
        maxSlider.value = String(e);
      }
      maxSlider.style.zIndex = "4";
      minSlider.style.zIndex = "3";
    }

    window.timelineStartYear = s;
    window.timelineEndYear = e;
    updateTimelineReadout();
    if (typeof executeCombinedFilter === "function") executeCombinedFilter();
  };

  window.resetTimelineFilter = function () {
    stopTimelinePlay(false);
    const { min, max } = window._timelineBounds;
    window.timelineStartYear = min;
    window.timelineEndYear = max;
    const minSlider = document.getElementById("timeline-min-slider");
    const maxSlider = document.getElementById("timeline-max-slider");
    if (minSlider) minSlider.value = String(min);
    if (maxSlider) maxSlider.value = String(max);
    updateTimelineReadout();
    if (typeof executeCombinedFilter === "function") executeCombinedFilter();
  };

  function stopTimelinePlay(reRender = true) {
    if (window._timelineTimer) {
      clearInterval(window._timelineTimer);
      window._timelineTimer = null;
    }
    window._timelinePlayCursor = null;
    const btn = document.getElementById("timeline-play-btn");
    if (btn) btn.textContent = "▶ Play";
    updateTimelineReadout();
    if (reRender && typeof executeCombinedFilter === "function") executeCombinedFilter();
  }

  window.toggleTimelinePlay = function () {
    if (window._timelineTimer) {
      stopTimelinePlay(true);
      return;
    }
    const s = window.timelineStartYear ?? window._timelineBounds.min;
    const e = window.timelineEndYear ?? window._timelineBounds.max;
    const btn = document.getElementById("timeline-play-btn");
    if (btn) btn.textContent = "❚❚ Pause";

    window._timelinePlayCursor = s;

    const step = () => {
      updateTimelineReadout();
      if (typeof executeCombinedFilter === "function") executeCombinedFilter();

      if (window._timelinePlayCursor >= e) {
        stopTimelinePlay(true);
        return;
      }
      window._timelinePlayCursor += 1;
    };

    step();
    window._timelineTimer = setInterval(step, 420);
  };
})();



