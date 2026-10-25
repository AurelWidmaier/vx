// Info-Chips: Kicker und eine Reihe dunkler Chips unten links, die im Takt hereinpoppen (umbrechen,
// wenn die Breite nicht reicht).
fn params() {
    [
        #{ name: "kicker", type: "text", value: "Claudes erster Versuch", label: "Kicker" },
        #{ name: "items", type: "text", value: "4 Momente | 0,75× Zeitlupe | weiche Blenden | Titel & Grafiken", label: "Chips (mit | trennen)" },
        #{ name: "start", type: "number", value: 0.2, min: 0, max: 20, step: 0.05, label: "Erster Chip ab (s)" },
        #{ name: "step", type: "number", value: 0.35, min: 0.05, max: 3, step: 0.05, label: "Takt (s)" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let x = if vx_portrait(c) { vx_margin(c) } else { 60.0 * u };
    let maxw = c.width - 2.0 * x;
    let items = vx_items(c.p.items);
    let size = 30.0 * u;
    let gap = 14.0 * u;
    let ch = vx_pill_size("Ag", size, u).h;
    // Chips auf Zeilen verteilen.
    let pos = [];
    let cx = 0.0;
    let row = 0;
    for it in items {
        let w = vx_min(vx_pill_size(it, size, u).w, maxw);
        if cx > 0.0 && cx + w > maxw { row += 1; cx = 0.0; }
        pos.push(#{ x: cx + w / 2.0, row: row });
        cx += w + gap;
    }
    let rows = row + 1;
    let ks = 28.0 * u;
    let kick_h = if c.p.kicker != "" { ks * 1.2 + 16.0 * u } else { 0.0 };
    let bottom = if vx_portrait(c) { c.height - 400.0 * u } else { c.height - 150.0 * u };
    let top = bottom - kick_h - rows * ch - (rows - 1) * gap;
    let out = [];
    if c.p.kicker != "" {
        out.push(vx_blur_in(vx_kicker(c.p.kicker, ks, vx_yellow(), u).anchor(0, 0), x, top, t, vx_max(0.0, c.p.start - 0.15), u));
    }
    for i in 0..items.len() {
        let p = pos[i];
        out.push(vx_pop_in(vx_pill(items[i], size, "dark", u), x + p.x, top + kick_h + p.row * (ch + gap) + ch / 2.0, t, c.p.start + i * c.p.step));
    }
    vx_out(group(out), c, 90.0, u)
}

fn sfx(c) {
    let out = [];
    for i in 0..vx_items(c.p.items).len() {
        out.push(#{ at: c.p.start + i * c.p.step, sound: "pop", gain: -4.4 });
    }
    out
}
