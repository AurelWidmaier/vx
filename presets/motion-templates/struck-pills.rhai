// Durchgestrichene Pillen: dunkle Pillen kommen jeweils auf ihr Wort, werden rot durchgestrichen,
// treten zurück – dann knallt die Gegenaussage herein.
fn params() {
    [
        #{ name: "items", type: "text", value: "Kosten Geld | Extrem umständlich | Ohne Effekte", label: "Pillen (mit | trennen)" },
        #{ name: "times", type: "text", value: "0, 0.7, 1.4", label: "Zeitpunkte (s)" },
        #{ name: "strike_delay", type: "number", value: 0.4, min: 0.1, max: 2, step: 0.05, label: "Durchstreichen nach (s)" },
        #{ name: "answer", type: "text", value: "Profi-LUTs & Texteffekte", label: "Gegenaussage" },
        #{ name: "answer_at", type: "number", value: 2.4, min: 0, max: 20, step: 0.05, label: "Gegenaussage ab (s)" },
        #{ name: "y", type: "number", value: 0.45, min: 0.1, max: 0.9, step: 0.01, label: "Höhe" },
        #{ name: "scrim", type: "bool", value: true, label: "Schleier" },
    ]
}

fn frame(c) {
    let u = vx_u(c);
    let t = c.t;
    let x = vx_margin(c);
    let maxw = c.width - 2.0 * x;
    let items = vx_items(c.p.items);
    let n = items.len();
    let times = vx_beats(c.p.times, n, 0.0, 0.7);
    let size = 40.0 * u;
    let widest = 0.0;
    for it in items { widest = vx_max(widest, vx_pill_size(it, size, u).w); }
    if widest > maxw { size *= maxw / widest; }
    let ph = vx_pill_size("Ag", size, u).h;
    let gap = 20.0 * u;
    let answer = c.p.answer.to_upper();
    let asz = 96.0 * u;
    asz *= vx_fit(vx_big(answer, asz, u), maxw);
    let am = measure(vx_big(answer, asz, u));
    let height = n * ph + (n - 1) * gap + (if answer != "" { 50.0 * u + am.h } else { 0.0 });
    let top = c.height * c.p.y - height / 2.0;
    let dim = lerp(1.0, 0.35, progress(t, c.p.answer_at, c.p.answer_at + 0.3));
    let out = [];
    if c.p.scrim {
        let bw = vx_max(widest, am.w);
        out.push(vx_scrim(x + bw / 2.0, top + height / 2.0, bw, height, u).opacity(progress(t, 0.0, 0.3)));
    }
    let pills = [];
    for i in 0..n {
        let label = items[i];
        let pw = vx_pill_size(label, size, u).w;
        let tw = measure(text(label).size(size).weight(900).spacing(-0.02)).w;
        let k = vx_k(t, times[i] + c.p.strike_delay, 0.22, "power3.out");
        let pill = [vx_pill(label, size, "dark", u)];
        if k > 0.0 {
            // Rote Linie durch den Text (47 % der Höhe), wächst von links.
            let lw = (tw + 16.0 * u) * k;
            pill.push(rect(-tw / 2.0 - 8.0 * u, -0.03 * size - 4.5 * u, lw, 9.0 * u, 4.5 * u).fill(vx_red()));
        }
        pills.push(vx_whip_in(group(pill), x + pw / 2.0, top + i * (ph + gap) + ph / 2.0, t, times[i], u));
    }
    out.push(group(pills).opacity(dim));
    if answer != "" {
        let ay = top + n * (ph + gap) - gap + 50.0 * u;
        out.push(vx_slam(vx_big(answer, asz, u).anchor(0.5, 0.5), x + am.w / 2.0, ay + am.h / 2.0, t, c.p.answer_at, 1.6, 0.0, u));
    }
    vx_out(group(out), c, 90.0, u)
}

fn sfx(c) {
    let n = vx_items(c.p.items).len();
    let times = vx_beats(c.p.times, n, 0.0, 0.7);
    let out = [];
    for i in 0..n {
        out.push(#{ at: times[i], sound: "whoosh_s", gain: -3.1 });
        out.push(#{ at: times[i] + c.p.strike_delay, sound: "click", gain: 3.5 });
    }
    if c.p.answer != "" { out.push(#{ at: c.p.answer_at, sound: "impact", gain: -4.4 }); }
    out
}
