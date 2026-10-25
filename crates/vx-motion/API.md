# VX Motion scripts

A motion graphic is a **Rhai** script. VX Studio calls `frame(c)` for every frame and draws the elements it
returns (vector shapes, gradients, text, effects) with the same renderer in preview and export.
Coordinates are pixels of the sequence frame: origin top-left, y down, angles in degrees clockwise.

```rhai
// Optional: settings the user can edit (and keyframe) in the inspector.
fn params() {
    [
        #{ name: "title",  type: "text",   value: "Aurel Widmaier", label: "Title" },
        #{ name: "accent", type: "color",  value: "#4f6bff" },
        #{ name: "speed",  type: "number", value: 1.0, min: 0.2, max: 3.0 },
    ]
}

// Required: build the frame. c.t = seconds since clip start.
fn frame(c) {
    let t = c.t * c.p.speed;
    let k = ease("outCubic", progress(t, 0.0, 0.6));      // 0 → 1 in the first 0.6 s
    let out = ease("inCubic", progress(c.t, c.duration - 0.4, c.duration));
    let y = c.height - 420;
    group([
        rect(80, y, 900 * k, 160, 28)
            .fill(linear(80, 0, 980, 0, [[0, c.p.accent], [1, "#c044f5"]]))
            .shadow(0, 10, 18, rgba(0, 0, 0, 0.45)),
        text(c.p.title).size(64).weight(800).anchor(0, 0.5).at(120, y + 80)
            .opacity(progress(t, 0.25, 0.6)),
    ]).opacity(1.0 - out)
}
```

## Context `c`

`c.t` seconds since clip start · `c.duration` clip length · `c.progress` = t / duration (0…1) ·
`c.width`, `c.height` frame size · `c.p` parameter values (map).

`frame` returns one element, a list of elements (nested lists are fine; `()` from an `if` without `else` is skipped)
or nothing.

## Elements

| Create                                                                                            | Notes                                             |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `rect(x, y, w, h)` · `rect(x, y, w, h, radius)`                                                   | top-left corner + size                            |
| `circle(cx, cy, r)` · `ellipse(cx, cy, rx, ry)`                                                   | paths start at 12 o'clock, clockwise              |
| `line(x1, y1, x2, y2)`                                                                            | white 4 px stroke by default                      |
| `polygon(cx, cy, n, r)` · `star(cx, cy, n, outer, inner)`                                         | point up                                          |
| `path().move_to(x, y).line_to(x, y).quad_to(x1, y1, x, y).cubic_to(x1, y1, x2, y2, x, y).close()` | Bézier paths                                      |
| `text("…")`                                                                                       | white, 64 px, Inter bold, centred on its position |
| `group([…])` · `group().add(el)`                                                                  | children share transform, opacity, effects, mask  |

Shapes are filled white by default.

## Style (shapes)

`.fill(paint)` · `.no_fill()` · `.stroke(paint, width)` · `.cap("butt"|"round"|"square")` ·
`.join("miter"|"round"|"bevel")` · `.dash([on, off, …], offset)` · `.even_odd()` (holes) ·
`.trim(from, to)` — draw only that fraction of the path length (0…1): animate `to` for a line that
**grows**, e.g. `circle(...).no_fill().stroke("#fff", 12).trim(0, k)`.

**Paint** = colour or gradient: `linear(x0, y0, x1, y1, [[0, colA], [1, colB]])`,
`radial(cx, cy, r, [[0, colA], [1, colB]])` (coordinates in the element's own space).

## Text

`.size(px)` · `.font("inter")` (Fontsource id; same fonts as text clips) · `.weight(100…900)` ·
`.italic(true)` · `.color(c)` · `.align("left"|"center"|"right")` (multi-line) · `.spacing(em)` ·
`.line_height(x)` · `.outline(width, colour)` · `.anchor(ax, ay)` — which point of the text sits on its
position (0,0 = top-left, 0.5,0.5 = centre, 0,0.5 = left middle) · `.typed(n)` — show only the first n
characters (typewriter: `.typed(c.t * 20)`). Use `\n` for line breaks.

Measure instead of guessing: `measure("Preis", size)` / `measure(text, size, weight)` /
`measure(text, size, weight, "font")` / `measure(text("…").size(48).spacing(0.05))` → `#{w, h}` in px, the
same layout the text is drawn with (box of the lines, without outline/shadow). Pill around a label:
`let m = measure(label, 40, 700); rect(-m.w / 2 - 24, -m.h / 2 - 10, m.w + 48, m.h + 20, 999)`.

## Any element

`.at(x, y)` set position offset · `.translate(dx, dy)` · `.rotate(deg)` · `.scale(s)` / `.scale(sx, sy)` ·
`.pivot(x, y)` rotation/scale centre in the element's own coordinates (default: centre of a shape, the
anchor point of a text, origin of a group) · `.opacity(0…1)` ·
`.blend("normal"|"multiply"|"screen"|"overlay"|"darken"|"lighten"|"colorDodge"|"colorBurn"|"hardLight"|"softLight"|"difference"|"exclusion"|"add")` ·
`.blur(radius)` · `.glow(radius, colour)` / `.glow(radius, colour, strength 0…3)` ·
`.shadow(dx, dy, blur, colour)` · `.backdrop(radius)` — frosted glass: blurs the video **behind** the element (like CSS `backdrop-filter: blur()`), e.g. `rect(…, 26).fill(rgba(255, 255, 255, 0.12)).backdrop(20)`; the fill becomes the tint, one radius per graphic (the largest wins) · `.mask(el)` / `.mask_invert(el)` / `.mask_luma(el)` — show only where
`el` covers (invert: where it does not), e.g. text revealed by a moving rectangle.

## Colours

`"#rgb"`, `"#rrggbb"`, `"#rrggbbaa"`, `"white"`, `"black"`, `"transparent"`, `[r, g, b]` / `[r, g, b, a]`
in 0…1 (values above 1 are read as 0…255) · `rgb(r, g, b)` · `rgba(r, g, b, a)` · `hex("#…")` ·
`hsl(h°, s, l)` · `with_alpha(c, a)` · `mix(c1, c2, t)`.

## Motion helpers

`progress(t, start, end)` → 0…1 clamped (the workhorse for timing) · `ease(name, x)` with
linear, in/out/inOut × Quad, Cubic, Quart, Quint, Sine, Expo, Circ, Back, Elastic, Bounce
(e.g. `"outBack"` overshoots), or GSAP names, computed exactly like GSAP: `"power1…4.in|out|inOut"`,
`"sine|expo|circ.…"`, `"back.out(1.7)"`, `"elastic.out(1, 0.3)"`, `"bounce.inOut"`, `"steps(5)"`, `"none"`
(no direction = `out`) · `spring(seconds)` / `spring(seconds, stiffness, damping)` → 0…1 with
natural overshoot · `lerp(a, b, t)` · `clamp(x, lo, hi)` · `rand(seed)` → 0…1, same every frame ·
`noise(x)` → smooth −1…1 (wobble: `noise(c.t * 2) * 10`). Rhai built-ins: `sin`, `cos`, `sqrt`, `abs`,
`floor`, `PI()`, loops (`for i in 0..10 { … }`), arrays, maps, functions.

Numbers as text: `fmt(x)` (no decimals), `fmt(x, 2)`, `thousands(x, ".")` → "25.000" (plain `"" + x` prints
`25000.0`).

Staggering: `for i in 0..n { let k = ease("outCubic", progress(c.t, i * 0.08, i * 0.08 + 0.5)); … }`.

## Parameters

`params()` returns a list of maps: `name` (letters, digits, `_`), `type` (`"number"`, `"color"`, `"text"`,
`"bool"`, `"vec2"`, `"choice"` with `options: ["a", "b"]`), `value` (start value), optional `label`,
`min`, `max`, `step`. Expose what a user would want to change: texts, colours, sizes, timing.

## Sounds

Optional `fn sfx(c)` lists the sound effects that belong to the motion (same `c` as `frame`, `c.t` = 0):
`[#{ at: 0.0, sound: "whoosh" }, #{ at: c.p.beat, sound: "pop", gain: -2 }]` – `at` = seconds since clip
start of the **event** (a whoosh is placed so its loudest point lands on it), `sound` = `whoosh`, `whoosh_s`,
`pop`, `click`, `ding`, `impact`, `riser` or an id from `vx_sfx_list`, `gain` in dB (default 0). Compute the
times from the same values as the animation, so they stay in sync when settings or the clip length change.
`vx_add_motion {sfx: true}` and the inspector place them.

## Rules

Deterministic: same `c` → same picture (no clock, no files, no network). Limits per frame: 3 million script
operations, 20 000 elements. Keep heavy loops small. Design for the format: 9:16 safe area ≈ 90 px left/right,
250 px top, 400 px bottom.
