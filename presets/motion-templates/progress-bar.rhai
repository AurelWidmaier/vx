fn params() {
    [
        #{ name: "accent", type: "color", value: "#ffcc33", label: "Farbe" },
        #{ name: "show_percent", type: "bool", value: true, label: "Prozent zeigen" },
        #{ name: "edge", type: "choice", options: ["top", "bottom"], value: "top", label: "Rand" },
    ]
}

fn frame(c) {
    let h = 14;
    let y = if c.p.edge == "top" { 0 } else { c.height - h };
    let p = c.progress;
    let intro = ease("outCubic", progress(c.t, 0.0, 0.4));
    let items = [
        rect(0, y, c.width, h).fill(rgba(0, 0, 0, 0.35)),
        rect(0, y, c.width * p, h).fill(c.p.accent).glow(10, c.p.accent, 0.8),
    ];
    if c.p.show_percent {
        let ty = if c.p.edge == "top" { y + h + 40 } else { y - 40 };
        let x = clamp(c.width * p, 70, c.width - 70);
        items.push(rect(x - 60, ty - 26, 120, 52, 26).fill(rgba(0, 0, 0, 0.55)));
        items.push(text(fmt(p * 100) + " %").size(30).weight(700).at(x, ty));
    }
    group(items).opacity(intro)
}
