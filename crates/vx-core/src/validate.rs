//! Invarianten des Projektmodells.
//!
//! `validate` sammelt alle Verstöße statt beim ersten abzubrechen, damit beim Laden einer
//! beschädigten Datei eine vollständige Liste angezeigt werden kann. Im Debug-Build läuft die
//! Prüfung zusätzlich nach jedem Bearbeitungsbefehl.

use crate::PROJECT_SCHEMA_VERSION;
use crate::model::{
    Clip, Keyframe, MediaAsset, MediaKind, PROJECT_FORMAT, Param, ProjectFile, Sequence,
    StreamKind, TimeMap, Track, TrackKind,
};
use crate::time::Flicks;
use std::collections::{BTreeMap, HashSet};
use std::fmt;

/// Ein einzelner Verstoß mit Fundstelle (z. B. `sequences.s_main.tracks.t_v1.clips.c_01`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidationIssue {
    pub path: String,
    pub kind: IssueKind,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IssueKind {
    WrongFormat(String),
    UnsupportedSchemaVersion(u32),
    MapKeyMismatch {
        key: String,
        id: String,
    },
    DuplicateId(String),
    MissingRootSequence(String),
    InvalidSequenceFormat(&'static str),
    UnknownMedia(String),
    StreamNotInMedia(StreamKind),
    ClipOnWrongTrackKind,
    NonPositiveDuration,
    NegativeStart,
    ClipsOverlap {
        previous: String,
    },
    InvalidSpeed,
    SourceOutOfRange,
    KeyframesNotSorted,
    UnknownTransitionClip(String),
    TransitionClipsNotAdjacent,
    /// Eingebetteter Ton ohne deckungsgleichen, verknüpften Videoclip.
    EmbeddedAudioNotAligned,
    /// Titelbild: Zeit negativ bzw. Medium fehlt oder ist kein Bild.
    InvalidCover,
}

impl fmt::Display for ValidationIssue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {:?}", self.path, self.kind)
    }
}

pub fn validate(project: &ProjectFile) -> Result<(), Vec<ValidationIssue>> {
    let mut v = Validator::default();
    v.project(project);
    if v.issues.is_empty() {
        Ok(())
    } else {
        Err(v.issues)
    }
}

#[derive(Default)]
struct Validator {
    issues: Vec<ValidationIssue>,
    /// IDs müssen projektweit eindeutig sein: Befehle und Auswahl adressieren Objekte nur per ID.
    seen_ids: HashSet<String>,
}

impl Validator {
    fn issue(&mut self, path: impl Into<String>, kind: IssueKind) {
        self.issues.push(ValidationIssue {
            path: path.into(),
            kind,
        });
    }

    fn unique_id(&mut self, path: &str, id: &str) {
        if !self.seen_ids.insert(id.to_owned()) {
            self.issue(path, IssueKind::DuplicateId(id.to_owned()));
        }
    }

    fn project(&mut self, p: &ProjectFile) {
        if p.format != PROJECT_FORMAT {
            self.issue("format", IssueKind::WrongFormat(p.format.clone()));
        }
        if p.schema_version != PROJECT_SCHEMA_VERSION {
            self.issue(
                "schemaVersion",
                IssueKind::UnsupportedSchemaVersion(p.schema_version),
            );
        }
        self.unique_id("id", &p.id);

        for (key, media) in &p.media {
            let path = format!("media.{key}");
            if *key != media.id {
                self.issue(
                    &path,
                    IssueKind::MapKeyMismatch {
                        key: key.clone(),
                        id: media.id.clone(),
                    },
                );
            }
            self.unique_id(&path, &media.id);
        }

        if !p.sequences.contains_key(&p.root_sequence_id) {
            self.issue(
                "rootSequenceId",
                IssueKind::MissingRootSequence(p.root_sequence_id.clone()),
            );
        }
        for (key, seq) in &p.sequences {
            let path = format!("sequences.{key}");
            if *key != seq.id {
                self.issue(
                    &path,
                    IssueKind::MapKeyMismatch {
                        key: key.clone(),
                        id: seq.id.clone(),
                    },
                );
            }
            self.sequence(&path, seq, &p.media);
        }
    }

    fn sequence(&mut self, path: &str, seq: &Sequence, media: &BTreeMap<String, MediaAsset>) {
        self.unique_id(path, &seq.id);
        let f = &seq.format;
        if f.width == 0 || f.height == 0 {
            self.issue(
                format!("{path}.format"),
                IssueKind::InvalidSequenceFormat("size is zero"),
            );
        }
        // 4:2:0-Encoder (H.264/HEVC) verlangen gerade Kantenlängen.
        if !f.width.is_multiple_of(2) || !f.height.is_multiple_of(2) {
            self.issue(
                format!("{path}.format"),
                IssueKind::InvalidSequenceFormat("size must be even"),
            );
        }
        if f.sample_rate == 0 {
            self.issue(
                format!("{path}.format"),
                IssueKind::InvalidSequenceFormat("sample rate is zero"),
            );
        }
        for m in &seq.markers {
            self.unique_id(&format!("{path}.markers.{}", m.id), &m.id);
        }
        let cover_ok = match &seq.cover {
            None => true,
            Some(crate::model::Cover::Frame { t }) => t.0 >= 0,
            Some(crate::model::Cover::Image { media_id }) => media
                .get(media_id)
                .is_some_and(|m| m.kind == crate::model::MediaKind::Image),
        };
        if !cover_ok {
            self.issue(format!("{path}.cover"), IssueKind::InvalidCover);
        }
        for track in &seq.tracks {
            self.track(&format!("{path}.tracks.{}", track.id), track, media);
        }
        self.embedded_audio(path, seq);
    }

    /// Eingebetteter Ton muss deckungsgleich zu einem verknüpften Videoclip liegen, sonst wäre die
    /// kombinierte Darstellung (ein Clip in der Timeline) falsch.
    fn embedded_audio(&mut self, path: &str, seq: &Sequence) {
        let mut video: BTreeMap<&str, (Flicks, Flicks)> = BTreeMap::new();
        for track in seq.tracks.iter().filter(|t| t.kind == TrackKind::Video) {
            for clip in &track.clips {
                if let Clip::Media(m) = clip
                    && let Some(group) = &m.base.link_group
                {
                    video.insert(group, (m.base.start, m.base.duration));
                }
            }
        }
        for track in seq.tracks.iter().filter(|t| t.kind == TrackKind::Audio) {
            for clip in &track.clips {
                let Clip::Media(m) = clip else { continue };
                if !m.embedded {
                    continue;
                }
                let aligned = m
                    .base
                    .link_group
                    .as_deref()
                    .and_then(|g| video.get(g))
                    .is_some_and(|&(s, d)| s == m.base.start && d == m.base.duration);
                if !aligned {
                    self.issue(
                        format!("{path}.tracks.{}.clips.{}", track.id, m.base.id),
                        IssueKind::EmbeddedAudioNotAligned,
                    );
                }
            }
        }
    }

    fn track(&mut self, path: &str, track: &Track, media: &BTreeMap<String, MediaAsset>) {
        self.unique_id(path, &track.id);
        for e in &track.effects {
            self.unique_id(&format!("{path}.effects.{}", e.id), &e.id);
            self.params(&format!("{path}.effects.{}", e.id), &e.params);
        }

        let mut previous: Option<(&str, Flicks)> = None; // (ID, Ende) des Vorgänger-Clips
        for clip in &track.clips {
            let base = clip.base();
            let cpath = format!("{path}.clips.{}", base.id);
            self.unique_id(&cpath, &base.id);
            for m in &base.markers {
                self.unique_id(&format!("{cpath}.markers.{}", m.id), &m.id);
            }
            if base.duration <= Flicks::ZERO {
                self.issue(&cpath, IssueKind::NonPositiveDuration);
            }
            if base.start < Flicks::ZERO {
                self.issue(&cpath, IssueKind::NegativeStart);
            }
            // Prüft Sortierung und Überlappung in einem Schritt.
            if let Some((prev_id, prev_end)) = previous
                && base.start < prev_end
            {
                self.issue(
                    &cpath,
                    IssueKind::ClipsOverlap {
                        previous: prev_id.to_owned(),
                    },
                );
            }
            previous = Some((&base.id, base.start + base.duration));

            for e in &base.effects {
                let epath = format!("{cpath}.effects.{}", e.id);
                self.unique_id(&epath, &e.id);
                self.params(&epath, &e.params);
            }
            self.clip_content(&cpath, clip, track.kind, media);
        }

        for t in &track.transitions {
            let tpath = format!("{path}.transitions.{}", t.id);
            self.unique_id(&tpath, &t.id);
            self.unique_id(&format!("{tpath}.effect"), &t.effect.id);
            if t.duration <= Flicks::ZERO {
                self.issue(&tpath, IssueKind::NonPositiveDuration);
            }
            let find = |id: &str| track.clips.iter().position(|c| c.base().id == id);
            match (find(&t.from_clip_id), find(&t.to_clip_id)) {
                (Some(a), Some(b)) => {
                    let (from, to) = (track.clips[a].base(), track.clips[b].base());
                    if b != a + 1 || from.start + from.duration != to.start {
                        self.issue(&tpath, IssueKind::TransitionClipsNotAdjacent);
                    }
                }
                (from, to) => {
                    for (found, id) in [(from, &t.from_clip_id), (to, &t.to_clip_id)] {
                        if found.is_none() {
                            self.issue(&tpath, IssueKind::UnknownTransitionClip(id.clone()));
                        }
                    }
                }
            }
        }
    }

    fn clip_content(
        &mut self,
        path: &str,
        clip: &Clip,
        track_kind: TrackKind,
        media: &BTreeMap<String, MediaAsset>,
    ) {
        match clip {
            Clip::Generator(g) => {
                if track_kind != TrackKind::Video {
                    self.issue(path, IssueKind::ClipOnWrongTrackKind);
                }
                self.params(path, &g.params);
            }
            Clip::Media(m) => {
                let expected = match m.stream {
                    StreamKind::Video => TrackKind::Video,
                    StreamKind::Audio => TrackKind::Audio,
                };
                if track_kind != expected {
                    self.issue(path, IssueKind::ClipOnWrongTrackKind);
                }
                let Some(asset) = media.get(&m.media_id) else {
                    self.issue(path, IssueKind::UnknownMedia(m.media_id.clone()));
                    return;
                };
                let has_stream = match m.stream {
                    StreamKind::Video => {
                        asset.info.video.is_some() || asset.kind == MediaKind::Image
                    }
                    StreamKind::Audio => asset.info.audio.is_some(),
                };
                if !has_stream {
                    self.issue(path, IssueKind::StreamNotInMedia(m.stream));
                }
                match &m.time_map {
                    // Standbild: nur Bild, Quellstelle innerhalb der Datei.
                    TimeMap::Freeze => {
                        if m.stream != crate::model::StreamKind::Video {
                            self.issue(path, IssueKind::InvalidSpeed);
                        }
                        if asset.kind != MediaKind::Image
                            && (m.source_in < Flicks::ZERO || m.source_in > asset.info.duration)
                        {
                            self.issue(path, IssueKind::SourceOutOfRange);
                        }
                    }
                    TimeMap::Constant { speed } => {
                        if !(speed.is_finite() && *speed > 0.0) {
                            self.issue(path, IssueKind::InvalidSpeed);
                        } else if asset.kind != MediaKind::Image {
                            // Standbilder haben keine Quelldauer und dürfen beliebig lang sein.
                            let used = (m.base.duration.0 as f64 * speed).round() as i64;
                            let end = m.source_in.0.saturating_add(used);
                            if m.source_in < Flicks::ZERO || end > asset.info.duration.0 {
                                self.issue(path, IssueKind::SourceOutOfRange);
                            }
                        }
                    }
                    TimeMap::Curve { points, .. } => {
                        let ok = points.len() >= 2
                            && points.windows(2).all(|w| w[0].x < w[1].x)
                            && points.first().is_some_and(|p| p.x == 0.0)
                            && points.last().is_some_and(|p| p.x == 1.0)
                            && points.iter().all(|p| p.speed.is_finite() && p.speed > 0.0);
                        if !ok {
                            self.issue(path, IssueKind::InvalidSpeed);
                        }
                        if let Some(asset) = media.get(&m.media_id)
                            && asset.kind != MediaKind::Image
                        {
                            let span = crate::timemap::source_span(&m.time_map, m.base.duration);
                            let end = m.source_in.0.saturating_add(span.0);
                            // Kurve rechnet numerisch: ein Flick Rundung ist kein Fehler.
                            if m.source_in < Flicks::ZERO || end > asset.info.duration.0 + 1 {
                                self.issue(path, IssueKind::SourceOutOfRange);
                            }
                        }
                    }
                }
            }
        }
    }

    fn params(&mut self, path: &str, params: &BTreeMap<String, Param>) {
        for (name, param) in params {
            if let Some(kf) = &param.keyframes {
                self.keyframes_sorted(&format!("{path}.params.{name}"), kf);
            }
        }
    }

    fn keyframes_sorted<T>(&mut self, path: &str, keyframes: &[Keyframe<T>]) {
        // Strikt aufsteigend: zwei Keyframes zur selben Zeit wären mehrdeutig.
        if keyframes.windows(2).any(|w| w[0].t >= w[1].t) {
            self.issue(path, IssueKind::KeyframesNotSorted);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Clip, ParamValue, Transition, TransitionAlignment};

    const EXAMPLE: &str = include_str!("../fixtures/example-project.json");

    fn example() -> ProjectFile {
        serde_json::from_str(EXAMPLE).unwrap()
    }

    fn video_track(p: &mut ProjectFile) -> &mut Track {
        p.sequences
            .get_mut("s_main")
            .unwrap()
            .tracks
            .get_mut(0)
            .unwrap()
    }

    fn kinds(p: &ProjectFile) -> Vec<IssueKind> {
        validate(p)
            .unwrap_err()
            .into_iter()
            .map(|i| i.kind)
            .collect()
    }

    /// Zweiter Clip direkt hinter dem ersten (gleiches Medium, neue IDs).
    fn push_second_clip(p: &mut ProjectFile, start: Flicks) {
        let track = video_track(p);
        let mut c = track.clips[0].clone();
        let base = c.base_mut();
        base.id = "c_99".into();
        base.start = start;
        base.duration = Flicks::from_seconds(1);
        base.link_group = None; // eine Kopie gehört nicht zur Verknüpfung des Originals
        base.markers.clear(); // Marker-IDs sind projektweit eindeutig
        for (i, e) in base.effects.iter_mut().enumerate() {
            e.id = format!("e_9{i}");
        }
        track.clips.push(c);
    }

    #[test]
    fn embedded_audio_must_stay_aligned_with_video() {
        let mut p = example();
        video_track(&mut p).clips[0].base_mut().start = Flicks::from_seconds(1);
        assert_eq!(kinds(&p), vec![IssueKind::EmbeddedAudioNotAligned]);
    }

    #[test]
    fn example_is_valid() {
        assert_eq!(validate(&example()), Ok(()));
    }

    #[test]
    fn detects_overlapping_clips() {
        let mut p = example();
        push_second_clip(&mut p, Flicks::from_seconds(4)); // erster Clip läuft bis 5 s
        assert_eq!(
            kinds(&p),
            vec![IssueKind::ClipsOverlap {
                previous: "c_01".into()
            }]
        );
    }

    #[test]
    fn touching_clips_are_fine() {
        let mut p = example();
        push_second_clip(&mut p, Flicks::from_seconds(5));
        assert_eq!(validate(&p), Ok(()));
    }

    #[test]
    fn detects_unsorted_clips() {
        let mut p = example();
        push_second_clip(&mut p, Flicks::from_seconds(6));
        video_track(&mut p).clips.swap(0, 1);
        assert!(kinds(&p).contains(&IssueKind::ClipsOverlap {
            previous: "c_99".into()
        }));
    }

    #[test]
    fn detects_duplicate_ids() {
        let mut p = example();
        video_track(&mut p).clips[0].base_mut().id = "t_a1".into(); // = ID der Audiospur
        assert_eq!(kinds(&p), vec![IssueKind::DuplicateId("t_a1".into())]);
    }

    #[test]
    fn detects_missing_media_and_root() {
        let mut p = example();
        p.media.clear();
        p.root_sequence_id = "nope".into();
        let k = kinds(&p);
        assert!(k.contains(&IssueKind::MissingRootSequence("nope".into())));
        assert!(k.contains(&IssueKind::UnknownMedia("m_01".into())));
    }

    #[test]
    fn freeze_frame_needs_a_video_stream_inside_the_source() {
        let mut p = example();
        // Ein Standbild hat keinen Ton: den (eingebetteten) Ton des Beispiels entfernen.
        for s in p.sequences.values_mut() {
            for t in &mut s.tracks {
                t.clips.retain(
                    |c| !matches!(c, Clip::Media(m) if m.stream == crate::model::StreamKind::Audio),
                );
            }
        }
        if let Clip::Media(m) = &mut video_track(&mut p).clips[0] {
            m.time_map = TimeMap::Freeze;
        }
        assert!(validate(&p).is_ok(), "{:?}", validate(&p));
        if let Clip::Media(m) = &mut video_track(&mut p).clips[0] {
            m.source_in = Flicks::from_seconds(50);
        }
        assert_eq!(kinds(&p), vec![IssueKind::SourceOutOfRange]);
    }

    #[test]
    fn detects_source_beyond_media_end() {
        let mut p = example();
        // Medium ist 12 s lang; 2 s Quell-Offset + 5 s Clip mit Speed 3 = 17 s.
        if let Clip::Media(m) = &mut video_track(&mut p).clips[0] {
            m.time_map = TimeMap::Constant { speed: 3.0 };
        }
        assert_eq!(kinds(&p), vec![IssueKind::SourceOutOfRange]);
    }

    #[test]
    fn detects_invalid_speed_and_duration() {
        let mut p = example();
        if let Clip::Media(m) = &mut video_track(&mut p).clips[0] {
            m.time_map = TimeMap::Constant { speed: 0.0 };
            m.base.duration = Flicks::ZERO;
        }
        let k = kinds(&p);
        assert!(k.contains(&IssueKind::InvalidSpeed));
        assert!(k.contains(&IssueKind::NonPositiveDuration));
    }

    #[test]
    fn detects_clip_on_wrong_track_kind() {
        let mut p = example();
        let seq = p.sequences.get_mut("s_main").unwrap();
        let audio_clip = seq.tracks[1].clips.remove(0);
        seq.tracks[0].clips = vec![audio_clip];
        assert_eq!(kinds(&p), vec![IssueKind::ClipOnWrongTrackKind]);
    }

    #[test]
    fn detects_odd_sequence_size() {
        let mut p = example();
        p.sequences.get_mut("s_main").unwrap().format.width = 1081;
        assert_eq!(
            kinds(&p),
            vec![IssueKind::InvalidSequenceFormat("size must be even")]
        );
    }

    #[test]
    fn detects_unsorted_keyframes() {
        let mut p = example();
        let effect = &mut video_track(&mut p).clips[0].base_mut().effects[1];
        let param = effect.params.get_mut("opacity").unwrap();
        param.keyframes = Some(vec![
            Keyframe {
                t: Flicks(10),
                v: ParamValue::Number(1.0),
                interp: crate::model::Interpolation::Linear,
                ease: None,
            },
            Keyframe {
                t: Flicks(10),
                v: ParamValue::Number(0.0),
                interp: crate::model::Interpolation::Linear,
                ease: None,
            },
        ]);
        assert_eq!(kinds(&p), vec![IssueKind::KeyframesNotSorted]);
    }

    #[test]
    fn transition_needs_adjacent_clips() {
        let mut p = example();
        push_second_clip(&mut p, Flicks::from_seconds(6)); // Lücke von 1 s
        let effect = video_track(&mut p).clips[0].base().effects[1].clone();
        let transition = Transition {
            id: "tr_1".into(),
            from_clip_id: "c_01".into(),
            to_clip_id: "c_99".into(),
            duration: Flicks::from_seconds(1),
            alignment: TransitionAlignment::Center,
            effect: crate::model::EffectInstance {
                id: "e_tr".into(),
                ..effect
            },
        };
        video_track(&mut p).transitions.push(transition);
        assert_eq!(kinds(&p), vec![IssueKind::TransitionClipsNotAdjacent]);

        video_track(&mut p).clips[1].base_mut().start = Flicks::from_seconds(5);
        assert_eq!(validate(&p), Ok(()));
    }
}
