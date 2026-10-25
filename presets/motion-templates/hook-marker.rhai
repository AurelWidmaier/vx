// Kinetischer Großtext mit Marker: Kicker → Zeile Wort für Wort → markiertes Wort, dessen
// Buchstaben sich von unten in den gelben Balken schieben.
fn params() {
    [
        #{ name: "kicker", type: "text", value: "VX Studio", label: "Kicker" },
        #{ name: "line", type: "text", value: "Mein eigener", label: "Zeile" },
        #{ name: "word", type: "text", value: "Video-Editor", label: "Markiertes Wort" },
        #{ name: "marker_at", type: "number", value: 0.55, min: 0, max: 20, step: 0.05, label: "Marker ab (s)" },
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
    let word = c.p.word.to_upper();
    let line = c.p.line.to_upper();
    let ws = 150.0 * u;
    ws *= vx_fit(vx_big(word, ws, u), maxw - 48.0 * u);
    let ls = 64.0 * u;
    ls *= vx_fit(vx_big(line, ls, u), maxw);
    let ks = 30.0 * u;
    let ww = measure(vx_big(word, ws, u)).w;
    let mh = vx_marker_h(ws) + 0.06 * ws;
    let height = ks * 1.2 + 14.0 * u + ls * 0.92 + 18.0 * u + mh;
    let top = c.height * c.p.y - height / 2.0;
    let ly = top + ks * 1.2 + 14.0 * u;
    let wy = ly + ls * 0.92 + 18.0 * u;
    let items = [];
    if c.p.scrim {
        let bw = vx_max(ww, measure(vx_big(line, ls, u)).w);
        items.push(vx_scrim(x + bw / 2.0, top + height / 2.0, bw, height, u).opacity(progress(t, 0.0, 0.3)));
    }
    if c.p.kicker != "" {
        items.push(vx_blur_in(vx_kicker(c.p.kicker, ks, vx_yellow(), u).anchor(0, 0), x, top, t, 0.0, u));
    }
    items.push(vx_shadowed(vx_words(line, |s| vx_big_plain(s, ls), t, 0.12, u).at(x, ly), u));
    items.push(vx_marker_word(word, x, wy, ws, t, c.p.marker_at, c.p.marker, u));
    vx_out(group(items), c, 90.0, u)
}

fn sfx(c) {
    [
        #{ at: 0.0, sound: "whoosh" },
        #{ at: c.p.marker_at, sound: "impact", gain: -3.1 },
    ]
}
