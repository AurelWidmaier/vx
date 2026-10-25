fn params() {
    [
        #{ name: "position", type: "vec2", value: [540, 900], label: "Stelle" },
        #{ name: "radius", type: "number", value: 170, min: 30, max: 800, label: "Radius" },
        #{ name: "color", type: "color", value: "#ff3b30", label: "Farbe" },
        #{ name: "note", type: "text", value: "Hier!", label: "Hinweis" },
    ]
}

fn frame(c) {
    let x = c.p.position[0];
    let y = c.p.position[1];
    let r = c.p.radius;
    let k = ease("inOutSine", progress(c.t, 0.1, 0.8));
    let wobble = noise(c.t * 3.0) * 4.0;
    let out = ease("inCubic", progress(c.t, c.duration - 0.3, c.duration));
    // Leicht schräge Ellipse, gezeichnet wie mit dem Stift (Strich wächst).
    let ring = ellipse(x, y, r * 1.18 + wobble, r * 0.92).no_fill().stroke(c.p.color, 12)
        .trim(0, k).rotate(-8);
    let a = ease("outCubic", progress(c.t, 0.7, 1.1));
    let ax = x + r * 1.1;
    let ay = y - r * 1.25;
    let arrow = group([
        if a > 0.01 {
            line(ax + 140, ay - 120, lerp(ax + 140, ax + 12, a), lerp(ay - 120, ay - 8, a)).stroke(c.p.color, 10)
        },
        text(c.p.note).size(54).weight(800).color(c.p.color).at(ax + 150, ay - 160)
            .opacity(progress(c.t, 0.9, 1.2)).shadow(0, 3, 6, rgba(0, 0, 0, 0.5)),
    ]);
    group([if k > 0.01 { ring }, arrow]).opacity(1.0 - out)
}
