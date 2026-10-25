// Zwei Optionen: Kicker, blaue Pille, „oder“, weiße Pille – jeweils auf das passende Wort.
fn params() {
    [
        #{ name: "kicker", type: "text", value: "Nicht zufrieden?", label: "Kicker" },
        #{ name: "a", type: "text", value: "Claude ändert es", label: "Option 1" },
        #{ name: "or", type: "text", value: "oder", label: "Verbindung" },
        #{ name: "b", type: "text", value: "Du schneidest selbst", label: "Option 2" },
        #{ name: "times", type: "text", value: "0, 0.5, 1.0, 1.4", label: "Zeitpunkte (s)" },
        #{ name: "y", type: "number", value: 0.5, min: 0.1, max: 0.9, step: 0.01, label: "Höhe" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let maxw = c.width - 2.0 * vx_margin(c);
    let at = vx_beats(c.p.times, 4, 0.0, 0.45);
    let size = 40.0 * u;
    let aw = vx_pill_size(c.p.a, size, u).w;
    let bw = vx_pill_size(c.p.b, size, u).w;
    let ph = vx_pill_size("Ag", size, u).h;
    let or_make = |s| text(s).size(34.0 * u).weight(900).italic(true).color(vx_grey()).shadow(0, 3.0 * u, 9.0 * u, rgba(0, 0, 0, 0.5));
    let ow = measure(or_make.call(c.p.or)).w;
    let gap = 26.0 * u;
    let cx = c.width / 2.0;
    let cy = c.height * c.p.y;
    let ks = 30.0 * u;
    let items = [];
    // Nebeneinander, wenn es passt (16:9), sonst untereinander (9:16).
    let row = aw + ow + bw + 4.0 * gap <= maxw;
    if row {
        let x0 = cx - (aw + ow + bw + 4.0 * gap) / 2.0;
        let ky = cy - ph / 2.0 - 30.0 * u - ks * 1.2;
        if c.p.kicker != "" {
            items.push(vx_blur_in(vx_kicker(c.p.kicker, ks, vx_yellow(), u).anchor(0.5, 0), cx, ky, t, at[0], u));
        }
        items.push(vx_pop_in(vx_pill(c.p.a, size, "blue", u), x0 + aw / 2.0, cy, t, at[1]));
        items.push(vx_pop_in(or_make.call(c.p.or).anchor(0.5, 0.5), x0 + aw + 2.0 * gap + ow / 2.0, cy, t, at[2]));
        items.push(vx_pop_in(vx_pill(c.p.b, size, "white", u), x0 + aw + ow + 4.0 * gap + bw / 2.0, cy, t, at[3]));
    } else {
        let f = vx_min(1.0, maxw / vx_max(aw, bw));
        size *= f;
        let ph = vx_pill_size("Ag", size, u).h;
        let oh = 34.0 * u * 1.3;
        let height = ks * 1.2 + 30.0 * u + 2.0 * ph + oh + 2.0 * gap * 0.7;
        let y = cy - height / 2.0;
        if c.p.kicker != "" {
            items.push(vx_blur_in(vx_kicker(c.p.kicker, ks, vx_yellow(), u).anchor(0.5, 0), cx, y, t, at[0], u));
        }
        y += ks * 1.2 + 30.0 * u;
        items.push(vx_pop_in(vx_pill(c.p.a, size, "blue", u), cx, y + ph / 2.0, t, at[1]));
        y += ph + gap * 0.7;
        items.push(vx_pop_in(or_make.call(c.p.or).anchor(0.5, 0.5), cx, y + oh / 2.0, t, at[2]));
        y += oh + gap * 0.7;
        items.push(vx_pop_in(vx_pill(c.p.b, size, "white", u), cx, y + ph / 2.0, t, at[3]));
    }
    vx_out(group(items), c, 90.0, u)
}

fn sfx(c) {
    let at = vx_beats(c.p.times, 4, 0.0, 0.45);
    [
        #{ at: at[1], sound: "pop", gain: -1.9 },
        #{ at: at[2], sound: "click", gain: -3.1 },
        #{ at: at[3], sound: "pop", gain: -1.9 },
    ]
}
