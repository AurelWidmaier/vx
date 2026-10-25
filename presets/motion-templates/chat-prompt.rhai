// Getippter Prompt: Chat-Blase, Buchstaben erscheinen einzeln, dann wird der Senden-Knopf gedrückt
// und die Blase fliegt nach oben rechts davon („in den Chat geschickt“). Das Tippen passt sich der
// Clip-Länge an (höchstens 0,045 s pro Zeichen).
fn params() {
    [
        #{ name: "kicker", type: "text", value: "Prompt an Claude", label: "Kicker" },
        #{ name: "prompt", type: "text", value: "Schneide die besten Momente raus und füge ein paar Motion Graphics hinzu", label: "Prompt" },
        #{ name: "y", type: "number", value: 0.45, min: 0.1, max: 0.9, step: 0.01, label: "Höhe" },
        #{ name: "send", type: "bool", value: true, label: "Abschicken" },
        #{ name: "button", type: "color", value: "#3B82F6", label: "Knopf" },
    ]
}

/// Zeilenumbruch nach Wörtern (Wörter bleiben ganz); das Leerzeichen am Umbruch wird zu "\n".
fn wrap(s, size, maxw) {
    let lines = [];
    let cur = "";
    for w in s.split(" ") {
        let next = if cur == "" { w } else { cur + " " + w };
        if cur != "" && measure(text(next).size(size).weight(700)).w > maxw {
            lines.push(cur);
            cur = w;
        } else {
            cur = next;
        }
    }
    lines.push(cur);
    lines
}

fn timing(c) {
    let send_at = if c.p.send { c.duration - 0.75 } else { c.duration - 0.3 };
    let chars = c.p.prompt.len();
    let dur = vx_max(0.1, vx_min(chars * 0.045, send_at - 0.6));
    #{ start: 0.35, cps: chars / dur, end: 0.35 + dur, send: send_at, chars: chars }
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let tm = timing(c);
    let margin = vx_margin(c);
    let bw = vx_min(1260.0 * u, c.width - 2.0 * margin);
    let size = 44.0 * u;
    let lines = wrap(c.p.prompt, size, bw - 36.0 * u - 110.0 * u);
    let body = "";
    for i in 0..lines.len() { body += if i == 0 { lines[i] } else { "\n" + lines[i] }; }
    let tx = text(body).size(size).weight(700).line_height(1.25).align("left").anchor(0, 0);
    let bh = vx_max(measure(tx).h + 58.0 * u, 70.0 * u + 40.0 * u);
    let bx = (c.width - bw) / 2.0;
    let by = c.height * c.p.y - bh / 2.0;
    // .typed() zählt ohne Umbrüche; jeder Umbruch ersetzt ein Leerzeichen (Tempo kaum anders).
    let shown = (t - tm.start) * tm.cps;
    let bubble = [
        rect(0, 0, bw, bh, 30.0 * u).fill("#26272D").stroke(rgba(255, 255, 255, 0.10), 2.0 * u)
            .shadow(0, 28.0 * u, 35.0 * u, rgba(0, 0, 0, 0.45)),
        tx.typed(vx_max(0.0, shown)).at(36.0 * u, 28.0 * u),
    ];
    // Senden-Knopf unten rechts: blauer Kreis mit Pfeil nach oben, beim Senden kurz gedrückt.
    let press = if t < tm.send { 1.0 } else if t < tm.send + 0.08 { lerp(1.0, 0.8, progress(t, tm.send, tm.send + 0.08)) } else { lerp(0.8, 1.0, progress(t, tm.send + 0.08, tm.send + 0.16)) };
    let ready = progress(t, tm.end - 0.1, tm.end + 0.1);
    let btn = group([
        circle(0, 0, 35.0 * u).fill(mix("#3A3B42", c.p.button, ready)),
        path().move_to(0, 13.0 * u).line_to(0, -13.0 * u).move_to(-11.0 * u, -2.0 * u).line_to(0, -13.0 * u).line_to(11.0 * u, -2.0 * u)
            .no_fill().stroke("white", 6.0 * u).cap("round").join("round"),
    ]).scale(press).at(bw - 20.0 * u - 35.0 * u, bh - 20.0 * u - 35.0 * u);
    bubble.push(btn);
    let items = [];
    if c.p.kicker != "" {
        items.push(vx_blur_in(vx_kicker(c.p.kicker, 28.0 * u, "white", u).anchor(0, 1), bx + 6.0 * u, by - 22.0 * u, t, 0.0, u));
    }
    let k = vx_k(t, 0.0, 0.35, "expo.out");
    items.push(vx_place(group(bubble), bx, by, 1.0, 0.0, k * 1.4, 0.0, 30.0 * u * (1.0 - k), 10.0 * u * (1.0 - k)));
    let all = group(items);
    if !c.p.send { return vx_out(all, c, 90.0, u); }
    // Abflug: 420 nach rechts, 380 nach oben, auf 0,4 verkleinert, verwischt.
    let f = vx_k(t, tm.send + 0.16, 0.42, "power3.in");
    let cx = bx + bw / 2.0;
    let cy = by + bh / 2.0;
    vx_soft(all.pivot(cx, cy).scale(lerp(1.0, 0.4, f)).translate(420.0 * u * f, -380.0 * u * f).opacity(1.0 - f * f), 16.0 * u * f)
}

fn sfx(c) {
    let tm = timing(c);
    let out = [];
    // Tastenklick alle drei Zeichen.
    for i in range(0, tm.chars, 3) {
        out.push(#{ at: tm.start + i / tm.cps, sound: "click", gain: -1.9 });
    }
    if c.p.send {
        out.push(#{ at: tm.send, sound: "pop" });
        out.push(#{ at: tm.send + 0.4, sound: "whoosh" });
    }
    out
}
