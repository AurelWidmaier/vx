// Preis-Sticker: runder Aufkleber knallt gedreht herein und bleibt schräg stehen.
// Dazu passt ein Kamera-Wackler (vx_shake) auf dem Aufprall.
fn params() {
    [
        #{ name: "big", type: "text", value: "0 €", label: "Preis" },
        #{ name: "small", type: "text", value: "Kostenlos", label: "Zusatz" },
        #{ name: "pos", type: "vec2", value: [0.72, 0.36], label: "Lage (Anteil)" },
        #{ name: "angle", type: "number", value: -9, min: -45, max: 45, label: "Neigung (°)" },
        #{ name: "size", type: "number", value: 300, min: 120, max: 700, label: "Durchmesser" },
        #{ name: "color", type: "color", value: "#FFE14D", label: "Farbe" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let r = c.p.size / 2.0 * u;
    let f = r / (150.0 * u);
    let sticker = group([
        circle(0, 0, r).fill(c.p.color).shadow(0, 18.0 * u, 25.0 * u, rgba(0, 0, 0, 0.4)),
        circle(0, 0, r - 16.0 * u * f).no_fill().stroke("#141416", 8.0 * u * f),
        text(c.p.big).size(132.0 * u * f).weight(900).spacing(-0.06).color(vx_ink()).anchor(0.5, 0.5).at(0, -18.0 * u * f),
        text(c.p.small.to_upper()).size(30.0 * u * f).weight(900).spacing(0.08).color(vx_ink()).anchor(0.5, 0.5).at(0, 64.0 * u * f),
    ]);
    let x = c.width * c.p.pos[0];
    let y = c.height * c.p.pos[1];
    let k = vx_k(t, 0.0, 0.30, "power4.out");
    let o = vx_k(t, c.duration - 0.22, 0.22, "power3.in");
    let s = lerp(2.4, 1.0, k) * lerp(1.0, 0.5, o);
    let rot = lerp(-32.0, c.p.angle, k) + 8.0 * o;
    vx_place(sticker, x, y, s, rot, k * 1.6 * (1.0 - o), 0.0, 0.0, 12.0 * u * (1.0 - k))
}

fn sfx(c) {
    [#{ at: 0.0, sound: "impact" }]
}
