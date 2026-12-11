(function () {
  let glCanvas = null, gl = null, prog = null, buf = null, rafId = null;

  function parseHex(hex) {
    const clean = String(hex || "#38bdf8").replace("#", "").trim();
    const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0").slice(0, 6);
    const n = parseInt(full, 16);
    return Number.isNaN(n) ? [0.22, 0.74, 0.97] : [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function ensureOverlay() {
    const host = document.getElementById("mynetwork");
    if (!host) return false;
    if (!glCanvas || !glCanvas.isConnected) {
      glCanvas = document.createElement("canvas");
      glCanvas.id = "gpu-doorbell-overlay";
      glCanvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4;";
      host.style.position = host.style.position || "relative";
      host.appendChild(glCanvas);
      gl = glCanvas.getContext("webgl2", { alpha: true, premultipliedAlpha: false });
      if (!gl) return false;

      const vs = gl.createShader(gl.VERTEX_SHADER);
      gl.shaderSource(vs, `#version 300 es
        layout(location=0) in vec2 aPos;
        layout(location=1) in vec3 aCol;
        layout(location=2) in float aRadius;
        layout(location=3) in float aProgress;
        uniform vec2 uRes;
        uniform float uDpr;
        out vec3 vCol;
        out float vProg;
        void main() {
          vec2 ndc = (aPos / (uRes * 0.5)) - 1.0;
          gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
          gl_PointSize = aRadius * 2.0 * uDpr;
          vCol = aCol;
          vProg = aProgress;
        }`);
      gl.compileShader(vs);

      const fs = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(fs, `#version 300 es
        precision mediump float;
        in vec3 vCol;
        in float vProg;
        out vec4 frag;
        void main() {
          float d = length((gl_PointCoord - 0.5) * 2.0);
          if (d > 1.0) discard;
          float alpha = (1.0 - d) * (1.0 - vProg) * 0.95;
          frag = vec4(vCol, alpha);
        }`);
      gl.compileShader(fs);

      prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      buf = gl.createBuffer();
    }
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round((host.clientWidth || 1) * dpr);
    const h = Math.round((host.clientHeight || 1) * dpr);
    if (glCanvas.width !== w || glCanvas.height !== h) {
      glCanvas.width = w;
      glCanvas.height = h;
    }
    return true;
  }

  function renderGpuRipples() {
    rafId = null;
    if (!window._nodeSpawnTimestamps || window._nodeSpawnTimestamps.size === 0) {
      if (gl && glCanvas) {
        gl.viewport(0, 0, glCanvas.width, glCanvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      return;
    }
    if (!window.network || !window.visNodes || !window.graphState || !ensureOverlay()) {
      rafId = requestAnimationFrame(renderGpuRipples);
      return;
    }

    const now = performance.now();
    const duration = 520;
    const activeIds = new Array();
    let hasFuture = false;

    for (const [id, start] of window._nodeSpawnTimestamps.entries()) {
      if (now - start > duration) {
        window._nodeSpawnTimestamps.delete(id);
      } else if (now >= start) {
        activeIds.push(id);
      } else {
        hasFuture = true;
      }
    }

    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (activeIds.length > 0) {
      const positions = window.network.getPositions(activeIds);
      const metadata = window.graphState.metadata || {};
      const scale = window.network.getScale();
      const themeId = document.documentElement.getAttribute("data-theme") || "hm-10";
      const accentHex = window.DR_PALETTES?.[themeId]?.accent || "#38bdf8";

      const stride = 7;
      const verts = new Float32Array(activeIds.length * stride);
      let count = 0;

      for (const id of activeIds) {
        const cPos = positions[id];
        const nodeObj = window.visNodes.get(id);
        if (!cPos || !nodeObj) continue;
        const domPos = window.network.canvasToDOM(cPos);
        const progress = Math.min(1, (now - window._nodeSpawnTimestamps.get(id)) / duration);
        const [r, g, b] = parseHex(metadata[id]?.primary_color || accentHex);
        const rad = Number(nodeObj.size || 15) * (0.4 + 2.2 * progress) * scale;

        const base = count * stride;
        verts[base] = domPos.x;
        verts[base + 1] = domPos.y;
        verts[base + 2] = r;
        verts[base + 3] = g;
        verts[base + 4] = b;
        verts[base + 5] = rad;
        verts[base + 6] = progress;
        count++;
      }

      if (count > 0) {
        const dpr = window.devicePixelRatio || 1;
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(prog);
        gl.uniform2f(gl.getUniformLocation(prog, "uRes"), glCanvas.clientWidth || 1, glCanvas.clientHeight || 1);
        gl.uniform1f(gl.getUniformLocation(prog, "uDpr"), dpr);

        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, verts.subarray(0, count * stride), gl.DYNAMIC_DRAW);
        const bytes = stride * 4;
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, bytes, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, bytes, 8);
        gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, bytes, 20);
        gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, bytes, 24);
        gl.drawArrays(gl.POINTS, 0, count);
      }
    }

    if (window._nodeSpawnTimestamps.size > 0 || hasFuture) {
      rafId = requestAnimationFrame(renderGpuRipples);
    }
  }

  window.kickGpuDoorbell = function () {
    if (!rafId) rafId = requestAnimationFrame(renderGpuRipples);
  };
})();
