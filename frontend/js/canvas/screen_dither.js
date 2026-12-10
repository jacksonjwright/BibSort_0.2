(function () {
  const BAYER_4X4 = Array.from({ length: 4 }, (_, y) =>
    Array.from({ length: 4 }, (_, x) => {
      let v = 0, mask = 2, xc = x ^ y, yc = y;
      for (let bit = 0; bit < 2; bit++, mask >>= 1) {
        v = (v << 2) | (((yc & mask) ? 1 : 0) << 1) | ((xc & mask) ? 1 : 0);
      }
      return v;
    })
  );

  function hexToRgbTuple(hex) {
    const clean = (hex || "#05070C").replace("#", "");
    const n = parseInt(clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function mixRgb(a, b, t) {
    const k = Math.max(0, Math.min(1, t));
    return [
      Math.round(a[0] + (b[0] - a[0]) * k),
      Math.round(a[1] + (b[1] - a[1]) * k),
      Math.round(a[2] + (b[2] - a[2]) * k),
    ];
  }

  function packAbgr(rgb) {
    return (255 << 24) | (rgb[2] << 16) | (rgb[1] << 8) | rgb[0];
  }

  function ensureDitherOverlayCanvas() {
    const host = document.getElementById("mynetwork");
    if (!host) return null;
    const srcCanvas = host.querySelector("canvas");
    if (!srcCanvas) return null;

    let outCanvas = document.getElementById("dither-post-canvas");
    if (!outCanvas) {
      outCanvas = document.createElement("canvas");
      outCanvas.id = "dither-post-canvas";
      outCanvas.style.position = "absolute";
      outCanvas.style.inset = "0";
      outCanvas.style.width = "100%";
      outCanvas.style.height = "100%";
      outCanvas.style.pointerEvents = "none";
      outCanvas.style.zIndex = "4";
      outCanvas.style.imageRendering = "pixelated";
      host.appendChild(outCanvas);
    }

    if (outCanvas.width !== srcCanvas.width || outCanvas.height !== srcCanvas.height) {
      outCanvas.width = srcCanvas.width;
      outCanvas.height = srcCanvas.height;
    }

    return { srcCanvas, outCanvas };
  }

    window.toggleFullScreenDither = function (enabled) {
    localStorage.setItem("bibsort_dither_enabled", enabled ? "1" : "0");
    if (window.BIBSORT_VISUAL?.screenDither) {
      window.BIBSORT_VISUAL.screenDither.enabled = Boolean(enabled);
    }
    window.renderFullScreenDither();
  };

  window.renderFullScreenDither = function () {
    const pair = ensureDitherOverlayCanvas();
    if (!pair) return;

    const { srcCanvas, outCanvas } = pair;
    const saved = localStorage.getItem("bibsort_dither_enabled");
    const enabled = saved === "1";
    if (window.BIBSORT_VISUAL?.screenDither) {
      window.BIBSORT_VISUAL.screenDither.enabled = enabled;
    }
    const chk = document.getElementById("toggle-screen-dither");
    if (chk && chk.checked !== enabled) chk.checked = enabled;
    outCanvas.style.display = enabled ? "block" : "none";
    srcCanvas.style.opacity = enabled ? "0" : "1";
    if (!enabled) return;

    const w = srcCanvas.width;
    const h = srcCanvas.height;
    if (w <= 0 || h <= 0) return;

    const sctx = srcCanvas.getContext("2d", { willReadFrequently: true });
    const dctx = outCanvas.getContext("2d");
    if (!sctx || !dctx) return;

    const themeId = document.documentElement.getAttribute("data-theme") || "hm-10";
    const pal = window.DR_PALETTES?.[themeId] || window.DR_PALETTES?.["hm-10"] || {
      isLight: false,
      bgMain: "#05070C",
    };

    const bgRgb = hexToRgbTuple(pal.bgMain);
    const bgPacked = packAbgr(bgRgb);
    const isLight = Boolean(pal.isLight);
    const highlightCap = isLight ? [12, 15, 24] : [255, 255, 255];

    const srcData = sctx.getImageData(0, 0, w, h).data;
    const outImg = dctx.createImageData(w, h);
    const dst32 = new Uint32Array(outImg.data.buffer);

    for (let y = 0; y < h; y++) {
      const bRow = BAYER_4X4[y & 3];
      const rowOffset = y * w;

      for (let x = 0; x < w; x++) {
        const pIdx = rowOffset + x;
        const idx = pIdx * 4;
        const a = srcData[idx + 3];

        if (a < 6) {
          dst32[pIdx] = bgPacked;
          continue;
        }

        const alphaNorm = a / 255;
        const r = srcData[idx];
        const g = srcData[idx + 1];
        const b = srcData[idx + 2];

        const compR = bgRgb[0] + (r - bgRgb[0]) * alphaNorm;
        const compG = bgRgb[1] + (g - bgRgb[1]) * alphaNorm;
        const compB = bgRgb[2] + (b - bgRgb[2]) * alphaNorm;

        const dr = Math.abs(compR - bgRgb[0]);
        const dg = Math.abs(compG - bgRgb[1]);
        const db = Math.abs(compB - bgRgb[2]);
        const signal = Math.max(dr, dg, db) / 255;

        if (signal < 0.015) {
          dst32[pIdx] = bgPacked;
          continue;
        }

        const deltaVec = [r - bgRgb[0], g - bgRgb[1], b - bgRgb[2]];
        const maxDelta = Math.max(1, Math.max(Math.abs(deltaVec[0]), Math.abs(deltaVec[1]), Math.abs(deltaVec[2])));
        const pureTarget = [
          Math.max(0, Math.min(255, Math.round(bgRgb[0] + (deltaVec[0] / maxDelta) * (isLight ? 215 : 245)))),
          Math.max(0, Math.min(255, Math.round(bgRgb[1] + (deltaVec[1] / maxDelta) * (isLight ? 215 : 245)))),
          Math.max(0, Math.min(255, Math.round(bgRgb[2] + (deltaVec[2] / maxDelta) * (isLight ? 215 : 245)))),
        ];

        const stopGhost = mixRgb(bgRgb, pureTarget, 0.22);
        const stop1 = mixRgb(bgRgb, pureTarget, 0.44);
        const stop2 = mixRgb(bgRgb, pureTarget, 0.78);
        const stop3 = mixRgb(pureTarget, highlightCap, 0.25);

        let chosenRgb;
        if (signal < 0.30) {
          const t = signal / 0.30;
          const diagMask = (((x + y) & 3) === 0 ? 0.16 : (((x - y) & 3) === 0 ? 0.48 : 0.80));
          chosenRgb = t > diagMask ? (t > 0.55 ? stop1 : stopGhost) : bgRgb;
        } else if (signal < 0.62) {
          const t = (signal - 0.30) / 0.32;
          const checker = ((x + y) & 1) === 0 ? 0.25 : 0.75;
          chosenRgb = t > checker ? stop2 : stop1;
        } else if (signal < 0.85) {
          const t = (signal - 0.62) / 0.23;
          const twill = ((x + y * 2) & 3) === 0 ? 0.75 : ((bRow[x & 3] + 0.5) / 16) * 0.65;
          chosenRgb = t > twill ? stop3 : stop2;
        } else {
          chosenRgb = stop3;
        }

        dst32[pIdx] = packAbgr(chosenRgb);
      }
    }

    dctx.putImageData(outImg, 0, 0);
  };

window.scheduleFullScreenDither = function () {
    if (window._ditherRafPending) return;
    window._ditherRafPending = true;
    requestAnimationFrame(() => {
      window._ditherRafPending = false;
      if (typeof window.renderFullScreenDither === "function") {
        window.renderFullScreenDither();
      }
    });
  };
})();


