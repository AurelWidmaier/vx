// Label-Tab: Pille unter einer Bildschirm-Karte (zentriert), poppt herein und schrumpft hinaus.
fn params() {
    [
        #{ name: "label", type: "text", value: "Inspector", label: "Text" },
        #{ name: "style", type: "choice", value: "weiß", options: ["weiß", "blau", "dunkel", "gelb"], label: "Stil" },
        #{ name: "y", type: "number", value: 0.9, min: 0.05, max: 0.95, step: 0.01, label: "Höhe" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let style = if c.p.style == "blau" { "blue" } else if c.p.style == "dunkel" { "dark" } else if c.p.style == "gelb" { "yellow" } else { "white" };
    let pill = vx_pill(c.p.label, 36.0 * u, style, u);
    let k = vx_k(t, 0.0, 0.38, "back.out(1.7)");
    let o = vx_k(t, c.duration - 0.2, 0.2, "power3.in");
    vx_place(pill, c.width / 2.0, c.height * c.p.y, lerp(0.6, 1.0, k) * lerp(1.0, 0.85, o), 0.0,
        progress(t, 0.0, 0.16) * (1.0 - o), 0.0, 0.0, 8.0 * u * o)
}

fn sfx(c) {
    [#{ at: 0.0, sound: "pop", gain: -1.9 }]
}
