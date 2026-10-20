// Masken eines Clips: ALLE Masken in einem Pass, damit sich „Hinzufügen“ (Vereinigung) rechnen lässt –
// nacheinander geschnitten wäre das Alpha der ersten Maske schon weg. Gepackt in
// `vx_core::effects::pack_masks`: fx[0] = Anzahl, fx[1] = Art (0 = Clip ausschneiden,
// 1 = Farbkorrektur begrenzen), ab Wert 4 je Maske `MASK_STRIDE` Werte in
// Manifest-Reihenfolge (Form, Kombination, Umkehren, Position xy, Drehen, Größe wh, Weiche Kante, Ecken,
// Ziel), Wert 11 = Stelle des Stift-Polygons (siehe `pack_masks`).
//
// Geometrie in Anzeigerichtung der Ebene (nach der Quell-Drehung `info.w`, vor Spiegeln/Zuschneiden):
// Position = Versatz der Mitte in Anteilen von Breite/Höhe (y nach unten), Größe in Anteilen von
// Breite/Höhe, Drehen in Grad im Uhrzeigersinn. So bleibt die Maske am Bildinhalt und sieht in der
// kleinen Vorschau, im Proxy und im Export gleich aus.

const MASK_STRIDE = 12u;
const MASK_FIRST = 4u;
const MAX_MASKS = 8u;

/// Texel-Koordinate (gespeicherte Ausrichtung) → Anzeige-Koordinate, beide 0..1.
fn display_uv(uv: vec2f, rot: f32) -> vec2f {
  if (rot > 45.0 && rot < 135.0) {
    return vec2f(1.0 - uv.y, uv.x);
  }
  if (rot >= 135.0 && rot < 225.0) {
    return vec2f(1.0 - uv.x, 1.0 - uv.y);
  }
  if (rot >= 225.0 && rot < 315.0) {
    return vec2f(uv.y, 1.0 - uv.x);
  }
  return uv;
}

/// Stift: Abstand zum Polygon (Ecken im Maskenrahmen ±1, ab Wert `at`: Anzahl, dann x, y …),
/// Vorzeichen über die Gerade-Ungerade-Regel (innen negativ). Nach Quilez' `sdPolygon`.
fn pen_distance(q: vec2f, half: vec2f, at: u32) -> f32 {
  if (at == 0u) {
    return 1e9;
  }
  let n = u32(param(at));
  if (n < 3u) {
    return 1e9;
  }
  var prev = vec2f(param(at + 2u * n - 1u), param(at + 2u * n)) * half;
  var d = 1e18;
  var s = 1.0;
  for (var i = 0u; i < n; i++) {
    let v = vec2f(param(at + 1u + 2u * i), param(at + 2u + 2u * i)) * half;
    let e = prev - v;
    let w = q - v;
    let b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-12), 0.0, 1.0);
    d = min(d, dot(b, b));
    let c = vec3<bool>((q.y >= v.y), (q.y < prev.y), (e.x * w.y > e.y * w.x));
    if (all(c) || !any(c)) {
      s = -s;
    }
    prev = v;
  }
  return s * sqrt(d);
}

/// Vorzeichenbehafteter Abstand (Bildpunkte, innen negativ) zur Form im eigenen Koordinatensystem.
fn mask_distance(shape: u32, q: vec2f, half: vec2f, roundness: f32, polygon: u32) -> f32 {
  if (shape == 4u) {
    return pen_distance(q, half, polygon);
  }
  if (shape == 0u) {
    // Teilen: Halbebene oberhalb der Linie
    return q.y;
  }
  if (shape == 1u) {
    // Filmstreifen: waagerechtes Band der Höhe `size.h`
    return abs(q.y) - half.y;
  }
  if (shape == 2u) {
    // Ellipse (Näherung nach Quilez, genau genug für weiche Kanten)
    let r = max(half, vec2f(1e-3));
    let k0 = length(q / r);
    let k1 = length(q / (r * r));
    return select(-min(r.x, r.y), k0 * (k0 - 1.0) / k1, k1 > 1e-6);
  }
  // Rechteck mit abgerundeten Ecken (Radius = Anteil der halben kürzeren Seite)
  let rad = clamp(roundness, 0.0, 1.0) * min(half.x, half.y);
  let d = abs(q) - half + vec2f(rad);
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0) - rad;
}

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let base = textureSampleLevel(src, samp, uv_of(pos), 0.0);
  let rot = info.w;
  let turned = (rot > 45.0 && rot < 135.0) || (rot >= 225.0 && rot < 315.0);
  let dims = select(info.xy, info.yx, turned);
  let p = (display_uv(uv_of(pos), rot) - vec2f(0.5)) * dims;
  let count = min(u32(param(0u)), MAX_MASKS);
  // Kante mindestens einen Bildpunkt breit (Kantenglättung), sonst `feather` × halbe kürzere Seite.
  let px = 1.0;
  var m = 1.0;
  for (var i = 0u; i < count; i++) {
    let o = MASK_FIRST + i * MASK_STRIDE;
    let shape = u32(param(o));
    let mode = u32(param(o + 1u));
    let invert = param(o + 2u) > 0.5;
    let c = vec2f(param(o + 3u), param(o + 4u)) * dims;
    let a = radians(param(o + 5u));
    let half = vec2f(param(o + 6u), param(o + 7u)) * dims * 0.5;
    let feather = max(param(o + 8u) * 0.5 * min(dims.x, dims.y), px);
    let d0 = p - c;
    // Drehung im Uhrzeigersinn (y nach unten) zurückrechnen
    let q = vec2f(cos(a) * d0.x + sin(a) * d0.y, -sin(a) * d0.x + cos(a) * d0.y);
    let d = mask_distance(shape, q, half, param(o + 9u), u32(param(o + 11u)));
    var cover = 1.0 - smoothstep(-0.5 * feather, 0.5 * feather, d);
    if (invert) {
      cover = 1.0 - cover;
    }
    if (i == 0u) {
      m = cover;
    } else if (mode == 1u) {
      m = m * (1.0 - cover);
    } else if (mode == 2u) {
      m = min(m, cover);
    } else {
      m = max(m, cover);
    }
  }
  // Maske der Farbkorrektur: außerhalb bleibt das Bild vor der Korrektur (`orig` = gemerktes Bild).
  if (param(1u) > 0.5) {
    let before = textureSampleLevel(orig, samp, uv_of(pos), 0.0);
    return mix(before, base, m);
  }
  return vec4f(base.rgb, base.a * m);
}
