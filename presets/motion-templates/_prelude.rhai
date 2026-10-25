// ── VX-Bausteine ─────────────────────────────────────────────────────────────────────────
// Gemeinsam für die Film-Vorlagen (Werte aus der Motion-Spezifikation): Farben, Größen, Bewegungen.
// Größen in px einer 1080er-Fläche (u = 1 px bei 1080 p, wächst mit dem Format).
// Bewegungen bekommen ein Element, das um seinen eigenen Ursprung (0, 0) gebaut ist, und setzen
// es an (x, y) – so skaliert und dreht es um diesen Punkt.

fn vx_min(a, b) { if a < b { a } else { b } }
fn vx_max(a, b) { if a > b { a } else { b } }
fn vx_u(c) { vx_min(c.width, c.height) / 1080.0 }
/// Seitenrand: 110 px bei 16:9, mindestens die Sicherheitszone (90 px) im Hochformat.
fn vx_margin(c) { vx_max(90.0 * vx_u(c), 0.057 * c.width) }
fn vx_portrait(c) { c.height > c.width }

fn vx_yellow() { "#FFE14D" }
fn vx_ink() { "#0B0B0C" }
fn vx_blue() { "#3B82F6" }
fn vx_red() { "#FF3B30" }
fn vx_green() { "#22C55E" }
fn vx_grey() { "#A4A9B4" }
fn vx_light() { "#E8EAEE" }

/// 0 → 1 ab `start` über `dur` Sekunden mit Kurve `name` (GSAP-Namen).
fn vx_k(t, start, dur, name) { ease(name, progress(t, start, start + dur)) }
fn vx_soft(el, r) { if r > 0.3 { el.blur(r) } else { el } }

/// Zeitpunkte aus einem Text „0, 0.6, 1.2“; fehlende werden im Abstand `step` ergänzt.
fn vx_beats(s, n, start, step) {
    let out = [];
    let parts = s.split(",");
    for i in 0..n {
        let v = start + i * step;
        if i < parts.len() {
            let p = parts[i];
            p.trim();
            if p != "" {
                try { v = parse_float(p); } catch { }
            }
        }
        out.push(v);
    }
    out
}

/// Liste aus „A | B | C“ (leere Einträge fallen weg).
fn vx_items(s) {
    let out = [];
    for p in s.split("|") {
        p.trim();
        if p != "" { out.push(p); }
    }
    out
}

// ── Schrift ──
/// Schlagwort: Inter Black, eng, Versalien, mit weichem Schatten.
fn vx_big(s, size, u) { vx_shadowed(vx_big_plain(s, size), u) }
fn vx_big_plain(s, size) { text(s.to_upper()).size(size).weight(900).spacing(-0.045).line_height(0.92) }
/// Schatten der Großschrift. Bei Wort-/Buchstaben-Aufbau auf die ganze Gruppe legen, nicht je Teil –
/// ein Schatten je Buchstabe kostet ein Vielfaches.
fn vx_shadowed(el, u) { el.shadow(0, 10.0 * u, 22.0 * u, rgba(0, 0, 0, 0.45)) }
/// Schatten für kleinere Zeilen (Unterzeilen, Titel), ebenfalls einmal je Zeile.
fn vx_shadowed_small(el, u) { el.shadow(0, 4.0 * u, 12.0 * u, rgba(0, 0, 0, 0.5)) }
/// Kicker: klein, gesperrt, Versalien.
fn vx_kicker(s, size, color, u) {
    text(s.to_upper()).size(size).weight(900).spacing(0.14).color(color)
        .shadow(0, 3.0 * u, 9.0 * u, rgba(0, 0, 0, 0.55))
}
/// Schriftgröße, mit der ein Text höchstens `maxw` breit wird.
fn vx_fit(el, maxw) {
    let w = measure(el).w;
    if w > maxw { maxw / w } else { 1.0 }
}

// ── Flächen ──
/// Dunkle Karte: Fläche, Rand, großer weicher Schatten.
fn vx_card(x, y, w, h, u) {
    rect(x, y, w, h, 26.0 * u).fill(rgba(13, 14, 18, 0.86))
        .stroke(rgba(255, 255, 255, 0.10), 2.0 * u)
        .shadow(0, 28.0 * u, 35.0 * u, rgba(0, 0, 0, 0.45))
}
/// Pille um ein Wort, Mitte im Ursprung. `style`: "dark", "blue", "white", "red", "yellow".
fn vx_pill(label, size, style, u) {
    let t = text(label).size(size).weight(900).spacing(-0.02);
    let m = measure(t);
    let pw = m.w + 56.0 * size / 40.0 * u;
    let ph = m.h + 24.0 * size / 40.0 * u;
    let bg = rgba(14, 15, 19, 0.86);
    let fg = "white";
    if style == "blue" { bg = vx_blue(); }
    if style == "white" { bg = "white"; fg = vx_ink(); }
    if style == "red" { bg = vx_red(); }
    if style == "yellow" { bg = vx_yellow(); fg = vx_ink(); }
    let r = rect(-pw / 2.0, -ph / 2.0, pw, ph, ph / 2.0).fill(bg)
        .shadow(0, 18.0 * u, 25.0 * u, rgba(0, 0, 0, 0.4));
    if style == "dark" { r = r.stroke(rgba(255, 255, 255, 0.12), 2.0 * u); }
    group([r, t.color(fg).anchor(0.5, 0.5)])
}
fn vx_pill_size(label, size, u) {
    let m = measure(text(label).size(size).weight(900).spacing(-0.02));
    #{ w: m.w + 56.0 * size / 40.0 * u, h: m.h + 24.0 * size / 40.0 * u }
}
/// Lesbarkeits-Schleier hinter Text auf Kamera: weicher dunkler Fleck um den Textblock.
fn vx_scrim(cx, cy, w, h, u) {
    let rx = w / 2.0 + 260.0 * u;
    let ry = h / 2.0 + 260.0 * u;
    circle(0, 0, rx).fill(radial(0, 0, rx, [[0, rgba(0, 0, 0, 0.42)], [1, rgba(0, 0, 0, 0)]]))
        .scale(1.0, ry / rx).at(cx, cy)
}
/// Haken (54er-Quadrat), Ursprung oben links, zeichnet sich mit k = 0 → 1.
fn vx_check(color, side, k, u) {
    let s = side / 54.0;
    group([
        rect(0, 0, side, side, 15.0 * s).fill(color),
        path().move_to(15.0 * s, 28.0 * s).line_to(24.0 * s, 37.0 * s).line_to(40.0 * s, 18.0 * s)
            .no_fill().stroke("white", 6.0 * s).cap("round").join("round").trim(0, k),
    ])
}

// ── Bewegungen (Film-Vokabular) ──
fn vx_place(el, x, y, s, rot, alpha, dx, dy, blur) {
    vx_soft(group([el]).scale(s).rotate(rot).opacity(clamp(alpha, 0.0, 1.0)).at(x + dx, y + dy), blur)
}
/// blur_in: Deckkraft 0 → 1, Unschärfe 10 → 0, 0,16 s power4.out.
fn vx_blur_in(el, x, y, t, start, u) {
    let k = vx_k(t, start, 0.16, "power4.out");
    vx_place(el, x, y, 1.0, 0.0, k, 0.0, 0.0, 10.0 * u * (1.0 - k))
}
/// slam: groß und gedreht hereinknallen (Größe s0 → 1, Drehung rot → 0), 0,3 s power4.out.
fn vx_slam(el, x, y, t, start, s0, rot, u) {
    let k = vx_k(t, start, 0.30, "power4.out");
    vx_place(el, x, y, lerp(s0, 1.0, k), rot * (1.0 - k), k * 1.6, 0.0, 0.0, 12.0 * u * (1.0 - k))
}
/// pop_in: 0,6 → 1 mit Überschwingen, 0,38 s back.out(1.7).
fn vx_pop_in(el, x, y, t, start) {
    let k = vx_k(t, start, 0.38, "back.out(1.7)");
    vx_place(el, x, y, lerp(0.6, 1.0, k), 0.0, progress(t, start, start + 0.16), 0.0, 0.0, 0.0)
}
/// whip_in: von rechts (+140) herein, Unschärfe 18 → 0, 0,45 s expo.out.
fn vx_whip_in(el, x, y, t, start, u) {
    let k = vx_k(t, start, 0.45, "expo.out");
    vx_place(el, x, y, 1.0, 0.0, k * 1.4, 140.0 * u * (1.0 - k), 0.0, 18.0 * u * (1.0 - k))
}
/// Hinaus nach links in den letzten 0,26 s des Clips (`dist` = 90, große Titel 160).
fn vx_out(el, c, dist, u) {
    let k = vx_k(c.t, c.duration - 0.26, 0.24, "power3.in");
    if k <= 0.0 { return el; }
    vx_place(el, 0.0, 0.0, 1.0, 0.0, 1.0 - k, -dist * u * k, 0.0, 14.0 * u * k)
}
/// Buchstaben-Aufbau: jeder Buchstabe von unten (+dy), Unschärfe 12 → 0, versetzt um `step`.
/// Text links oben im Ursprung (anchor 0, 0); `make` = Funktionszeiger, der den Text formt.
fn vx_letters(s, make, t, start, step, dy, u) {
    let out = [];
    let n = s.len();
    for i in 0..n {
        let ch = s.sub_string(i, 1);
        if ch == " " { continue; }
        let x = if i == 0 { 0.0 } else { measure(make.call(s.sub_string(0, i))).w };
        let k = vx_k(t, start + i * step, 0.3, "expo.out");
        if k <= 0.0 { continue; }
        out.push(vx_place(make.call(ch).anchor(0, 0), x, 0.0, 1.0, 0.0, k * 1.5, 0.0, dy * (1.0 - k), 12.0 * u * (1.0 - k)));
    }
    group(out)
}
/// Wort für Wort mit blur_in (Abstand 0,07 s), Text links oben im Ursprung.
fn vx_words(s, make, t, start, u) {
    let out = [];
    let words = s.split(" ");
    let x = 0.0;
    let space = measure(make.call("a a")).w - measure(make.call("aa")).w;
    for i in 0..words.len() {
        let w = words[i];
        out.push(vx_blur_in(make.call(w).anchor(0, 0), x, 0.0, t, start + i * 0.07, u));
        x += measure(make.call(w)).w + space;
    }
    group(out)
}
/// Wort im Marker: Balken wächst ab `start` von links (0,32 s expo.out), die Buchstaben schieben sich
/// von unten hinein. (x, y) = linke obere Ecke des Worts, `size` = Schriftgröße; Höhe = vx_marker_h.
fn vx_marker_word(word, x, y, size, t, start, color, u) {
    let pad = 0.16 * size;
    let make = |s| text(s).size(size).weight(900).spacing(-0.045).line_height(0.92).color(vx_ink());
    let w = measure(make.call(word)).w + 2.0 * pad;
    let h = vx_marker_h(size);
    let k = vx_k(t, start, 0.32, "expo.out");
    if k <= 0.0 { return group([]); }
    // Versalien liegen bei Zeilenhöhe 0,92 zwischen etwa 0,23 und 0,87 der Schriftgröße.
    let top = y + 0.06 * size;
    let letters = vx_letters(word, make, t, start + 0.06, 0.03, size, u);
    group([
        rect(x - pad, top, w * k, h, 0.06 * size).fill(color),
        group([letters.at(x, y)]).mask(rect(x - pad, top, w, h)),
    ])
}
fn vx_marker_h(size) { 0.96 * size }
// ── Ende VX-Bausteine ────────────────────────────────────────────────────────────────────
