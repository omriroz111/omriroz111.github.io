// The VHS look, one pass. Shared verbatim by the phone (Vhs.java) and tools/harness.html.
// The host prepends "#define SRC_OES" when uSrc is a camera/decoder frame (samplerExternalOES).
// Modelled on RareVision footage: punchy contrast and colour, red/cyan chroma ghost, bright horizontal
// dropout dashes, thin black side edges and a torn strip along the bottom.
#ifdef SRC_OES
#extension GL_OES_EGL_image_external : require
#define SRC_SAMPLER samplerExternalOES
#else
#define SRC_SAMPLER sampler2D
#endif

precision highp float;

varying vec2 vUv;

uniform SRC_SAMPLER uSrc;
uniform sampler2D uOsd;      // premultiplied RGBA, row 0 = top of the frame
uniform mat4 uTexM;          // output uv -> source texture coords (crop, rotation, flips)
uniform vec2 uRes;           // output size in pixels
uniform float uTime;         // seconds, wrapped by the host so hashes keep their precision
uniform float uStrength;     // 0..1 slider

// preset
uniform vec3 uTint;
uniform float uSat, uLift, uContrast, uBright, uSharp;
uniform float uLumaBlur, uChromaBlur, uChromaShift, uNoise, uJitter, uWear;
uniform float uGrade;        // 1 = the warm tape grade, 0 = keep the camera's colours

// tape effects, all 0..1 except uRoll (vertical offset in frames)
uniform float uTrack, uRew, uPause, uStatic, uBlue, uRoll, uOsdOn;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(float x) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash(vec2(i, 7.1)), hash(vec2(i + 1.0, 7.1)), f);
}

vec3 toYiq(vec3 c) {
  return vec3(dot(c, vec3(0.299, 0.587, 0.114)),
              dot(c, vec3(0.596, -0.274, -0.322)),
              dot(c, vec3(0.211, -0.523, 0.312)));
}

vec3 toRgb(vec3 c) {
  return vec3(c.x + 0.956 * c.y + 0.621 * c.z,
              c.x - 0.272 * c.y - 0.647 * c.z,
              c.x - 1.106 * c.y + 1.703 * c.z);
}

vec3 src(vec2 uv) {
  // outside the frame is black, like the edge of a tape; clamping repeated the last column as a streak
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.0);
  return texture2D(uSrc, (uTexM * vec4(uv, 0.0, 1.0)).xy).rgb;
}

void main() {
  float S = mix(0.35, 1.9, uStrength);
  float frame = floor(uTime * 30.0);
  float px = 1.0 / 720.0;    // one tape "pixel" across the frame width, whatever the output size

  vec2 uv = vUv;
  uv.y = fract(uv.y + uRoll + uPause * (hash(vec2(frame, 3.0)) - 0.5) * 0.004);
  float y = 1.0 - uv.y;      // 0 = top
  float line = floor(y * uRes.y / 2.0);

  // ---- horizontal timing errors ----
  float j = (hash(vec2(line, frame)) - 0.5) * 0.7 * px * uJitter * S;
  j += (vnoise(y * 5.0 + uTime * 0.9) - 0.5) * 2.5 * px * uJitter * S;
  float flag = smoothstep(0.07, 0.0, y);                                  // skew at the top of the frame
  j += flag * flag * (vnoise(uTime * 1.7) + 0.3) * 10.0 * px * uJitter * S;
  float hs = smoothstep(0.972, 0.976, y);                                 // head-switching tear: the last lines slide sideways
  j += hs * (hash(vec2(floor(line / 2.0), frame)) - 0.35) * 70.0 * px;

  // tracking band: held by the user, or now and then on worn tape
  float wearGlitch = uWear * S * step(0.82, vnoise(uTime * 0.35 + 11.0));
  float track = clamp(uTrack + wearGlitch * 0.6, 0.0, 1.0);
  float bandY = fract(uTime * 0.17) * 1.4 - 0.2;
  float band = track * smoothstep(0.09, 0.0, abs(y - bandY));
  j += band * (hash(vec2(line, frame + 9.0)) - 0.3) * 40.0 * px;

  // rewind: noisy bars racing down the frame
  float rewBand = 0.0;
  if (uRew > 0.0) {
    for (int k = 0; k < 3; k++) {
      float by = fract(uTime * 1.3 + float(k) / 3.0);
      rewBand = max(rewBand, smoothstep(0.05, 0.0, abs(y - by)));
    }
    rewBand *= uRew;
    j += rewBand * (hash(vec2(line, frame + 4.0)) - 0.2) * 60.0 * px;
    j += uRew * 5.0 * px * sin(y * 40.0 + uTime * 30.0);
  }

  // pause: one still noise bar
  float pauseBand = uPause * smoothstep(0.03, 0.0, abs(y - 0.78));
  j += pauseBand * (hash(vec2(line, frame + 2.0)) - 0.5) * 30.0 * px;

  uv.x += j;

  // ---- signal bandwidth ----
  float L = uLumaBlur * S * px;
  float C = uChromaBlur * S * px;
  float shift = uChromaShift * S * px;

  // luma: narrow blur, plus a wide one for the edge-enhancement halo camcorders add
  float yN = 0.0;
  float yW = 0.0;
  for (int i = -2; i <= 2; i++) {
    float fi = float(i);
    float w = 3.0 - abs(fi);
    yN += w * toYiq(src(uv + vec2(fi * L * 0.5, 0.0))).x;
    yW += w * toYiq(src(uv + vec2(fi * 2.0 * px, 0.0))).x;   // fixed ~4 px radius: blur first, then unsharp-mask
  }
  yN /= 9.0;
  yW /= 9.0;
  float Y = yN + (yN - yW) * uSharp;

  // chroma: far lower bandwidth, and it lags to the right of the luma (the red/cyan ghost)
  vec2 iq = vec2(0.0);
  for (int i = -3; i <= 3; i++) {
    float fi = float(i);
    float w = 4.0 - abs(fi);
    iq += w * toYiq(src(uv + vec2(fi * C / 3.0 - shift, 0.0))).yz;
  }
  iq /= 16.0;

  float ang = (vnoise(y * 40.0 + uTime * 3.0) - 0.5) * 0.5 * uWear * S;  // chroma phase wander
  iq = mat2(cos(ang), sin(ang), -sin(ang), cos(ang)) * iq;
  iq *= uSat;
  float glitch = max(band, max(rewBand, pauseBand));
  iq *= 1.0 - 0.7 * glitch;

  vec3 col = toRgb(vec3(Y, iq));
  col += max(yW - 0.6, 0.0) * 1.1 * mix(vec3(1.0, 0.97, 0.92), vec3(1.0, 0.88, 0.72), uGrade); // highlights glow creamy and smear

  // ---- grade: washed contrast, warm brown shadows, cream highlights that never clip ----
  col = (col - 0.5) * uContrast + 0.5 + uBright;
  col *= uTint;
  if (uGrade > 0.5) {                                                      // off for the NATURAL look: the camera's own colours
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, col * vec3(1.05, 0.98, 0.9) + vec3(0.03, 0.02, 0.0), 0.6 * (1.0 - smoothstep(0.0, 0.55, lum)));
    col = min(col, 0.78 + (col - 0.78) * 0.4) * vec3(1.0, 0.98, 0.93);
    col = uLift * vec3(1.0, 0.92, 0.85) + col * (1.0 - uLift);
  }
  col = mix(col, vec3(0.06, 0.12, 0.78), uBlue);

  // ---- on-screen display, smeared and ghosted a little like everything else on the tape ----
  if (uOsdOn > 0.5) {
    vec2 ouv = vec2(uv.x, 1.0 - uv.y);
    vec4 o = texture2D(uOsd, ouv) * 0.55
           + texture2D(uOsd, ouv - vec2(px * 0.9, 0.0)) * 0.25
           + texture2D(uOsd, ouv - vec2(px * 4.0, 0.0)) * 0.15
           + texture2D(uOsd, ouv + vec2(px * 0.9, 0.0)) * 0.1;
    col = col * (1.0 - clamp(o.a, 0.0, 1.0)) + o.rgb;
  }

  // ---- noise ----
  vec2 g = vec2(floor(gl_FragCoord.x / 2.0), line);
  col += (hash(g + frame * 1.37) - 0.5) * 0.07 * uNoise * S * (1.4 - Y);   // grain lives in the shadows
  col += (vec3(hash(g + 3.1 + frame), hash(g + 5.7 + frame), hash(g + 8.3 + frame)) - 0.5) * 0.03 * uNoise * S;
  col *= 1.0 - 0.06 * mod(floor(y * uRes.y), 2.0);                         // faint scanlines

  // dropouts: a few short pale dashes, mostly down near the bottom where tapes wear (RareVision)
  float df = floor(uTime * 20.0);
  float lower = smoothstep(0.55, 0.95, y);
  float rate = 0.004 * (0.5 + uWear * S) * (0.35 + 3.0 * lower);
  if (hash(vec2(line, df * 1.7)) > 1.0 - rate) {
    float x0 = hash(vec2(line, df + 3.3));
    float len = 0.008 + 0.035 * hash(vec2(line, df + 8.1));
    float d = (uv.x - x0) / len;
    if (d > 0.0 && d < 1.0) col = mix(col, vec3(0.93, 0.92, 0.9), 0.75 * (1.0 - 0.6 * d));
  }

  // the bottom tear: a thin noisy strip with the odd pale streak
  col += (hash(g * 1.1 + frame) - 0.5) * 0.18 * hs;
  float seam = smoothstep(0.003, 0.0, abs(y - 0.974)) * step(0.55, hash(vec2(floor(uv.x * 40.0), frame)));
  float streak = step(0.95, hash(vec2(floor(uv.x * 30.0), line + frame))) * hs;
  col = mix(col, vec3(0.88), max(seam * 0.6, streak * 0.55));

  float snow = step(0.55, hash(g + frame * 3.3)) * step(0.4, hash(vec2(line, frame)));
  col = mix(col, vec3(snow), glitch * 0.6);

  col = mix(col, vec3(hash(g * 1.3 + frame * 5.1) * 0.9), uStatic);

  // ---- picture edges ----
  float left = 0.016 + 0.004 * hash(vec2(line, 1.0));
  float right = 0.988 - 0.003 * hash(vec2(line, 2.0));
  col *= step(left, uv.x) * step(uv.x, right);
  col *= 1.0 - 0.18 * pow(length((vUv - 0.5) * vec2(1.1, 0.9)), 2.5);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
