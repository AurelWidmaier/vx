// Verbindungs-Diagramm: Pille A → Linie wächst, sobald A gelandet ist → Pille B, wenn die Linie
// ankommt → Unterzeile.
fn params() {
    [
        #{ name: "a", type: "text", value: "Claude", label: "Von" },
        #{ name: "b", type: "text", value: "Dein Editor", label: "Nach" },
        #{ name: "sub", type: "text", value: "arbeitet direkt im Projekt", label: "Unterzeile" },
        #{ name: "b_at", type: "number", value: 0.73, min: 0.5, max: 20, step: 0.05, label: "Ziel ab (s)" },
        #{ name: "y", type: "number", value: 0.5, min: 0.1, max: 0.9, step: 0.01, label: "Höhe" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let maxw = c.width - 2.0 * vx_margin(c);
    let size = 40.0 * u;
    let gap = 18.0 * u;
    let lw = 150.0 * u;
    let row = vx_pill_size(c.p.a, size, u).w + vx_pill_size(c.p.b, size, u).w + lw + 2.0 * gap;
    if row > maxw {
        let f = maxw / row;
        size *= f;
        gap *= f;
        lw *= f;
    }
    let aw = vx_pill_size(c.p.a, size, u).w;
    let bw = vx_pill_size(c.p.b, size, u).w;
    let x0 = (c.width - (aw + bw + lw + 2.0 * gap)) / 2.0;
    let cy = c.height * c.p.y;
    let items = [];
    items.push(vx_pop_in(vx_pill(c.p.a, size, "blue", u), x0 + aw / 2.0, cy, t, 0.0));
    // Die Linie startet, wenn A gelandet ist, und kommt an, wenn B erscheint.
    let k = ease("power3.inOut", progress(t, 0.38, vx_max(0.53, c.p.b_at)));
    if k > 0.0 {
        items.push(rect(x0 + aw + gap, cy - 3.0 * u, lw * k, 6.0 * u, 3.0 * u).fill("white")
            .shadow(0, 6.0 * u, 10.0 * u, rgba(0, 0, 0, 0.35)));
    }
    items.push(vx_pop_in(vx_pill(c.p.b, size, "white", u), x0 + aw + lw + 2.0 * gap + bw / 2.0, cy, t, c.p.b_at));
    if c.p.sub != "" {
        let ss = size * 1.05;
        let make = |s| text(s).size(ss).weight(900).spacing(-0.02).color(vx_light());
        let sw = measure(make.call(c.p.sub)).w;
        items.push(vx_shadowed_small(vx_words(c.p.sub, make, t, c.p.b_at + 0.35, u).at((c.width - sw) / 2.0, cy + 1.75 * size), u));
    }
    vx_out(group(items), c, 90.0, u)
}

fn sfx(c) {
    [
        #{ at: 0.0, sound: "pop" },
        #{ at: 0.45, sound: "whoosh_s", gain: -3.1 },
        #{ at: c.p.b_at, sound: "pop" },
    ]
}
