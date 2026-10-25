// Vergleich mit Durchstreichen: Vorzeile + großes Wort, auf die Wende dimmt die Vorzeile, das Wort
// wird rot durchgestrichen und die Antwort erscheint im Marker. Dazu passt vx_shake auf der Antwort.
fn params() {
    [
        #{ name: "line", type: "text", value: "So simpel wie", label: "Vorzeile" },
        #{ name: "big", type: "text", value: "eine App", label: "Großes Wort" },
        #{ name: "answer", type: "text", value: "Professioneller", label: "Antwort" },
        #{ name: "turn_at", type: "number", value: 1.4, min: 0.3, max: 20, step: 0.05, label: "Wende ab (s)" },
        #{ name: "y", type: "number", value: 0.45, min: 0.1, max: 0.9, step: 0.01, label: "Höhe" },
        #{ name: "marker", type: "color", value: "#FFE14D", label: "Marker" },
        #{ name: "scrim", type: "bool", value: true, label: "Schleier" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let x = vx_margin(c);
    let maxw = c.width - 2.0 * x;
    let line = c.p.line.to_upper();
    let big = c.p.big.to_upper();
    let answer = c.p.answer.to_upper();
    let ls = 54.0 * u;
    ls *= vx_fit(vx_big(line, ls, u), maxw);
    let bs = 150.0 * u;
    bs *= vx_fit(vx_big(big, bs, u), maxw);
    let asz = 88.0 * u;
    asz *= vx_fit(vx_big(answer, asz, u), maxw - 0.32 * asz);
    let bw = measure(vx_big(big, bs, u)).w;
    let height = ls * 0.92 + 10.0 * u + bs * 0.92 + 24.0 * u + vx_marker_h(asz) + 0.06 * asz;
    let top = c.height * c.p.y - height / 2.0;
    let by = top + ls * 0.92 + 10.0 * u;
    let ay = by + bs * 0.92 + 24.0 * u;
    let turn = c.p.turn_at;
    let dim = lerp(1.0, 0.35, progress(t, turn, turn + 0.3));
    let items = [];
    if c.p.scrim {
        items.push(vx_scrim(x + bw / 2.0, top + height / 2.0, vx_max(bw, 400.0 * u), height, u).opacity(progress(t, 0.0, 0.3)));
    }
    items.push(vx_shadowed(vx_words(line, |s| vx_big_plain(s, ls), t, 0.0, u).at(x, top), u).opacity(dim));
    let b = [vx_slam(vx_big(big, bs, u).anchor(0.5, 0.5), x + bw / 2.0, by + bs * 0.46, t, 0.25, 1.8, 0.0, u)];
    let k = vx_k(t, turn, 0.22, "power3.out");
    if k > 0.0 {
        // Linie durch die Versalien (bei 47 % der Zeile), 14 px bei Großschrift.
        b.push(rect(x - 10.0 * u, by + 0.47 * bs * 0.92 + 0.05 * bs - 7.0 * u, (bw + 20.0 * u) * k, 14.0 * u, 7.0 * u).fill(vx_red()));
    }
    items.push(group(b));
    items.push(vx_marker_word(answer, x, ay, asz, t, turn + 0.15, c.p.marker, u));
    vx_out(group(items), c, 90.0, u)
}

fn sfx(c) {
    [
        #{ at: 0.25, sound: "whoosh_s", gain: -3.1 },
        #{ at: c.p.turn_at, sound: "click", gain: 3.5 },
        #{ at: c.p.turn_at + 0.15, sound: "impact" },
    ]
}
