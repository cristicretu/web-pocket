import React, { useEffect, useRef } from 'react';

export interface Orbit3DDemoProps {
  yaw: number;   // radians
  pitch: number; // radians
  roll?: number; // radians
  zoom: number;  // 0.7..1.4
}

const VS_SRC = `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute float aMat;
uniform mat4 uMvp;
uniform mat3 uNormalMat;
varying vec3 vNorm;
varying float vMat;
void main() {
  vNorm = normalize(uNormalMat * aNorm);
  vMat = aMat;
  gl_Position = uMvp * vec4(aPos, 1.0);
}
`;

// Real studio HDRI softbox reflections + brushed titanium PBR + Braun orange anodized inlay
const FS_SRC = `
precision highp float;
varying vec3 vNorm;
varying float vMat;

vec3 studioEnv(vec3 R) {
  // Architectural white photography studio with 3 overhead softboxes + warm floor bounce
  float sky = smoothstep(-0.25, 0.85, R.y);
  vec3 env = mix(vec3(0.42, 0.41, 0.39), vec3(0.95, 0.95, 0.94), sky);

  // Overhead rectangular softbox strip #1 (top-left)
  float sb1 = smoothstep(0.62, 0.90, dot(R, normalize(vec3(-0.42, 0.82, 0.38))));
  // Crisp side rim softbox #2 (right)
  float sb2 = smoothstep(0.74, 0.95, dot(R, normalize(vec3(0.84, 0.16, 0.52))));
  // Cool back kicker #3 (top-back)
  float sb3 = smoothstep(0.70, 0.92, dot(R, normalize(vec3(0.18, 0.65, -0.74))));
  // Dark studio flag strip for crisp metallic contrast (crucial for realistic chrome/titanium!)
  float flag = smoothstep(0.72, 0.93, dot(R, normalize(vec3(-0.76, -0.18, 0.62))));

  env += vec3(1.18, 1.16, 1.12) * sb1 * 0.72;
  env += vec3(1.05, 0.98, 0.92) * sb2 * 0.55;
  env += vec3(0.92, 0.96, 1.08) * sb3 * 0.40;
  env *= (1.0 - flag * 0.56);
  return env;
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 R = reflect(-V, N);

  vec3 L1 = normalize(vec3(-0.46, 0.76, 0.46));
  vec3 L2 = normalize(vec3(0.72, -0.18, 0.66));
  float d1 = max(dot(N, L1), 0.0);
  float d2 = max(dot(N, L2), 0.0);

  vec3 H1 = normalize(L1 + V);
  float specTight = pow(max(dot(N, H1), 0.0), 84.0);
  float specBroad = pow(max(dot(N, H1), 0.0), 16.0);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);

  vec3 envRefl = studioEnv(R);

  // Material 0 = Brushed Anodized Titanium, 1 = Braun Signal Orange Inlay, 2 = Dark Machined Gimbal Ring
  float isOrange = smoothstep(0.35, 0.65, vMat) * (1.0 - smoothstep(1.35, 1.65, vMat));
  float isRing   = smoothstep(1.35, 1.65, vMat);

  // Brushed titanium metallic surface
  vec3 metalCol = mix(vec3(0.56, 0.56, 0.54) * (0.38 + 0.62 * d1 + 0.20 * d2), envRefl * 0.94, 0.56 + fresnel * 0.34);
  metalCol += vec3(1.0, 0.99, 0.97) * (specTight * 0.85 + specBroad * 0.14);

  // Anodized Braun orange ceramic-satin inlay
  vec3 orangeCol = vec3(1.0, 0.31, 0.0) * (0.42 + 0.64 * d1 + 0.22 * d2) + envRefl * (0.14 + fresnel * 0.28);
  orangeCol += vec3(1.0, 0.94, 0.88) * specTight * 0.55;

  // Machined obsidian-titanium outer precision ring
  vec3 ringCol = mix(vec3(0.14, 0.14, 0.135) * (0.45 + 0.65 * d1), envRefl * 0.58, 0.38 + fresnel * 0.45);
  ringCol += vec3(1.0) * specTight * 0.9;

  vec3 col = mix(metalCol, orangeCol, isOrange);
  col = mix(col, ringCol, isRing);

  // Crisp silhouette edge grounding against pure white canvas
  col *= (1.0 - fresnel * mix(0.24, 0.08, isRing));

  // Subtle ACES filmic shoulder
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(col, 1.0);
}
`;

function buildSculptureGeometry() {
  const positions: number[] = [];
  const normals: number[] = [];
  const mats: number[] = [];
  const indices: number[] = [];

  // 1. High-resolution (2, 3) Torus Knot
  const pSteps = 220;
  const qSteps = 44;
  const R = 1.05;
  const tubeR = 0.275;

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
      mats.push(Math.abs(Math.sin(v * 0.5)) < 0.145 ? 1.0 : 0.0);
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

  // 2. Precision Machined Outer Orbital Gimbal Ring (adds industrial watchmaking scale!)
  const ringOffset = positions.length / 3;
  const rMajor = 1.94;
  const rMinor = 0.028;
  const uSegs = 128;
  const vSegs = 16;
  const tilt = 0.58;
  const ct = Math.cos(tilt), st = Math.sin(tilt);

  for (let i = 0; i <= uSegs; i++) {
    const u = (i / uSegs) * Math.PI * 2;
    const cu = Math.cos(u), su = Math.sin(u);
    for (let j = 0; j <= vSegs; j++) {
      const v = (j / vSegs) * Math.PI * 2;
      const cv = Math.cos(v), sv = Math.sin(v);
      const x0 = (rMajor + rMinor * cv) * cu;
      const y0 = (rMajor + rMinor * cv) * su;
      const z0 = rMinor * sv;
      const nx0 = cv * cu;
      const ny0 = cv * su;
      const nz0 = sv;

      // Tilt ring cleanly around X axis
      positions.push(x0, y0 * ct - z0 * st, y0 * st + z0 * ct);
      normals.push(nx0, ny0 * ct - nz0 * st, ny0 * st + nz0 * ct);
      mats.push(2.0);
    }
  }

  const rStride = vSegs + 1;
  for (let i = 0; i < uSegs; i++) {
    for (let j = 0; j < vSegs; j++) {
      const a = ringOffset + i * rStride + j;
      const b = ringOffset + (i + 1) * rStride + j;
      const c = ringOffset + (i + 1) * rStride + j + 1;
      const d = ringOffset + i * rStride + j + 1;
      indices.push(a, b, c, a, c, d);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    mats: new Float32Array(mats),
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

const GEO = buildSculptureGeometry();

export const Orbit3DDemo: React.FC<Orbit3DDemoProps> = ({ yaw, pitch, roll = 0, zoom }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ yaw, pitch, roll, zoom });
  stateRef.current = { yaw, pitch, roll, zoom };
  const smoothRef = useRef({ yaw, pitch, roll, zoom });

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
    const b3 = bindAttr('aMat', GEO.mats, 1);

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

      const tgt = stateRef.current;
      const sm = smoothRef.current;
      sm.yaw += (tgt.yaw - sm.yaw) * 0.28;
      sm.pitch += (tgt.pitch - sm.pitch) * 0.28;
      sm.roll += (tgt.roll - sm.roll) * 0.28;
      sm.zoom += (tgt.zoom - sm.zoom) * 0.24;

      const cy = Math.cos(sm.yaw), sy = Math.sin(sm.yaw);
      const cp = Math.cos(sm.pitch), sp = Math.sin(sm.pitch);
      const cr = Math.cos(sm.roll), sr = Math.sin(sm.roll);

      // R = Rz(roll) * Rx(pitch) * Ry(yaw)
      const a00 = cy,       a01 = 0,  a02 = sy;
      const a10 = sp * sy,  a11 = cp, a12 = -sp * cy;
      const a20 = -cp * sy, a21 = sp, a22 = cp * cy;

      const r00 = cr * a00 - sr * a10;
      const r01 = cr * a01 - sr * a11;
      const r02 = cr * a02 - sr * a12;
      const r10 = sr * a00 + cr * a10;
      const r11 = sr * a01 + cr * a11;
      const r12 = sr * a02 + cr * a12;
      const r20 = a20;
      const r21 = a21;
      const r22 = a22;

      const mv = new Float32Array([
        r00, r10, r20, 0,
        r01, r11, r21, 0,
        r02, r12, r22, 0,
        0,   0.04, -6.55 / sm.zoom, 1,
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
