//! Renderer-Tests: Pixelwerte an bekannten Stellen. `showcase` schreibt zusätzlich ein Schaubild nach
//! `target/vx-motion-showcase.png` (zum Ansehen, kein Vergleich).

use vx_motion::path;
use vx_motion::scene::*;
use vx_motion::{MotionImage, Renderer};

const RED: Color = [1.0, 0.0, 0.0, 1.0];
const BLUE: Color = [0.0, 0.0, 1.0, 1.0];

fn shape(path: Vec<PathOp>, fill: Option<Paint>) -> Node {
    Node::Shape(Shape {
        common: Common::default(),
        path,
        fill,
        stroke: None,
        trim: None,
        even_odd: false,
    })
}

fn solid(c: Color) -> Option<Paint> {
    Some(Paint::Solid { color: c })
}

fn px(img: &MotionImage, x: u32, y: u32) -> [u8; 4] {
    img.pixel(x, y)
}

fn render(w: u32, h: u32, nodes: Vec<Node>) -> MotionImage {
    Renderer::new().render(&Scene {
        width: w,
        height: h,
        nodes,
    })
}

#[test]
fn fills_a_rect_with_straight_alpha_output() {
    let img = render(
        100,
        100,
        vec![shape(path::rect(10.0, 10.0, 50.0, 50.0, 0.0), solid(RED))],
    );
    assert_eq!(px(&img, 30, 30), [255, 0, 0, 255]);
    assert_eq!(px(&img, 80, 80), [0, 0, 0, 0]);
}

#[test]
fn half_transparent_group_is_isolated() {
    // Zwei überlappende Rechtecke in einer Gruppe mit 50 %: die Überlappung ist NICHT dunkler.
    let group = Node::Group(Group {
        common: Common {
            opacity: 0.5,
            ..Common::default()
        },
        children: vec![
            shape(path::rect(0.0, 0.0, 60.0, 100.0, 0.0), solid(RED)),
            shape(path::rect(40.0, 0.0, 60.0, 100.0, 0.0), solid(RED)),
        ],
        ..Group::default()
    });
    let img = render(100, 100, vec![group]);
    let (single, overlap) = (px(&img, 10, 50), px(&img, 50, 50));
    assert_eq!(single, overlap);
    assert!((126..=129).contains(&single[3]), "{single:?}");
    assert_eq!(&single[..3], &[255, 0, 0]);
}

#[test]
fn linear_gradient_runs_from_start_to_end_color() {
    let fill = Paint::Linear {
        from: [0.0, 0.0],
        to: [100.0, 0.0],
        stops: vec![(0.0, RED), (1.0, BLUE)],
    };
    let img = render(
        100,
        10,
        vec![shape(path::rect(0.0, 0.0, 100.0, 10.0, 0.0), Some(fill))],
    );
    let (l, r) = (px(&img, 1, 5), px(&img, 98, 5));
    assert!(l[0] > 240 && l[2] < 15, "{l:?}");
    assert!(r[2] > 240 && r[0] < 15, "{r:?}");
}

#[test]
fn trim_draws_only_part_of_a_stroke() {
    let line = Node::Shape(Shape {
        common: Common::default(),
        path: path::line(0.0, 50.0, 100.0, 50.0),
        fill: None,
        stroke: Some(Stroke {
            paint: Paint::Solid { color: RED },
            width: 10.0,
            cap: Cap::Butt,
            join: Join::Miter,
            dash: vec![],
            dash_offset: 0.0,
        }),
        trim: Some([0.0, 0.5]),
        even_odd: false,
    });
    let img = render(100, 100, vec![line]);
    assert_eq!(px(&img, 25, 50)[3], 255);
    assert_eq!(px(&img, 75, 50)[3], 0);
}

#[test]
fn blur_spreads_and_shadow_lies_below() {
    let mut blurred = shape(path::rect(40.0, 40.0, 20.0, 20.0, 0.0), solid(RED));
    blurred.common_mut().effects = vec![Effect::Blur { radius: 6.0 }];
    let img = render(100, 100, vec![blurred]);
    let edge = px(&img, 35, 50)[3];
    assert!(edge > 10 && edge < 200, "Rand weich: {edge}");
    assert!(px(&img, 50, 50)[3] > 200);

    let mut shadowed = shape(path::rect(20.0, 20.0, 20.0, 20.0, 0.0), solid(RED));
    shadowed.common_mut().effects = vec![Effect::Shadow {
        dx: 30.0,
        dy: 0.0,
        blur: 0.0,
        color: [0.0, 0.0, 0.0, 1.0],
    }];
    let img = render(100, 100, vec![shadowed]);
    assert_eq!(px(&img, 30, 30), [255, 0, 0, 255]);
    assert_eq!(px(&img, 60, 30), [0, 0, 0, 255]);
}

#[test]
fn inverted_mask_cuts_a_hole() {
    let group = Node::Group(Group {
        common: Common::default(),
        children: vec![shape(path::rect(0.0, 0.0, 100.0, 100.0, 0.0), solid(BLUE))],
        mask: Some(Box::new(shape(
            path::ellipse(50.0, 50.0, 20.0, 20.0),
            solid(RED),
        ))),
        mask_mode: MaskMode::Invert,
    });
    let img = render(100, 100, vec![group]);
    assert_eq!(px(&img, 50, 50)[3], 0);
    assert_eq!(px(&img, 5, 5), [0, 0, 255, 255]);
}

#[test]
fn text_is_centered_on_its_anchor() {
    let text = Node::Text(TextNode {
        common: Common {
            matrix: [1.0, 0.0, 0.0, 1.0, 100.0, 50.0],
            ..Common::default()
        },
        text: "HALLO".into(),
        size: 40.0,
        ..TextNode::default()
    });
    let img = render(200, 100, vec![text]);
    // Links und rechts gleich viel bedeckt (Mitte bei x = 100).
    let covered = |x0: u32, x1: u32| {
        (x0..x1)
            .flat_map(|x| (0..100).map(move |y| (x, y)))
            .filter(|&(x, y)| px(&img, x, y)[3] > 128)
            .count()
    };
    let (l, r) = (covered(0, 100), covered(100, 200));
    assert!(l > 100 && r > 100, "{l} {r}");
    assert!((l as f32 / r as f32 - 1.0).abs() < 0.25, "{l} {r}");
    assert_eq!(px(&img, 2, 2)[3], 0);
}

#[test]
fn returns_only_the_covered_area() {
    let img = render(
        1000,
        1000,
        vec![shape(path::rect(100.0, 200.0, 50.0, 40.0, 0.0), solid(RED))],
    );
    assert_eq!((img.canvas_width, img.canvas_height), (1000, 1000));
    assert!(
        img.x <= 100 && img.x >= 98 && img.y <= 200 && img.y >= 198,
        "{} {}",
        img.x,
        img.y
    );
    assert!(
        img.width <= 54 && img.height <= 44,
        "{}x{}",
        img.width,
        img.height
    );
    assert_eq!(px(&img, 120, 220), [255, 0, 0, 255]);
    let none = render(100, 100, vec![]);
    assert_eq!((none.width, none.height, none.rgba.len()), (1, 1, 4));
}

#[test]
fn showcase() {
    // Bauchbinde: Balken mit Verlauf, wachsende Linie, Titel mit Schatten, glühender Kreisring.
    let bar = Node::Shape(Shape {
        common: Common {
            effects: vec![Effect::Shadow {
                dx: 0.0,
                dy: 8.0,
                blur: 12.0,
                color: [0.0, 0.0, 0.0, 0.5],
            }],
            ..Common::default()
        },
        path: path::rect(60.0, 520.0, 600.0, 120.0, 24.0),
        fill: Some(Paint::Linear {
            from: [60.0, 0.0],
            to: [660.0, 0.0],
            stops: vec![
                (0.0, [0.22, 0.32, 1.0, 1.0]),
                (1.0, [0.78, 0.25, 0.95, 1.0]),
            ],
        }),
        stroke: None,
        trim: None,
        even_odd: false,
    });
    let accent = Node::Shape(Shape {
        common: Common::default(),
        path: path::line(90.0, 610.0, 630.0, 610.0),
        fill: None,
        stroke: Some(Stroke {
            paint: Paint::Solid {
                color: [1.0, 1.0, 1.0, 0.9],
            },
            width: 6.0,
            cap: Cap::Round,
            join: Join::Round,
            dash: vec![],
            dash_offset: 0.0,
        }),
        trim: Some([0.0, 0.7]),
        even_odd: false,
    });
    let title = Node::Text(TextNode {
        common: Common {
            matrix: [1.0, 0.0, 0.0, 1.0, 90.0, 565.0],
            effects: vec![Effect::Shadow {
                dx: 0.0,
                dy: 3.0,
                blur: 4.0,
                color: [0.0, 0.0, 0.0, 0.6],
            }],
            ..Common::default()
        },
        text: "Aurel Widmaier".into(),
        size: 54.0,
        weight: 700,
        align: "left".into(),
        anchor: [0.0, 0.5],
        ..TextNode::default()
    });
    let ring = Node::Shape(Shape {
        common: Common {
            effects: vec![Effect::Glow {
                radius: 14.0,
                color: [0.4, 0.8, 1.0, 1.0],
                strength: 1.5,
            }],
            ..Common::default()
        },
        path: path::ellipse(540.0, 260.0, 110.0, 110.0),
        fill: None,
        stroke: Some(Stroke {
            paint: Paint::Solid {
                color: [0.85, 0.95, 1.0, 1.0],
            },
            width: 14.0,
            cap: Cap::Round,
            join: Join::Round,
            dash: vec![],
            dash_offset: 0.0,
        }),
        trim: Some([0.0, 0.78]),
        even_odd: false,
    });
    let star = shape(
        path::polygon(200.0, 260.0, 5, 90.0, Some(38.0)),
        solid([1.0, 0.8, 0.2, 1.0]),
    );
    let bg = shape(
        path::rect(0.0, 0.0, 720.0, 720.0, 0.0),
        Some(Paint::Radial {
            center: [360.0, 300.0],
            radius: 520.0,
            stops: vec![
                (0.0, [0.12, 0.12, 0.18, 1.0]),
                (1.0, [0.02, 0.02, 0.04, 1.0]),
            ],
        }),
    );
    let t0 = std::time::Instant::now();
    let img = render(720, 720, vec![bg, star, ring, bar, accent, title]);
    let ms = t0.elapsed().as_secs_f64() * 1000.0;
    eprintln!("Schaubild 720×720 in {ms:.1} ms (Debug-Build)");
    let pm = tiny_skia::Pixmap::from_vec(
        img.to_canvas(),
        tiny_skia::IntSize::from_wh(720, 720).unwrap(),
    )
    .unwrap();
    let out = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/vx-motion-showcase.png");
    pm.save_png(out).unwrap();
}

#[test]
#[ignore = "Messung: cargo test -p vx-motion --release -- --ignored --nocapture"]
fn timing_portrait_frame() {
    // Typische Grafik in 1080×1920: Bauchbinde mit Schatten, glühender Ring, Text.
    let bar = Node::Shape(Shape {
        common: Common {
            effects: vec![Effect::Shadow {
                dx: 0.0,
                dy: 8.0,
                blur: 12.0,
                color: [0.0, 0.0, 0.0, 0.5],
            }],
            ..Common::default()
        },
        path: path::rect(80.0, 1400.0, 920.0, 180.0, 32.0),
        fill: solid([0.3, 0.3, 1.0, 1.0]),
        stroke: None,
        trim: None,
        even_odd: false,
    });
    let ring = Node::Shape(Shape {
        common: Common {
            effects: vec![Effect::Glow {
                radius: 20.0,
                color: [0.4, 0.8, 1.0, 1.0],
                strength: 1.5,
            }],
            ..Common::default()
        },
        path: path::ellipse(540.0, 700.0, 200.0, 200.0),
        fill: None,
        stroke: Some(Stroke {
            paint: Paint::Solid {
                color: [1.0, 1.0, 1.0, 1.0],
            },
            width: 20.0,
            cap: Cap::Round,
            join: Join::Round,
            dash: vec![],
            dash_offset: 0.0,
        }),
        trim: Some([0.0, 0.6]),
        even_odd: false,
    });
    let text = Node::Text(TextNode {
        common: Common {
            matrix: [1.0, 0.0, 0.0, 1.0, 540.0, 1490.0],
            ..Common::default()
        },
        text: "Jetzt abonnieren".into(),
        size: 72.0,
        ..TextNode::default()
    });
    let scene = Scene {
        width: 1080,
        height: 1920,
        nodes: vec![bar, ring, text],
    };
    let mut r = Renderer::new();
    r.render(&scene); // Text-Cache füllen
    let t0 = std::time::Instant::now();
    for _ in 0..10 {
        r.render(&scene);
    }
    eprintln!(
        "1080×1920: {:.1} ms je Bild",
        t0.elapsed().as_secs_f64() * 100.0
    );
}

#[test]
fn scaled_render_matches_full_size_at_half_resolution() {
    let mut node = shape(path::rect(100.0, 100.0, 200.0, 100.0, 0.0), solid(RED));
    node.common_mut().effects = vec![Effect::Shadow {
        dx: 40.0,
        dy: 0.0,
        blur: 0.0,
        color: [0.0, 0.0, 0.0, 1.0],
    }];
    let scene = Scene {
        width: 400,
        height: 400,
        nodes: vec![node],
    };
    let mut r = Renderer::new();
    let half = r.render_scaled(&scene, 0.5);
    assert_eq!((half.canvas_width, half.canvas_height), (200, 200));
    // Rechteck 50..150 × 50..100, Schatten um 20 px (halbe 40) versetzt.
    assert_eq!(half.pixel(60, 75), [255, 0, 0, 255]);
    assert_eq!(half.pixel(160, 75), [0, 0, 0, 255]);
    assert_eq!(half.pixel(175, 75)[3], 0);
}

#[test]
fn gradient_follows_the_element_when_scaled_and_moved() {
    // Verlauf rot → blau über 0..200 eines Rechtecks, das verschoben und halb so groß gerendert wird.
    let mut node = shape(
        path::rect(0.0, 0.0, 200.0, 20.0, 0.0),
        Some(Paint::Linear {
            from: [0.0, 0.0],
            to: [200.0, 0.0],
            stops: vec![(0.0, RED), (1.0, BLUE)],
        }),
    );
    node.common_mut().matrix = [1.0, 0.0, 0.0, 1.0, 100.0, 50.0];
    let img = Renderer::new().render_scaled(
        &Scene {
            width: 400,
            height: 200,
            nodes: vec![node],
        },
        0.5,
    );
    // Halbe Größe: Rechteck bei x 50..150, y 25..35. Links rot, Mitte gemischt, rechts blau.
    let (l, m, r) = (img.pixel(52, 30), img.pixel(100, 30), img.pixel(148, 30));
    assert!(l[0] > 230 && l[2] < 25, "{l:?}");
    assert!(m[0] > 100 && m[2] > 100, "{m:?}");
    assert!(r[2] > 230 && r[0] < 25, "{r:?}");
}
