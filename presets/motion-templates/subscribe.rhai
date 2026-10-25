fn params() {
    [
        #{ name: "label", type: "text", value: "ABONNIEREN", label: "Text" },
        #{ name: "done", type: "text", value: "ABONNIERT", label: "Text danach" },
        #{ name: "color", type: "color", value: "#ff2d3c", label: "Farbe" },
        #{ name: "click_at", type: "number", value: 1.4, min: 0.3, max: 10, label: "Klick bei (s)" },
    ]
}

fn frame(c) {
    let cx = c.width / 2;
    let cy = c.height * 0.72;
    let w = c.width * 0.62;
    let h = 128;
    let appear = spring(c.t, 260.0, 16.0);
    let clicked = c.t >= c.p.click_at;
    let dip = if clicked { 1.0 - progress(c.t, c.p.click_at, c.p.click_at + 0.18) } else { 0.0 };
    let press = 1.0 - 0.08 * dip;
    let out = ease("inBack", progress(c.t, c.duration - 0.4, c.duration));
    let fill = if clicked { "#3a3a3a" } else { c.p.color };
    let ripple = progress(c.t, c.p.click_at, c.p.click_at + 0.6);
    // Mauszeiger fährt zum Knopf und klickt.
    let move_k = ease("inOutCubic", progress(c.t, 0.5, c.p.click_at));
    let px = lerp(cx + w * 0.7, cx + w * 0.18, move_k);
    let py = lerp(cy + 260, cy + 20, move_k);
    let cursor = path().move_to(0, 0).line_to(0, 56).line_to(15, 43).line_to(26, 66).line_to(36, 61)
        .line_to(25, 39).line_to(44, 39).close()
        .fill("white").stroke("black", 3).at(px, py).shadow(0, 4, 6, rgba(0, 0, 0, 0.5));
    group([
        rect(cx - w / 2, cy - h / 2, w, h, h / 2).fill(fill).shadow(0, 12, 24, rgba(0, 0, 0, 0.4)),
        text(if clicked { c.p.done } else { c.p.label }).size(54).weight(800).spacing(0.06).at(cx, cy),
        if ripple > 0.0 && ripple < 1.0 {
            circle(cx + w * 0.18, cy, 30 + 220 * ripple).no_fill()
                .stroke(with_alpha("white", 0.6 * (1.0 - ripple)), 6)
        },
        if c.t < c.p.click_at + 0.8 { cursor },
    ]).scale(appear * press * (1.0 - out)).pivot(cx, cy)
}
