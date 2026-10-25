fn params() {
    [
        #{ name: "target", type: "number", value: 10000, min: 0, max: 10000000, label: "Zielwert" },
        #{ name: "label", type: "text", value: "ABONNENTEN", label: "Beschriftung" },
        #{ name: "accent", type: "color", value: "#5b8cff", label: "Akzent" },
        #{ name: "count_time", type: "number", value: 1.6, min: 0.3, max: 10, label: "Zähldauer (s)" },
    ]
}

fn frame(c) {
    let cx = c.width / 2;
    let cy = c.height * 0.4;
    let r = c.width * 0.22;
    let k = ease("outCubic", progress(c.t, 0.2, 0.2 + c.p.count_time));
    let pop = spring(c.t, 220.0, 14.0);
    let out = ease("inCubic", progress(c.t, c.duration - 0.35, c.duration));
    group([
        circle(cx, cy, r).no_fill().stroke(with_alpha("white", 0.12), 26),
        circle(cx, cy, r).no_fill().stroke(c.p.accent, 26).trim(0, k).glow(18, c.p.accent, 1.2),
        text(thousands(c.p.target * k, ".")).size(r * 0.5).weight(800).at(cx, cy - r * 0.06).scale(pop),
        text(c.p.label).size(r * 0.16).spacing(0.2).color(with_alpha("white", 0.7)).at(cx, cy + r * 0.36),
    ]).opacity(1.0 - out).scale(1.0 - 0.2 * out).pivot(cx, cy)
}
