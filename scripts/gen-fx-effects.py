# Erzeugt effects/fx.*/manifest.json + WGSL (eigene Bildeffekte, F1). Aufruf: python scripts/gen-fx-effects.py
import json
import re
import os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "effects")


def num(name, de, en, default, lo=0.0, hi=1.0, step=0.01, scale=100, unit=None):
    p = {
        "name": name,
        "label": {"de": de, "en": en},
        "type": "number",
        "default": default,
        "min": lo,
        "max": hi,
        "step": step,
        "control": "slider",
        "keyframable": True,
    }
    if scale != 1:
        p["displayScale"] = scale
    if unit:
        p["unit"] = unit
    return p


def options(name, de, en, values):
    return {
        "name": name,
        "label": {"de": de, "en": en},
        "type": "text",
        "default": values[0][0],
        "options": [{"value": v, "label": {"de": d, "en": e}} for v, d, e in values],
        "keyframable": False,
    }


def color(name, de, en, default):
    return {
        "name": name,
        "label": {"de": de, "en": en},
        "type": "color",
        "default": default,
        "keyframable": True,
    }


AMOUNT = lambda d=0.5: num("amount", "Stärke", "Amount", d)
SPEED = lambda d, hi=30.0: num("speed", "Tempo", "Speed", d, 0.1, hi, 0.1, 1, "/s")

FX = []


def fx(id, de, en, category, params, wgsl, passes=None):
    FX.append((id, de, en, category, params, wgsl, passes or ["fs_effect"]))


HEAD = """// {title} – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
"""

# Gemeinsamer Vorspann (in jede Datei geschrieben, damit jeder Shader für sich lesbar bleibt).
PRELUDE = """
// Anzeigerichtung: Clip-Effekte sehen das Quellbild vor der Drehung (`info.w`, Grad im
// Uhrzeigersinn). Gerechnet wird in Anzeige-Koordinaten, damit „waagerecht“ auch bei gedrehten
// Handyvideos waagerecht ist. Effekt-Clips haben Drehung 0.
fn turned() -> bool {
  return (info.w > 45.0 && info.w < 135.0) || (info.w >= 225.0 && info.w < 315.0);
}

/// Bildgröße in Anzeigerichtung (Bildpunkte).
fn dsize() -> vec2f {
  return select(info.xy, info.yx, turned());
}

/// Anteil der Bildhöhe (Anzeigerichtung) in Bildpunkten.
fn dheight_px(fraction: f32) -> f32 {
  return fraction * dsize().y;
}

/// Anzeige-Koordinate (0..1) dieses Bildpunkts.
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

/// Bild an einer Anzeige-Koordinate abtasten.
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
"""


def to_display(id, wgsl):
    """Shader-Text auf Anzeige-Koordinaten umstellen (siehe PRELUDE)."""
    wgsl = wgsl.replace("height_px(", "dheight_px(")
    if id == "fx.blur":
        # Trennbarer Weichzeichner: die Richtung im Texturraum ist gleichwertig.
        return wgsl
    wgsl = re.sub(r"textureSampleLevel\(src, samp, (.+?), 0\.0\)", r"fx_sample(\1)", wgsl)
    wgsl = wgsl.replace("pos.xy", "(duv(pos) * dsize())")
    wgsl = wgsl.replace("uv_of(pos)", "duv(pos)")
    wgsl = wgsl.replace("info.x / info.y", "dsize().x / dsize().y")
    wgsl = wgsl.replace("info.xy", "dsize()")
    wgsl = wgsl.replace("* info.x /", "* dsize().x /")
    return wgsl


fx("fx.blur", "Weichzeichnen", "Blur", "basic", [num("radius", "Radius", "Radius", 0.3)], """
const RADIUS = 0u;

// Gauß mit 13 Abtastungen je Richtung, Radius bis 4 % der Bildhöhe.
fn gauss(pos: vec4f, dir: vec2f) -> vec4f {
  let uv = uv_of(pos);
  let step = dir * (height_px(param(RADIUS) * 0.04) / 6.0) / info.xy;
  let w = array<f32, 7>(0.1356, 0.1284, 0.1091, 0.0832, 0.0569, 0.0350, 0.0193);
  var c = textureSampleLevel(src, samp, uv, 0.0) * w[0];
  for (var i = 1; i < 7; i++) {
    let o = step * f32(i);
    c += (textureSampleLevel(src, samp, uv + o, 0.0) + textureSampleLevel(src, samp, uv - o, 0.0)) * w[i];
  }
  return c / 0.9994;
}

@fragment fn fs_blur_h(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return gauss(pos, vec2f(1.0, 0.0));
}

@fragment fn fs_blur_v(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return gauss(pos, vec2f(0.0, 1.0));
}
""", ["fs_blur_h", "fs_blur_v"])

fx("fx.rgbsplit", "Farbversatz", "RGB split", "distort", [
    AMOUNT(0.4),
    num("angle", "Winkel", "Angle", 0.0, -180.0, 180.0, 1.0, 1, "°"),
], """
const AMOUNT = 0u;
const ANGLE = 1u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
  let a = radians(param(ANGLE));
  // Versatz bis 1,5 % der Bildhöhe
  let d = vec2f(cos(a), sin(a)) * height_px(param(AMOUNT) * 0.015) / info.xy;
  let g = textureSampleLevel(src, samp, uv, 0.0);
  let r = textureSampleLevel(src, samp, uv + d, 0.0).r;
  let b = textureSampleLevel(src, samp, uv - d, 0.0).b;
  return vec4f(r, g.g, b, g.a);
}
""")

fx("fx.glitch", "Glitch", "Glitch", "distort", [AMOUNT(0.6), SPEED(8.0)], """
const AMOUNT = 0u;
const SPEED = 1u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
  let k = param(AMOUNT);
  // Neues Störbild `SPEED`-mal pro Sekunde.
  let seed = u32(floor(max(info.z, 0.0) * param(SPEED)));
  // Feine Streifen (24) und grobe Blöcke (6) springen waagerecht.
  let row = floor(uv.y * 24.0);
  let hit = hash_cell(vec2f(row, 0.0), seed) < k * 0.5;
  var shift = 0.0;
  if (hit) {
    shift = (hash_cell(vec2f(row, 1.0), seed) - 0.5) * 0.15 * k;
  }
  let block = floor(uv.y * 6.0);
  if (hash_cell(vec2f(block, 2.0), seed) < k * 0.25) {
    shift += (hash_cell(vec2f(block, 3.0), seed) - 0.5) * 0.3 * k;
  }
  let suv = vec2f(fract(uv.x + shift), uv.y);
  var split = 0.003 * k;
  if (hit) {
    split = 0.012 * k;
  }
  let g = textureSampleLevel(src, samp, suv, 0.0);
  let r = textureSampleLevel(src, samp, vec2f(fract(suv.x + split), suv.y), 0.0).r;
  let b = textureSampleLevel(src, samp, vec2f(fract(suv.x - split), suv.y), 0.0).b;
  return vec4f(r, g.g, b, g.a);
}
""")

fx("fx.vhs", "VHS", "VHS", "retro", [AMOUNT(0.7)], """
const AMOUNT = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
  let k = param(AMOUNT);
  let t = max(info.z, 0.0);
  let seed = u32(floor(t * 30.0));
  // 480 Bildzeilen wie ein Band: jede Zeile wackelt leicht, ein Störband wandert nach unten.
  let line = floor(uv.y * 480.0);
  let wobble = (hash_cell(vec2f(line, 0.0), seed) - 0.5) * 0.002 * k;
  let band = 1.0 - smoothstep(0.0, 0.03, abs(uv.y - fract(t * 0.15)));
  let x = uv.x + wobble + band * 0.01 * k;
  let c0 = textureSampleLevel(src, samp, vec2f(x, uv.y), 0.0);
  // Farbe verschmiert und leicht nach rechts versetzt (Farbträger mit wenig Bandbreite).
  var chroma = vec3f(0.0);
  for (var i = 0; i < 5; i++) {
    let o = (f32(i) - 2.0) * 0.003 * k - 0.004 * k;
    chroma += textureSampleLevel(src, samp, vec2f(x + o, uv.y), 0.0).rgb;
  }
  chroma /= 5.0;
  let y = luma(c0.rgb);
  var c = vec3f(y) + (chroma - vec3f(luma(chroma))) * (1.0 - 0.3 * k);
  // Zeilenstruktur, Rauschen, wärmer und flauer.
  let s = abs(fract(uv.y * 270.0) - 0.5) * 2.0;
  c *= 1.0 - 0.18 * k * s;
  // Krummer Maßstab: Zellgrenzen fallen nie genau auf Bildpunkt-Mitten (sonst entscheidet Rundung).
  c += vec3f((hash_cell(vec2f(floor(uv.x * 397.3), line), seed) - 0.5) * 0.06 * k);
  c = mix(c, c * vec3f(1.05, 1.0, 0.9) + vec3f(0.015), k);
  return vec4f(max(c, vec3f(0.0)), c0.a);
}
""")

fx("fx.oldfilm", "Alter Film", "Old film", "retro", [
    num("sepia", "Sepia", "Sepia", 0.8),
    num("grain", "Körnung", "Grain", 0.5),
    num("flicker", "Flackern", "Flicker", 0.5),
    num("scratches", "Kratzer", "Scratches", 0.5),
    num("vignette", "Vignette", "Vignette", 0.5),
], """
const SEPIA = 0u;
const GRAIN = 1u;
const FLICKER = 2u;
const SCRATCHES = 3u;
const VIGNETTE = 4u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
  let base = textureSampleLevel(src, samp, uv, 0.0);
  // 24 Bilder pro Sekunde wie Film
  let frame = u32(floor(max(info.z, 0.0) * 24.0));
  let y = luma(base.rgb);
  var c = mix(base.rgb, vec3f(y) * vec3f(1.07, 0.9, 0.68), param(SEPIA));
  c *= 1.0 + (hash_cell(vec2f(0.0, 0.0), frame) - 0.5) * 0.3 * param(FLICKER);
  let cell = floor(uv * vec2f(info.x / info.y, 1.0) * 500.0);
  c += vec3f((hash_cell(cell, frame) - 0.5) * 0.25 * param(GRAIN) * (0.3 + y));
  // Bis zu drei senkrechte Kratzer, je zwei Bilder lang
  for (var i = 0; i < 3; i++) {
    let s = frame / 2u;
    if (hash_cell(vec2f(f32(i), 5.0), s) < param(SCRATCHES) * 0.6) {
      let x = hash_cell(vec2f(f32(i), 6.0), s);
      let d = abs(uv.x - x) * info.x / height_px(0.0015);
      c = mix(c, vec3f(0.9), (1.0 - smoothstep(0.0, 1.0, d)) * 0.6);
    }
  }
  let p = (uv - 0.5) * vec2f(info.x / info.y, 1.0);
  c *= 1.0 - param(VIGNETTE) * smoothstep(0.4, 0.95, length(p));
  return vec4f(max(c, vec3f(0.0)), base.a);
}
""")

SMOOTH_NOISE = """
// Weiches Zufallssignal −0,5…0,5 über die Zeit (Stützstellen per Ganzzahl-Hash).
fn wander(t: f32, k: f32) -> f32 {
  let i = floor(t);
  let f = fract(t);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(hash_cell(vec2f(i, k), 7u), hash_cell(vec2f(i + 1.0, k), 7u), u) - 0.5;
}
"""

fx("fx.shake", "Wackeln", "Shake", "motion", [AMOUNT(0.5), SPEED(8.0, 20.0)], """
const AMOUNT = 0u;
const SPEED = 1u;
""" + SMOOTH_NOISE + """
@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let k = param(AMOUNT);
  let t = max(info.z, 0.0) * param(SPEED);
  let aspect = info.x / info.y;
  // In Höhen-Einheiten rechnen, damit Drehen nicht verzerrt; leicht vergrößern, damit kein Rand sichtbar wird.
  var p = (uv_of(pos) - 0.5) * vec2f(aspect, 1.0);
  let zoom = 1.0 + 0.1 * k;
  let a = wander(t, 2.0) * 0.06 * k;
  p = mat2x2f(cos(a), sin(a), -sin(a), cos(a)) * (p / zoom);
  p += vec2f(wander(t, 0.0), wander(t, 1.0)) * 0.08 * k;
  return textureSampleLevel(src, samp, p / vec2f(aspect, 1.0) + 0.5, 0.0);
}
""")

fx("fx.zoompulse", "Zoom-Puls", "Zoom pulse", "motion", [AMOUNT(0.5), SPEED(2.0, 8.0)], """
const AMOUNT = 0u;
const SPEED = 1u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Je Takt ein Stoß, der schnell abklingt (wie auf den Beat).
  let phase = fract(max(info.z, 0.0) * param(SPEED));
  let scale = 1.0 + param(AMOUNT) * 0.25 * exp(-phase * 6.0);
  return textureSampleLevel(src, samp, (uv_of(pos) - 0.5) / scale + 0.5, 0.0);
}
""")

fx("fx.pixelate", "Verpixeln", "Pixelate", "distort", [num("size", "Größe", "Size", 0.3)], """
const SIZE = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Zellen bis 10 % der Bildhöhe, von der Bildmitte aus ausgerichtet.
  let cell = max(1.0, height_px(0.005 + param(SIZE) * 0.095));
  let center = info.xy * 0.5;
  let p = (floor((pos.xy - center) / cell) + 0.5) * cell + center;
  return textureSampleLevel(src, samp, p / info.xy, 0.0);
}
""")

fx("fx.mirror", "Spiegeln", "Mirror", "distort", [
    options("mode", "Art", "Mode", [
        ("left", "Links → rechts", "Left → right"),
        ("top", "Oben → unten", "Top → bottom"),
        ("quad", "Vier Viertel", "Four quarters"),
    ]),
], """
const MODE = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var uv = uv_of(pos);
  let mode = u32(param(MODE) + 0.5);
  if (mode != 1u) {
    uv.x = 0.5 - abs(uv.x - 0.5);
  }
  if (mode != 0u) {
    uv.y = 0.5 - abs(uv.y - 0.5);
  }
  return textureSampleLevel(src, samp, uv, 0.0);
}
""")

fx("fx.kaleido", "Kaleidoskop", "Kaleidoscope", "distort", [
    num("segments", "Segmente", "Segments", 6.0, 2.0, 16.0, 1.0, 1),
    num("rotation", "Drehen", "Rotation", 0.0, -180.0, 180.0, 1.0, 1, "°"),
], """
const SEGMENTS = 0u;
const ROTATION = 1u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let aspect = info.x / info.y;
  let p = (uv_of(pos) - 0.5) * vec2f(aspect, 1.0);
  let seg = 6.2831853 / max(2.0, round(param(SEGMENTS)));
  var a = atan2(p.y, p.x) + radians(param(ROTATION));
  a = a - seg * floor(a / seg);
  a = abs(a - seg * 0.5);
  let q = length(p) * vec2f(cos(a), sin(a));
  // Außerhalb gespiegelt fortsetzen (kein Rand).
  let uv = q / vec2f(aspect, 1.0) + 0.5;
  let m = uv - 2.0 * floor(uv * 0.5);
  return textureSampleLevel(src, samp, 1.0 - abs(1.0 - m), 0.0);
}
""")

fx("fx.flash", "Blitz", "Flash", "light", [num("amount", "Stärke", "Amount", 0.8), SPEED(2.0, 12.0)], """
const AMOUNT = 0u;
const SPEED = 1u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = textureSampleLevel(src, samp, uv_of(pos), 0.0);
  let phase = fract(max(info.z, 0.0) * param(SPEED));
  let f = param(AMOUNT) * exp(-phase * 8.0);
  return vec4f(mix(c.rgb, vec3f(1.0), f), c.a);
}
""")

fx("fx.halftone", "Raster", "Halftone", "retro", [num("size", "Größe", "Size", 0.3)], """
const SIZE = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Farbige Punkte, Fläche nach Helligkeit, Raster bis 3,4 % der Bildhöhe.
  let cell = max(3.0, height_px(0.004 + param(SIZE) * 0.03));
  let center = info.xy * 0.5;
  let id = floor((pos.xy - center) / cell);
  let mid = (id + 0.5) * cell + center;
  let c = textureSampleLevel(src, samp, mid / info.xy, 0.0);
  let r = 0.7071 * sqrt(clamp(luma(c.rgb), 0.0, 1.0));
  let d = length(pos.xy - mid) / cell;
  let aa = 1.0 / cell;
  let m = 1.0 - smoothstep(r - aa, r + aa, d);
  return vec4f(c.rgb / max(0.05, r * r * 3.1416) * m * 0.5 + c.rgb * 0.15, c.a);
}
""")

fx("fx.lightleak", "Lichteinfall", "Light leak", "light", [
    AMOUNT(0.6),
    SPEED(0.4, 3.0),
    color("color", "Farbe", "Color", [1.0, 0.55, 0.2, 1.0]),
], """
const AMOUNT = 0u;
const SPEED = 1u;
const COLOR = 2u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let base = textureSampleLevel(src, samp, uv_of(pos), 0.0);
  let aspect = info.x / info.y;
  let p = uv_of(pos) * vec2f(aspect, 1.0);
  let t = max(info.z, 0.0) * param(SPEED);
  // Zwei weiche Lichtflecken wandern über den Rand.
  let c1 = vec2f(aspect * (0.15 + 0.25 * sin(t * 1.3)), 0.2 + 0.3 * cos(t));
  let c2 = vec2f(aspect * (0.9 + 0.2 * cos(t * 0.7)), 0.75 + 0.25 * sin(t * 1.1));
  let g = exp(-dot(p - c1, p - c1) * 4.0) + 0.6 * exp(-dot(p - c2, p - c2) * 6.0);
  let tint = rec709_to_linear(vec3f(param(COLOR), param(COLOR + 1u), param(COLOR + 2u)));
  let leak = clamp(tint * g * param(AMOUNT) * 1.5, vec3f(0.0), vec3f(1.0));
  // „Negativ multiplizieren“: hellt auf, ohne auszubrennen.
  return vec4f(1.0 - (1.0 - clamp(base.rgb, vec3f(0.0), vec3f(1.0))) * (1.0 - leak), base.a);
}
""")

fx("fx.radialblur", "Zoom-Unschärfe", "Zoom blur", "motion", [AMOUNT(0.4)], """
const AMOUNT = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
  let d = (uv - 0.5) * param(AMOUNT) * 0.15;
  var c = vec4f(0.0);
  for (var i = 0; i < 16; i++) {
    c += textureSampleLevel(src, samp, uv - d * (f32(i) / 15.0), 0.0);
  }
  return c / 16.0;
}
""")

for order, (id, de, en, cat, params, wgsl, passes) in enumerate(FX):
    d = os.path.join(ROOT, id)
    os.makedirs(d, exist_ok=True)
    name = id.split(".")[1] + ".wgsl"
    manifest = {
        "id": id,
        "version": 1,
        "kind": "video-effect",
        "label": {"de": de, "en": en},
        "shader": name,
        "passes": passes,
        "order": 100,
        "category": cat,
        "defaultsActive": True,
        "params": params,
    }
    open(os.path.join(d, "manifest.json"), "w", encoding="utf-8", newline="\n").write(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    )
    open(os.path.join(d, name), "w", encoding="utf-8", newline="\n").write(
        HEAD.format(title=de) + PRELUDE + "\n" + to_display(id, wgsl.lstrip("\n"))
    )
print(len(FX), "Effekte")

# Gleiche Formatierung wie der Rest des Repos (sonst meldet `npm run check` Abweichungen).
import subprocess  # noqa: E402

subprocess.run("npx prettier --write effects/fx.*/manifest.json", shell=True, cwd=os.path.join(ROOT, ".."), check=True)
