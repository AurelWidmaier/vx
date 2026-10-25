// Zoom auf eine Bildregion (Bildschirmaufnahmen, Details) – eigener Effekt (VX Studio).
// Vertrag: shaders/effect.wgsl. Läuft auf dem Quellbild vor dem Zusammensetzen: der Kasten des
// Clips bleibt, nur sein Inhalt wird vergrößert. Fenster wird an den Bildrand geklemmt, damit nie
// eine Fläche ohne Bild entsteht. Optional ein Hervorhebungsrahmen um eine Region, der sich über
// `frameProgress` zeichnet (Strich bleibt bei jedem Zoom gleich stark).

// Anzeigerichtung wie bei den fx-Effekten: gerechnet wird in Anzeige-Koordinaten (Handyvideos).
fn turned() -> bool {
  return (info.w > 45.0 && info.w < 135.0) || (info.w >= 225.0 && info.w < 315.0);
}

fn dsize() -> vec2f {
  return select(info.xy, info.yx, turned());
}

fn duv(pos: vec4f) -> vec2f {
  let u = uv_of(pos);
  if (info.w > 45.0 && info.w < 135.0) {
    return vec2f(1.0 - u.y, u.x);
  }
  if (info.w >= 135.0 && info.w < 225.0) {
    return 1.0 - u;
  }
  if (info.w >= 225.0 && info.w < 315.0) {
    return vec2f(u.y, 1.0 - u.x);
  }
  return u;
}

fn fx_sample(d: vec2f) -> vec4f {
  var u = d;
  if (info.w > 45.0 && info.w < 135.0) {
    u = vec2f(d.y, 1.0 - d.x);
  } else if (info.w >= 135.0 && info.w < 225.0) {
    u = 1.0 - d;
  } else if (info.w >= 225.0 && info.w < 315.0) {
    u = vec2f(1.0 - d.y, d.x);
  }
  return textureSampleLevel(src, samp, u, 0.0);
}

const SCALE = 0u;
const CENTER = 1u;
const PROGRESS = 3u;
const FRAME_MIN = 4u;
const FRAME_MAX = 6u;
const FRAME_COLOR = 8u;
const FRAME_WIDTH = 12u;
const FRAME_RADIUS = 13u;

fn round_box(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let s = max(param(SCALE), 1.0);
  // Fenstermitte so geklemmt, dass das Fenster (Größe 1/s) im Bild bleibt.
  let c = clamp(
    vec2f(param(CENTER), param(CENTER + 1u)),
    vec2f(0.5 / s),
    vec2f(1.0 - 0.5 / s),
  );
  let d = duv(pos);
  var col = fx_sample(c + (d - 0.5) / s);

  let progress = clamp(param(PROGRESS), 0.0, 1.0);
  if (progress <= 0.0) {
    return col;
  }
  // Rahmen: Region (Anzeige-Koordinaten der Quelle) → Lage nach dem Zoom, in Bildpunkten.
  let size = dsize();
  let m0 = (vec2f(param(FRAME_MIN), param(FRAME_MIN + 1u)) - c) * s + 0.5;
  let m1 = (vec2f(param(FRAME_MAX), param(FRAME_MAX + 1u)) - c) * s + 0.5;
  let center = (m0 + m1) * 0.5 * size;
  let half = abs(m1 - m0) * 0.5 * size;
  let p = d * size - center;
  let w = max(param(FRAME_WIDTH) * size.y, 1.0);
  let r = min(param(FRAME_RADIUS) * size.y, min(half.x, half.y));
  let dist = abs(round_box(p, half, r)) - w * 0.5;
  var cover = clamp(0.5 - dist, 0.0, 1.0);
  // Zeichnen im Uhrzeigersinn ab oben Mitte: Anteil des Umlaufs über den Winkel zur Mitte.
  let angle = atan2(p.x / max(half.x, 1.0), -p.y / max(half.y, 1.0));
  let along = fract(angle / 6.2831853 + 1.0);
  cover = cover * select(0.0, 1.0, along <= progress || progress >= 1.0);
  let fc = vec4f(
    param(FRAME_COLOR),
    param(FRAME_COLOR + 1u),
    param(FRAME_COLOR + 2u),
    param(FRAME_COLOR + 3u),
  );
  let k = cover * fc.a;
  return vec4f(mix(col.rgb, rec709_to_linear(fc.rgb), k), max(col.a, k));
}
