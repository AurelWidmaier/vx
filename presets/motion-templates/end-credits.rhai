// Abspann: Name Buchstabe für Buchstabe, darunter eine Zeile Wort für Wort; steht bis zum Ende.
fn params() {
    [
        #{ name: "title", type: "text", value: "VX Studio", label: "Titel" },
        #{ name: "sub", type: "text", value: "Bis zum nächsten Video", label: "Zeile" },
        #{ name: "y", type: "number", value: 0.5, min: 0.1, max: 0.9, step: 0.01, label: "Höhe" },
        #{ name: "scrim", type: "bool", value: true, label: "Schleier" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let title = c.p.title.to_upper();
    let sub = c.p.sub.to_upper();
    let maxw = c.width - 2.0 * vx_margin(c);
    let size = 170.0 * u;
    size *= vx_fit(vx_big(title, size, u), maxw);
    let make = |s| vx_big_plain(s, size);
    let m = measure(make.call(title));
    let ss = 34.0 * u;
    let sub_make = |s| text(s).size(ss).weight(900).spacing(0.14).color(vx_light());
    let sw = measure(sub_make.call(sub)).w;
    let cx = c.width / 2.0;
    let height = m.h + 30.0 * u + ss * 1.2;
    let top = c.height * c.p.y - height / 2.0;
    let sub_at = 0.05 + title.len() * 0.04 + 0.2;
    let items = [];
    if c.p.scrim {
        items.push(vx_scrim(cx, top + height / 2.0, vx_max(m.w, sw), height, u).opacity(progress(t, 0.0, 0.3)));
    }
    items.push(vx_shadowed(vx_letters(title, make, t, 0.05, 0.04, 60.0 * u, u).at(cx - m.w / 2.0, top), u));
    if sub != "" {
        items.push(vx_shadowed_small(vx_words(sub, sub_make, t, sub_at, u).at(cx - sw / 2.0, top + m.h + 30.0 * u), u));
    }
    group(items)
}

fn sfx(c) {
    [
        #{ at: 0.05, sound: "whoosh" },
        #{ at: 0.05 + c.p.title.len() * 0.04 + 0.1, sound: "impact", gain: -0.9 },
    ]
}
