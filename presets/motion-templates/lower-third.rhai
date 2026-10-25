fn params() {
    [
        #{ name: "title", type: "text", value: "Aurel Widmaier", label: "Titel" },
        #{ name: "subtitle", type: "text", value: "Videograf", label: "Untertitel" },
        #{ name: "accent", type: "color", value: "#4f6bff", label: "Akzent" },
        #{ name: "accent2", type: "color", value: "#c044f5", label: "Akzent 2" },
    ]
}

fn frame(c) {
    let k = ease("outCubic", progress(c.t, 0.0, 0.6));
    let out = ease("inCubic", progress(c.t, c.duration - 0.4, c.duration));
    let y = c.height - 460;
    let w = c.width - 160;
    let rise = ease("outCubic", progress(c.t, 0.25, 0.7));
    group([
        rect(80, y, w * k, 180, 28)
            .fill(linear(80, 0, 80 + w, 0, [[0, c.p.accent], [1, c.p.accent2]]))
            .shadow(0, 10, 20, rgba(0, 0, 0, 0.45)),
        line(120, y + 146, 120 + (w - 80) * ease("outCubic", progress(c.t, 0.35, 0.9)), y + 146)
            .stroke(with_alpha("white", 0.85), 4),
        text(c.p.title).size(62).weight(800).anchor(0, 0.5).at(120, y + 62 + 14 * (1.0 - rise))
            .opacity(progress(c.t, 0.25, 0.6)),
        text(c.p.subtitle).size(34).weight(500).color(with_alpha("white", 0.8)).anchor(0, 0.5)
            .at(120, y + 108).opacity(progress(c.t, 0.4, 0.8)),
    ]).opacity(1.0 - out)
}
