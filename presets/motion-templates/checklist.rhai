// Checkliste: dunkle Karte, jede Zeile kommt auf ihr Wort, der Haken zeichnet sich kurz danach.
fn params() {
    [
        #{ name: "kicker", type: "text", value: "Du sagst Claude:", label: "Kicker" },
        #{ name: "items", type: "text", value: "Schneide die besten Momente | Füge Untertitel hinzu | Exportiere in 4K", label: "Zeilen (mit | trennen)" },
        #{ name: "times", type: "text", value: "0.3, 1.1, 1.9", label: "Zeitpunkte (s)" },
        #{ name: "side", type: "choice", value: "rechts", options: ["rechts", "links", "Mitte"], label: "Seite" },
        #{ name: "y", type: "number", value: 0.3, min: 0.05, max: 0.9, step: 0.01, label: "Oberkante" },
        #{ name: "check", type: "color", value: "#22C55E", label: "Haken" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let margin = vx_margin(c);
    let items = vx_items(c.p.items);
    let n = items.len();
    let times = vx_beats(c.p.times, n, 0.3, 0.8);
    // Natürliche Breite, dann auf das Format verkleinern.
    let natural = 0.0;
    for it in items { natural = vx_max(natural, measure(text(it).size(44.0 * u).weight(900).spacing(-0.02)).w); }
    natural = vx_max(natural + 76.0 * u, measure(vx_kicker(c.p.kicker, 28.0 * u, "white", u)).w) + 88.0 * u;
    let f = vx_min(1.0, (c.width - 2.0 * margin) / natural);
    let s = u * f;
    let pad = 44.0 * s;
    let row_h = 54.0 * s;
    let row_gap = 26.0 * s;
    let kick_h = if c.p.kicker != "" { 28.0 * s * 1.2 + 26.0 * s } else { 0.0 };
    let cw = natural * f;
    let ch = 2.0 * pad + kick_h + n * row_h + (n - 1) * row_gap;
    let cx = if c.p.side == "links" { margin } else if c.p.side == "Mitte" { (c.width - cw) / 2.0 } else { c.width - margin - cw };
    let cy = c.height * c.p.y;
    let first = if n > 0 { times[0] } else { 0.0 };
    let kc = vx_k(t, vx_max(0.0, first - 0.3), 0.35, "expo.out");
    let parts = [vx_card(0, 0, cw, ch, s)];
    if c.p.kicker != "" {
        parts.push(vx_kicker(c.p.kicker, 28.0 * s, vx_grey(), s).anchor(0, 0).at(pad, pad));
    }
    for i in 0..n {
        let ry = pad + kick_h + i * (row_h + row_gap);
        let k = vx_k(t, times[i] - 0.1, 0.4, "expo.out");
        if k <= 0.0 { continue; }
        let hk = vx_k(t, times[i] + 0.25, 0.28, "power3.out");
        let row = group([
            vx_check(c.p.check, row_h, hk, s),
            text(items[i]).size(44.0 * s).weight(900).spacing(-0.02).anchor(0, 0.5).at(row_h + 22.0 * s, row_h / 2.0),
        ]);
        parts.push(vx_place(row, pad, ry, 1.0, 0.0, k * 1.4, 60.0 * s * (1.0 - k), 0.0, 10.0 * s * (1.0 - k)));
    }
    let card = vx_place(group(parts), cx, cy, 1.0, 0.0, kc * 1.4, 40.0 * s * (1.0 - kc), 0.0, 0.0);
    vx_out(card, c, 90.0, u)
}

fn sfx(c) {
    let n = vx_items(c.p.items).len();
    let times = vx_beats(c.p.times, n, 0.3, 0.8);
    let out = [];
    for i in 0..n {
        out.push(#{ at: vx_max(0.0, times[i] - 0.1), sound: "whoosh_s", gain: -3.1 });
        out.push(#{ at: times[i] + 0.25, sound: "ding", gain: -0.9 });
    }
    out
}
