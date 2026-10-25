// Kapitel-Marker oben links: gelbes Kästchen mit Nummer peitscht von links herein, Titel Wort für Wort.
fn params() {
    [
        #{ name: "number", type: "text", value: "01", label: "Nummer" },
        #{ name: "title", type: "text", value: "Die Idee", label: "Titel" },
        #{ name: "color", type: "color", value: "#FFE14D", label: "Farbe" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let x = vx_margin(c);
    // Oben links, im Hochformat unter der Sicherheitszone für Plattform-Bedienelemente.
    let top = if vx_portrait(c) { 250.0 * u } else { 40.0 * u };
    let num = text(c.p.number).size(30.0 * u).weight(900).color(vx_ink());
    let nm = measure(num);
    let bw = nm.w + 28.0 * u;
    let bh = nm.h + 16.0 * u;
    let box = group([
        rect(0, 0, bw, bh, 10.0 * u).fill(c.p.color).shadow(0, 8.0 * u, 12.0 * u, rgba(0, 0, 0, 0.35)),
        num.anchor(0.5, 0.5).at(bw / 2.0, bh / 2.0),
    ]);
    let k = vx_k(t, 0.0, 0.45, "expo.out");
    let items = [vx_place(box, x, top, 1.0, 0.0, k * 1.4, -60.0 * u * (1.0 - k), 0.0, 18.0 * u * (1.0 - k))];
    let ts = 36.0 * u;
    let title = c.p.title.to_upper();
    let make = |s| text(s).size(ts).weight(900).spacing(-0.02);
    let th = measure(make.call("A")).h;
    items.push(vx_shadowed_small(vx_words(title, make, t, 0.12, u).at(x + bw + 18.0 * u, top + (bh - th) / 2.0), u));
    vx_out(group(items), c, 90.0, u)
}

fn sfx(c) {
    [#{ at: 0.0, sound: "whoosh_s", gain: -1.9 }]
}
