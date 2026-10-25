// LIVE-Badge oben rechts: rote Pille mit weißem Punkt (steht still, kein Pulsieren).
fn params() {
    [
        #{ name: "label", type: "text", value: "Live · Claude schneidet", label: "Text" },
        #{ name: "color", type: "color", value: "#FF3B30", label: "Farbe" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let label = text(c.p.label.to_upper()).size(32.0 * u).weight(900).spacing(0.02);
    let m = measure(label);
    let dot = 16.0 * u;
    let w = 26.0 * u + dot + 14.0 * u + m.w + 28.0 * u;
    let h = m.h + 26.0 * u;
    let badge = group([
        rect(-w / 2.0, -h / 2.0, w, h, h / 2.0).fill(c.p.color).shadow(0, 14.0 * u, 20.0 * u, rgba(0, 0, 0, 0.4)),
        circle(-w / 2.0 + 26.0 * u + dot / 2.0, 0, dot / 2.0).fill("white"),
        label.anchor(0, 0.5).at(-w / 2.0 + 26.0 * u + dot + 14.0 * u, 0),
    ]);
    let top = if vx_portrait(c) { 250.0 * u } else { 100.0 * u };
    let x = c.width - vx_margin(c) - w / 2.0;
    let k = vx_k(t, 0.0, 0.38, "back.out(1.7)");
    let o = vx_k(t, c.duration - 0.2, 0.2, "power3.in");
    vx_place(badge, x, top + h / 2.0, lerp(0.6, 1.0, k) * lerp(1.0, 0.85, o), 0.0,
        progress(t, 0.0, 0.16) * (1.0 - o), 0.0, 0.0, 8.0 * u * o)
}

fn sfx(c) {
    [#{ at: 0.0, sound: "impact", gain: -6.0 }]
}
