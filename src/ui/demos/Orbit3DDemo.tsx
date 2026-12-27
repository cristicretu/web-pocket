import React, { useEffect, useRef } from 'react';

export interface Orbit3DDemoProps {
  yaw: number;   // radians
  pitch: number; // radians
  zoom: number;  // 0.7..1.4
}

const VS_SRC = `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute float aAccent;
uniform mat4 uMvp;
uniform mat3 uNormalMat;
varying vec3 vNorm;
varying vec3 vViewPos;
varying float vAccent;
void main() {
  vNorm = normalize(uNormalMat * aNorm);
  vec4 mv = uMvp * vec4(aPos, 1.0);
  vViewPos = aPos;
  vAccent = aAccent;
  gl_Position = mv;
}
`;

const FS_SRC = `
precision highp float;
varying vec3 vNorm;
varying float vAccent;
void main() {
  vec3 N = normalize(vNorm);
  vec3 V = vec3(0.0, 0.0, 1.0);

  // Braun studio 3-point softbox lighting
  vec3 L1 = normalize(vec3(-0.48, 0.72, 0.58)); // Overhead soft key
  vec3 L2 = normalize(vec3(0.70, -0.22, 0.68)); // Warm side fill
  vec3 L3 = normalize(vec3(0.0, -0.85, 0.45));  // Studio floor bounce

  float d1 = max(dot(N, L1), 0.0);
  float d2 = max(dot(N, L2), 0.0);
  float d3 = max(dot(N, L3), 0.0);

  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);
  float spec1 = pow(max(dot(N, H1), 0.0), 42.0);
  float spec2 = pow(max(dot(N, H2), 0.0), 18.0);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);

  // Studio brushed ceramic-titanium vs Braun signal orange ribbon
  vec3 baseMetal = vec3(0.84, 0.84, 0.82);
  vec3 baseOrange = vec3(1.0, 0.31, 0.0);

  float a = smoothstep(0.35, 0.65, vAccent);
  vec3 albedo = mix(baseMetal, baseOrange, a);

  // Subtle ambient occlusion + crisp directional studio shading
  vec3 col = albedo * (0.34 + 0.62 * d1 + 0.24 * d2 + 0.14 * d3);
  col += vec3(1.0, 0.99, 0.97) * spec1 * mix(0.52, 0.38, a);
  col += vec3(0.95, 0.96, 1.0) * spec2 * 0.14;
  // Crisp silhouette rim so sculpture pops off pure white background
  col = mix(col, mix(vec3(0.18, 0.18, 0.17), vec3(0.75, 0.18, 0.0), a), fresnel * 0.42);

  // Subtle gamma polish
  col = clamp(col, 0.0, 1.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

// Build smooth high-resolution (2, 3) Torus Knot + precision floating gimbal ring with analytic normals
function buildSmoothGeometry() {
  const pSteps = 220;
  const qSteps = 44;
  const R = 1.08;
  const tubeR = 0.285;

  const positions: number[] = [];
  const normals: number[] = [];
  const accents: number[] = [];
  const indices: number[] = [];

  const knotPoint = (u: number): [number, number, number] => {
    const r = R + 0.42 * Math.cos(1.5 * u);
    return [r * Math.cos(u), r * Math.sin(u), 0.48 * Math.sin(1.5 * u)];
  };

  for (let i = 0; i <= pSteps; i++) {
    const u = (i / pSteps) * Math.PI * 4;
    const p0 = knotPoint(u);
    const p1 = knotPoint(u + 0.0015);
    let tx = p1[0] - p0[0], ty = p1[1] - p0[1], tz = p1[2] - p0[2];
    const tL = Math.hypot(tx, ty, tz) || 1;
    tx /= tL; ty /= tL; tz /= tL;

    let nx = -p0[0], ny = -p0[1], nz = -p0[2];
    const d = nx * tx + ny * ty + nz * tz;
    nx -= d * tx; ny -= d * ty; nz -= d * tz;
    const nL = Math.hypot(nx, ny, nz) || 1;
    nx /= nL; ny /= nL; nz /= nL;

    const bx = ty * nz - tz * ny;
    const by = tz * nx - tx * nz;
    const bz = tx * ny - ty * nx;

    for (let j = 0; j <= qSteps; j++) {
      const v = (j / qSteps) * Math.PI * 2;
      const cv = Math.cos(v);
      const sv = Math.sin(v);
      const vnx = nx * cv + bx * sv;
      const vny = ny * cv + by * sv;
      const vnz = nz * cv + bz * sv;

      positions.push(p0[0] + vnx * tubeR, p0[1] + vny * tubeR, p0[2] + vnz * tubeR);
      normals.push(vnx, vny, vnz);
      // Sleek continuous Braun-orange precision inlaid stripe along the outer ridge
      const stripe = Math.abs(Math.sin(v * 0.5)) < 0.14 ? 1.0 : 0.0;
      accents.push(stripe);
    }
  }

  const stride = qSteps + 1;
  for (let i = 0; i < pSteps; i++) {
    for (let j = 0; j < qSteps; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + j + 1;
      const d = i * stride + j + 1;
      indices.push(a, b, c, a, c, d);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    accents: new Float32Array(accents),
    indices: new Uint16Array(indices),
  };
}

function mat4Perspective(fovRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4Mul(a: Float32Array, b: Float32Array): Float32Array {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

const GEO = buildSmoothGeometry();

export const Orbit3DDemo: React.FC<Orbit3DDemoProps> = ({ yaw, pitch, zoom }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ yaw, pitch, zoom });
  stateRef.current = { yaw, pitch, zoom };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false });
    if (!gl) return;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };

    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS_SRC));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS_SRC));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const bindAttr = (name: string, data: Float32Array, size: number) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      return buf;
    };

    const b1 = bindAttr('aPos', GEO.positions, 3);
    const b2 = bindAttr('aNorm', GEO.normals, 3);
    const b3 = bindAttr('aAccent', GEO.accents, 1);

    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, GEO.indices, gl.STATIC_DRAW);

    const uMvp = gl.getUniformLocation(prog, 'uMvp');
    const uNorm = gl.getUniformLocation(prog, 'uNormalMat');

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clearColor(0, 0, 0, 0);

    let raf = 0;
    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      const { yaw: yA, pitch: pA, zoom: zm } = stateRef.current;
      const cy = Math.cos(yA), sy = Math.sin(yA);
      const cp = Math.cos(pA), sp = Math.sin(pA);

      // Rotation matrix R = Rx(pitch) * Ry(yaw)
      const r00 = cy,      r01 = 0,  r02 = sy;
      const r10 = sp * sy, r11 = cp, r12 = -sp * cy;
      const r20 = -cp * sy, r21 = sp, r22 = cp * cy;

      const mv = new Float32Array([
        r00, r10, r20, 0,
        r01, r11, r21, 0,
        r02, r12, r22, 0,
        0,   0.04, -6.15 / zm, 1,
      ]);
      const proj = mat4Perspective((40 * Math.PI) / 180, w / h, 0.1, 30);
      const mvp = mat4Mul(proj, mv);

      const normMat = new Float32Array([
        r00, r10, r20,
        r01, r11, r21,
        r02, r12, r22,
      ]);

      gl.uniformMatrix4fv(uMvp, false, mvp);
      gl.uniformMatrix3fv(uNorm, false, normMat);
      gl.drawElements(gl.TRIANGLES, GEO.indices.length, gl.UNSIGNED_SHORT, 0);

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      gl.deleteBuffer(b1);
      gl.deleteBuffer(b2);
      gl.deleteBuffer(b3);
      gl.deleteBuffer(idxBuf);
      gl.deleteProgram(prog);
    };
  }, []);

  return (
    <div className="orbit-stage" data-demo="orbit">
      <div className="orbit-shadow" />
      <canvas ref={canvasRef} className="orbit-canvas" />
    </div>
  );
};
