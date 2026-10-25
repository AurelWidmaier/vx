// Großer Kapitel-Titel: Buchstaben bauen sich von unten auf; am Ende fliegt der Titel durch die
// Kamera (groß, verwischt) – Übergang in das nächste Bild. Dazu passt vx_shake auf dem Aufprall.
fn params() {
    [
        #{ name: "title", type: "text", value: "Das Ergebnis", label: "Titel" },
        #{ name: "y", type: "number", value: 0.5, min: 0.1, max: 0.9, step: 0.01, label: "Höhe" },
        #{ name: "color", type: "color", value: "#FFFFFF", label: "Farbe" },
        #{ name: "zoom_out", type: "bool", value: true, label: "Durch die Kamera hinaus" },
        #{ name: "scrim", type: "bool", value: true, label: "Schleier" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let title = c.p.title.to_upper();
    let maxw = c.width - 2.0 * vx_margin(c);
    let size = 190.0 * u;
    size *= vx_fit(vx_big(title, size, u), maxw);
    let col = c.p.color;
    let make = |s| vx_big_plain(s, size).color(col);
    let m = measure(make.call(title));
    let cx = c.width / 2.0;
    let cy = c.height * c.p.y;
    let items = [];
    if c.p.scrim {
        items.push(vx_scrim(cx, cy, m.w, m.h, u).opacity(progress(t, 0.0, 0.3)));
    }
    items.push(vx_shadowed(vx_letters(title, make, t, 0.05, 0.035, 80.0 * u, u).at(cx - m.w / 2.0, cy - m.h / 2.0), u));
    let all = group(items);
    if !c.p.zoom_out { return vx_out(all, c, 160.0, u); }
    let k = vx_k(t, c.duration - 0.35, 0.35, "power3.in");
    if k <= 0.0 { return all; }
    vx_soft(all.pivot(cx, cy).scale(lerp(1.0, 2.6, k)).opacity(1.0 - k), 20.0 * u * k)
}

fn sfx(c) {
    let n = c.p.title.len();
    [
        #{ at: 0.05, sound: "whoosh" },
        #{ at: 0.05 + n * 0.035 + 0.1, sound: "impact", gain: -1.9 },
    ]
}
