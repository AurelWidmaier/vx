// Riesen-Zahl: Zahl knallt groß und gedreht herein, das Wort peitscht von rechts nach, Unterzeile
// Wort für Wort.
fn params() {
    [
        #{ name: "number", type: "text", value: "1", label: "Zahl" },
        #{ name: "word", type: "text", value: "Prompt", label: "Wort" },
        #{ name: "sub", type: "text", value: "und Claude ist gekoppelt", label: "Unterzeile" },
        #{ name: "sub_at", type: "number", value: 0.45, min: 0, max: 20, step: 0.05, label: "Unterzeile ab (s)" },
        #{ name: "align", type: "choice", value: "rechts", options: ["rechts", "links", "Mitte"], label: "Ausrichtung" },
        #{ name: "y", type: "number", value: 0.5, min: 0.1, max: 0.9, step: 0.01, label: "Höhe" },
        #{ name: "accent", type: "color", value: "#FFE14D", label: "Zahl-Farbe" },
        #{ name: "scrim", type: "bool", value: true, label: "Schleier" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let margin = vx_margin(c);
    let maxw = c.width - 2.0 * margin;
    let num = c.p.number.to_upper();
    let word = c.p.word.to_upper();
    let ns = 300.0 * u;
    let ws = 132.0 * u;
    let ss = 46.0 * u;
    let gap = 28.0 * u;
    let row = measure(vx_big(num, ns, u)).w + gap + measure(vx_big(word, ws, u)).w;
    let f = if row > maxw { maxw / row } else { 1.0 };
    ns *= f;
    ws *= f;
    gap *= f;
    let nw = measure(vx_big(num, ns, u)).w;
    let rw = nw + gap + measure(vx_big(word, ws, u)).w;
    let sub_make = |s| text(s).size(ss).weight(900).spacing(-0.02);
    let sw = vx_min(measure(sub_make.call(c.p.sub)).w, maxw);
    let x0 = if c.p.align == "links" { margin } else if c.p.align == "Mitte" { (c.width - rw) / 2.0 } else { c.width - margin - rw };
    let sx = if c.p.align == "links" { margin } else if c.p.align == "Mitte" { (c.width - sw) / 2.0 } else { c.width - margin - sw };
    // Zahl und Wort stehen auf derselben Grundlinie (Ankerhöhe 0,9 ≈ Grundlinie bei Zeilenhöhe 0,92).
    let base = c.height * c.p.y;
    let items = [];
    if c.p.scrim {
        items.push(vx_scrim(x0 + rw / 2.0, base - ns * 0.3, rw, ns * 0.9 + ss * 2.0, u).opacity(progress(t, 0.0, 0.3)));
    }
    items.push(vx_slam(vx_big(num, ns, u).color(c.p.accent).anchor(0.5, 0.9), x0 + nw / 2.0, base, t, 0.0, 2.2, -12.0, u));
    items.push(vx_whip_in(vx_big(word, ws, u).anchor(0, 0.9), x0 + nw + gap, base, t, 0.18, u));
    if c.p.sub != "" {
        items.push(vx_shadowed_small(vx_words(c.p.sub, sub_make, t, c.p.sub_at, u).at(sx, base + 0.22 * ws), u));
    }
    vx_out(group(items), c, 90.0, u)
}

fn sfx(c) {
    [
        #{ at: 0.0, sound: "pop" },
        #{ at: 0.18, sound: "whoosh_s" },
        if c.p.sub != "" { #{ at: c.p.sub_at, sound: "pop", gain: -3.1 } },
    ]
}
