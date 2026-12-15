/**
 * WebGL2 ocean + wake renderer.
 *
 * Pass 1 rasterizes the exact Jensen wake field: every turbine draws its wake cone
 * (radius r₀ + αx) with additive blending of d² = (2a (r₀ / (r₀ + αx))²)², so the
 * render target holds Σᵢ dᵢ² — the same root-sum-square combination the power model uses.
 *
 * Pass 2 shades the sea surface. Waves follow the deep-water dispersion relation
 * ω = √(g·k) and travel downwind; short wind-driven waves scale with the *local* wind
 * speed u(1 − d), so wakes show up as calm, smooth streaks (as in SAR imagery of real
 * offshore farms) while long swell is unaffected.
 */

export interface WakeInstance {
  /** World position (m) */
  x: number;
  y: number;
  /** Fraction (0-1) of the wake length that has been revealed (for the intro animation) */
  reveal: number;
}

export interface OceanFrame {
  /** World → clip affine transform: clipX = ax·x + bx, clipY = ay·y + by */
  xform: [number, number, number, number];
  /** CSS pixels per meter */
  scale: number;
  time: number;
  /** Unit vector of the direction the wind blows towards (world coordinates) */
  wind: { x: number; y: number };
  windSpeed: number;
  rotorRadius: number;
  wakeDecay: number;
  axialInduction: number;
  /** Length (m) of the drawn wake cones */
  wakeLength: number;
  turbines: WakeInstance[];
}

const FIELD_VS = `#version 300 es
in vec2 a_corner;
in vec3 a_inst;
uniform vec4 u_xform;
uniform vec2 u_wind;
uniform float u_r0;
uniform float u_alpha;
uniform float u_len;
uniform float u_mPerPx;
out vec2 v_world;
flat out vec3 v_inst;
void main() {
  vec2 perp = vec2(-u_wind.y, u_wind.x);
  float x = a_corner.x * u_len;
  float hw = u_r0 + u_alpha * x + 2.0 * u_mPerPx;
  vec2 w = a_inst.xy + u_wind * x + perp * (a_corner.y * hw);
  v_world = w;
  v_inst = a_inst;
  gl_Position = vec4(u_xform.x * w.x + u_xform.y, u_xform.z * w.y + u_xform.w, 0.0, 1.0);
}`;

const FIELD_FS = `#version 300 es
precision highp float;
in vec2 v_world;
flat in vec3 v_inst;
uniform vec2 u_wind;
uniform float u_r0;
uniform float u_alpha;
uniform float u_a;
uniform float u_len;
uniform float u_mPerPx;
out vec4 o;
void main() {
  vec2 d = v_world - v_inst.xy;
  vec2 perp = vec2(-u_wind.y, u_wind.x);
  float x = dot(d, u_wind);
  float y = abs(dot(d, perp));
  if (x <= 0.0) discard;
  float R = u_r0 + u_alpha * x;
  float edge = 1.0 - smoothstep(R - u_mPerPx, R + u_mPerPx, y);
  float revealLen = max(v_inst.z * u_len, 1e-3);
  float front = 1.0 - smoothstep(revealLen * 0.75, revealLen, x);
  // The wake starts at the rotor plane with the rotor's full width.
  float start = smoothstep(0.0, 1.5 * u_mPerPx, x);
  float ratio = u_r0 / R;
  float def = 2.0 * u_a * ratio * ratio;
  o = vec4(def * def * edge * front * start, 0.0, 0.0, 1.0);
}`;

const QUAD_VS = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

const OCEAN_FS = `#version 300 es
precision highp float;
uniform vec2 u_res;
uniform vec4 u_xform;
uniform float u_time;
uniform vec2 u_wind;
uniform float u_speed;
uniform float u_pxPerM;
uniform sampler2D u_field;
out vec4 outColor;

// Directional wave spectrum: wavelengths grow geometrically from 3 m to ~450 m, with
// pseudo-random spread around the wind direction (wider for short waves).
const int NW = 16;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  vec2 clip = uv * 2.0 - 1.0;
  vec2 p = vec2((clip.x - u_xform.y) / u_xform.x, (clip.y - u_xform.w) / u_xform.z);

  float deficit = sqrt(min(texture(u_field, uv).r, 1.0));
  float localWind = 1.0 - deficit;
  float windFactor = clamp(u_speed / 11.0, 0.4, 1.7);

  // Drifting gust patches ("cat's paws") modulate the short waves.
  vec2 drift = u_wind * u_time * u_speed * 0.35;
  float gust = 0.7 + 0.6 * noise((p - drift) / 420.0) * noise((p - drift * 1.3) / 170.0 + 7.0);

  vec2 grad = vec2(0.0);
  float shortEnergy = 0.0;
  for (int i = 0; i < NW; i++) {
    float fi = float(i);
    float lambda = 3.0 * pow(1.4, fi);
    float spread = mix(1.1, 0.35, fi / float(NW - 1));
    float angle = (hash(vec2(fi, 3.7)) * 2.0 - 1.0) * spread;
    float slope = mix(0.06, 0.04, fi / float(NW - 1));
    float phase0 = hash(vec2(fi, 9.1)) * 6.2831853;
    // Fade out waves shorter than a few pixels to avoid aliasing / hatching.
    float lod = smoothstep(4.0, 14.0, lambda * u_pxPerM);
    if (lod <= 0.0) continue;
    float c = cos(angle);
    float s = sin(angle);
    vec2 dir = vec2(c * u_wind.x - s * u_wind.y, s * u_wind.x + c * u_wind.y);
    float k = 6.2831853 / lambda;
    float omega = sqrt(9.81 * k);
    // Wind sea (short waves) responds to the local, waked wind; swell does not.
    float shortWeight = 1.0 - smoothstep(60.0, 200.0, lambda);
    float amp = mix(1.0, localWind * localWind * gust, shortWeight) * windFactor;
    float phase = k * dot(dir, p) - omega * u_time + phase0;
    // Wave groups: slowly drifting amplitude envelope breaks up regular crests.
    vec2 groupDrift = dir * omega / k * 0.5 * u_time;
    float group = 0.35 + 1.3 * noise((p - groupDrift) / (lambda * 5.0) + float(i) * 17.3);
    grad += slope * lod * amp * group * cos(phase) * dir;
    shortEnergy += shortWeight * lod * amp;
  }

  vec3 n = normalize(vec3(-grad, 1.0));
  vec3 L = normalize(vec3(-0.45, -0.6, 0.75));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));

  vec3 deep = vec3(0.030, 0.066, 0.098);
  vec3 lit = vec3(0.078, 0.150, 0.205);
  float shade = clamp(0.5 + (dot(n, L) - L.z) * 2.4, 0.0, 1.0);
  vec3 col = mix(deep, lit, shade);

  float fresnel = pow(1.0 - n.z, 2.0);
  col += vec3(0.22, 0.30, 0.36) * fresnel * 1.6;
  float spec = pow(max(dot(n, H), 0.0), 220.0);
  col += vec3(0.85, 0.88, 0.86) * spec * 0.22 * clamp(shortEnergy * 0.25, 0.0, 1.0);

  // Calm water inside wakes: smooth, lighter and desaturated.
  float calm = smoothstep(0.0, 0.35, deficit);
  col = mix(col, vec3(0.150, 0.205, 0.240), calm * 0.92);

  // Gentle large-scale tonal variation and vignette.
  col *= 0.94 + 0.12 * noise(p / 2200.0);
  float vig = smoothstep(1.35, 0.35, length((uv - 0.5) * vec2(1.25, 1.0)) * 1.3);
  col *= mix(0.72, 1.0, vig);

  col += (hash(gl_FragCoord.xy + fract(u_time)) - 0.5) / 255.0;
  outColor = vec4(col, 1.0);
}`;

const compile = (gl: WebGL2RenderingContext, type: number, src: string) => {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${log}`);
  }
  return shader;
};

const link = (gl: WebGL2RenderingContext, vs: string, fs: string) => {
  const program = gl.createProgram()!;
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(program)}`);
  }
  return program;
};

type Uniforms = Record<string, WebGLUniformLocation | null>;

const uniforms = (gl: WebGL2RenderingContext, program: WebGLProgram, names: string[]): Uniforms =>
  Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)]));

/** Resolution of the wake field relative to the ocean canvas (the field is smooth). */
const FIELD_SCALE = 0.5;

export class OceanRenderer {
  private gl: WebGL2RenderingContext;
  private fieldProgram: WebGLProgram;
  private oceanProgram: WebGLProgram;
  private fieldU: Uniforms;
  private oceanU: Uniforms;
  private fieldVao: WebGLVertexArrayObject;
  private oceanVao: WebGLVertexArrayObject;
  private instanceBuffer: WebGLBuffer;
  private instanceData = new Float32Array(0);
  private fieldTex: WebGLTexture;
  private fieldFbo: WebGLFramebuffer;
  private floatField: boolean;
  private cssWidth = 1;
  private width = 1;
  private height = 1;
  private fieldW = 1;
  private fieldH = 1;
  lost = false;

  static create(canvas: HTMLCanvasElement): OceanRenderer | null {
    try {
      const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, premultipliedAlpha: false });
      if (!gl) return null;
      return new OceanRenderer(canvas, gl);
    } catch (error) {
      console.warn("WebGL ocean unavailable, falling back to 2D:", error);
      return null;
    }
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.gl = gl;
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
    });

    this.floatField =
      !!gl.getExtension("EXT_color_buffer_float") || !!gl.getExtension("EXT_color_buffer_half_float");

    this.fieldProgram = link(gl, FIELD_VS, FIELD_FS);
    this.oceanProgram = link(gl, QUAD_VS, OCEAN_FS);
    this.fieldU = uniforms(gl, this.fieldProgram, ["u_xform", "u_wind", "u_r0", "u_alpha", "u_a", "u_len", "u_mPerPx"]);
    this.oceanU = uniforms(gl, this.oceanProgram, ["u_res", "u_xform", "u_time", "u_wind", "u_speed", "u_pxPerM", "u_field"]);

    // Wake cone geometry: x ∈ [0, 1] along the wind, y ∈ [-1, 1] across it.
    this.fieldVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.fieldVao);
    const corner = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corner);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 1, 1, 0, -1, 1, 1, 0, 1]), gl.STATIC_DRAW);
    const cornerLoc = gl.getAttribLocation(this.fieldProgram, "a_corner");
    gl.enableVertexAttribArray(cornerLoc);
    gl.vertexAttribPointer(cornerLoc, 2, gl.FLOAT, false, 0, 0);
    this.instanceBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    const instLoc = gl.getAttribLocation(this.fieldProgram, "a_inst");
    gl.enableVertexAttribArray(instLoc);
    gl.vertexAttribPointer(instLoc, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(instLoc, 1);

    this.oceanVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.oceanVao);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(this.oceanProgram, "a_pos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.fieldTex = gl.createTexture()!;
    this.fieldFbo = gl.createFramebuffer()!;
  }

  resize(cssWidth: number, cssHeight: number, pixelRatio: number) {
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    this.cssWidth = Math.max(1, cssWidth);
    this.width = Math.max(1, Math.round(cssWidth * pixelRatio));
    this.height = Math.max(1, Math.round(cssHeight * pixelRatio));
    canvas.width = this.width;
    canvas.height = this.height;

    this.fieldW = Math.max(1, Math.round(this.width * FIELD_SCALE));
    this.fieldH = Math.max(1, Math.round(this.height * FIELD_SCALE));
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
    if (this.floatField) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, this.fieldW, this.fieldH, 0, gl.RGBA, gl.HALF_FLOAT, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.fieldW, this.fieldH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fieldFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fieldTex, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!complete && this.floatField) {
      // Half-float render targets unsupported: fall back to 8-bit (slightly coarser field).
      this.floatField = false;
      this.resize(cssWidth, cssHeight, pixelRatio);
    }
  }

  render(frame: OceanFrame) {
    if (this.lost) return;
    const gl = this.gl;
    const [ax, bx, ay, by] = frame.xform;

    // Pass 1: wake field (Σ d²)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fieldFbo);
    gl.viewport(0, 0, this.fieldW, this.fieldH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const count = frame.turbines.length;
    if (count > 0) {
      if (this.instanceData.length < count * 3) this.instanceData = new Float32Array(count * 6);
      frame.turbines.forEach((t, i) => {
        this.instanceData[i * 3] = t.x;
        this.instanceData[i * 3 + 1] = t.y;
        this.instanceData[i * 3 + 2] = t.reveal;
      });
      gl.useProgram(this.fieldProgram);
      gl.bindVertexArray(this.fieldVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, this.instanceData.subarray(0, count * 3), gl.DYNAMIC_DRAW);
      gl.uniform4f(this.fieldU.u_xform, ax, bx, ay, by);
      gl.uniform2f(this.fieldU.u_wind, frame.wind.x, frame.wind.y);
      gl.uniform1f(this.fieldU.u_r0, frame.rotorRadius);
      gl.uniform1f(this.fieldU.u_alpha, frame.wakeDecay);
      gl.uniform1f(this.fieldU.u_a, frame.axialInduction);
      gl.uniform1f(this.fieldU.u_len, frame.wakeLength);
      // Meters covered by one field texel (used for anti-aliased cone edges).
      gl.uniform1f(this.fieldU.u_mPerPx, this.cssWidth / this.fieldW / Math.max(frame.scale, 1e-6));
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
      gl.disable(gl.BLEND);
    }

    // Pass 2: ocean surface
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.oceanProgram);
    gl.bindVertexArray(this.oceanVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
    gl.uniform1i(this.oceanU.u_field, 0);
    gl.uniform2f(this.oceanU.u_res, this.width, this.height);
    gl.uniform4f(this.oceanU.u_xform, ax, bx, ay, by);
    gl.uniform1f(this.oceanU.u_time, frame.time);
    gl.uniform2f(this.oceanU.u_wind, frame.wind.x, frame.wind.y);
    gl.uniform1f(this.oceanU.u_speed, frame.windSpeed);
    gl.uniform1f(this.oceanU.u_pxPerM, frame.scale);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  dispose() {
    const gl = this.gl;
    gl.deleteProgram(this.fieldProgram);
    gl.deleteProgram(this.oceanProgram);
    gl.deleteTexture(this.fieldTex);
    gl.deleteFramebuffer(this.fieldFbo);
    gl.deleteBuffer(this.instanceBuffer);
    gl.deleteVertexArray(this.fieldVao);
    gl.deleteVertexArray(this.oceanVao);
  }
}
