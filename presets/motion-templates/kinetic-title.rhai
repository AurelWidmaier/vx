fn params() {
    [
        #{ name: "title", type: "text", value: "So geht das wirklich", label: "Titel (Wörter)" },
        #{ name: "accent", type: "color", value: "#ffd23f", label: "Akzent" },
        #{ name: "size", type: "number", value: 110, min: 30, max: 300, label: "Größe" },
        #{ name: "stagger", type: "number", value: 0.12, min: 0.02, max: 1, label: "Versatz (s)" },
    ]
}

fn frame(c) {
    let words = c.p.title.split(" ");
    let n = words.len();
    let lh = c.p.size * 1.08;
    let top = c.height * 0.42 - (n - 1) * lh / 2;
    let out = ease("inCubic", progress(c.t, c.duration - 0.35, c.duration));
    let items = [];
    for i in 0..n {
        let start = 0.1 + i * c.p.stagger;
        let k = ease("outBack", progress(c.t, start, start + 0.45));
        let last = i == n - 1;
        let y = top + i * lh;
        items.push(text(words[i]).size(c.p.size).weight(900)
            .color(if last { c.p.accent } else { "white" })
            .at(c.width / 2, y + 60 * (1.0 - k)).scale(0.6 + 0.4 * k).opacity(clamp(k, 0.0, 1.0))
            .shadow(0, 6, 10, rgba(0, 0, 0, 0.45)));
    }
    let u = ease("outCubic", progress(c.t, 0.1 + n * c.p.stagger, 0.5 + n * c.p.stagger));
    let uy = top + (n - 1) * lh + c.p.size * 0.62;
    // Linie der Länge 0 zeichnete mit runden Enden einen Punkt – erst zeigen, wenn sie wächst.
    if u > 0.01 {
        items.push(line(c.width / 2 - c.width * 0.3 * u, uy, c.width / 2 + c.width * 0.3 * u, uy)
            .stroke(c.p.accent, 12));
    }
    group(items).opacity(1.0 - out)
}
