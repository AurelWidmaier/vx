// Label-Tab: Pille auf der Unterkante einer Bildschirm-Karte (zentriert), poppt herein und schrumpft hinaus.
fn params() {
    [
        #{ name: "label", type: "text", value: "Inspector", label: "Text" },
        #{ name: "style", type: "choice", value: "weiß", options: ["weiß", "blau", "dunkel", "gelb"], label: "Stil" },
        #{ name: "y", type: "number", value: 0, min: 0, max: 0.95, step: 0.01, label: "Höhe (0 = an der Karte)" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let style = if c.p.style == "blau" { "blue" } else if c.p.style == "dunkel" { "dark" } else if c.p.style == "gelb" { "yellow" } else { "white" };
    let pill = vx_pill(c.p.label, 36.0 * u, style, u);
    // 0 = auf der Unterkante einer Bildschirm-Karte (vx_screen_card: 16:9-Aufnahme, 1660/1920 der
    // Breite, mittig) – wie im Film bei 968 von 1080.
    let card_h = vx_min(c.width * 1660.0 / 1920.0 * 9.0 / 16.0, c.height * 1660.0 / 1920.0);
    let y = if c.p.y > 0.0 { c.height * c.p.y } else { (c.height + card_h) / 2.0 - 39.0 * card_h / 934.0 };
    let k = vx_k(t, 0.0, 0.38, "back.out(1.7)");
    let o = vx_k(t, c.duration - 0.2, 0.2, "power3.in");
    vx_place(pill, c.width / 2.0, y, lerp(0.6, 1.0, k) * lerp(1.0, 0.85, o), 0.0,
        progress(t, 0.0, 0.16) * (1.0 - o), 0.0, 0.0, 8.0 * u * o)
}

fn sfx(c) {
    [#{ at: 0.0, sound: "pop", gain: -1.9 }]
}
