//! Hintergrund-Jobqueue: Priorität, begrenzte Parallelität, Fortschritt, Abbruch.
//!
//! Alles Schwere (Thumbnails, Waveforms, Proxys, Export) läuft hierüber – nie im UI-Thread.
//! Die Queue kennt keine Tauri-Typen; Zustandsänderungen meldet sie an eine `EventSink`,
//! die die App z. B. als Tauri-Event an das Frontend weiterreicht.

use serde::Serialize;
use std::collections::{BinaryHeap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread::JoinHandle;

pub type JobId = u64;

/// Höhere Priorität läuft zuerst; gleiche Priorität in Einreihungsreihenfolge.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Priority {
    /// z. B. Proxys, die noch niemand sieht.
    Background = 0,
    Normal = 1,
    /// Was der Nutzer gerade sieht (sichtbare Thumbnails, Export).
    High = 2,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum JobState {
    Queued,
    Running,
    Done,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobEvent {
    pub id: JobId,
    /// Art des Jobs, z. B. "thumbnail"; dient auch zum gemeinsamen Abbrechen.
    pub kind: String,
    pub label: String,
    /// Frei wählbares Kennzeichen, z. B. der Cache-Schlüssel eines Mediums (leer, wenn unbenutzt).
    pub tag: String,
    pub state: JobState,
    /// 0..1, sofern der Job Fortschritt meldet.
    pub progress: Option<f32>,
    pub error: Option<String>,
}

pub type EventSink = Arc<dyn Fn(JobEvent) + Send + Sync>;

/// Beschreibende Angaben eines Jobs (unverändert über seine Lebenszeit).
#[derive(Debug, Clone)]
struct Meta {
    kind: String,
    label: String,
    tag: String,
}

/// Wird der Arbeitsfunktion übergeben.
pub struct JobContext {
    id: JobId,
    meta: Meta,
    cancel: Arc<AtomicBool>,
    sink: EventSink,
}

impl JobContext {
    /// Lange Jobs prüfen das regelmäßig und brechen dann sauber ab.
    pub fn is_cancelled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }

    pub fn cancel_flag(&self) -> Arc<AtomicBool> {
        self.cancel.clone()
    }

    pub fn progress(&self, value: f32) {
        (self.sink)(event(
            self.id,
            &self.meta,
            JobState::Running,
            Some(value.clamp(0.0, 1.0)),
            None,
        ));
    }
}

pub type Work = Box<dyn FnOnce(&JobContext) -> Result<(), String> + Send>;

struct Queued {
    priority: Priority,
    seq: u64,
    id: JobId,
    meta: Meta,
    cancel: Arc<AtomicBool>,
    work: Work,
}

impl PartialEq for Queued {
    fn eq(&self, other: &Self) -> bool {
        self.priority == other.priority && self.seq == other.seq
    }
}
impl Eq for Queued {}
impl PartialOrd for Queued {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Queued {
    // BinaryHeap ist ein Max-Heap: höchste Priorität, bei Gleichstand kleinste Sequenz zuerst.
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.priority
            .cmp(&other.priority)
            .then_with(|| other.seq.cmp(&self.seq))
    }
}

#[derive(Default)]
struct State {
    queue: BinaryHeap<Queued>,
    running: HashMap<JobId, (String, Arc<AtomicBool>)>,
    next_id: JobId,
    shutdown: bool,
}

struct Inner {
    state: Mutex<State>,
    wake: Condvar,
    sink: EventSink,
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        // Ein panischer Job darf die Queue nicht dauerhaft blockieren.
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

pub struct JobQueue {
    inner: Arc<Inner>,
    workers: Vec<JoinHandle<()>>,
}

fn event(
    id: JobId,
    meta: &Meta,
    state: JobState,
    progress: Option<f32>,
    error: Option<String>,
) -> JobEvent {
    JobEvent {
        id,
        kind: meta.kind.clone(),
        label: meta.label.clone(),
        tag: meta.tag.clone(),
        state,
        progress,
        error,
    }
}

impl JobQueue {
    /// Startet `workers` Hintergrund-Threads (= maximale Parallelität).
    pub fn new(workers: usize, sink: EventSink) -> JobQueue {
        let inner = Arc::new(Inner {
            state: Mutex::new(State::default()),
            wake: Condvar::new(),
            sink,
        });
        let workers = (0..workers.max(1))
            .map(|i| {
                let inner = inner.clone();
                std::thread::Builder::new()
                    .name(format!("vx-job-{i}"))
                    .spawn(move || worker_loop(&inner))
                    .expect("Job-Thread konnte nicht gestartet werden")
            })
            .collect();
        JobQueue { inner, workers }
    }

    pub fn submit(&self, kind: &str, label: &str, priority: Priority, work: Work) -> JobId {
        self.submit_tagged(kind, label, "", priority, work)
    }

    /// Wie `submit`, mit Kennzeichen (`JobEvent::tag`) zur Zuordnung im Frontend.
    pub fn submit_tagged(
        &self,
        kind: &str,
        label: &str,
        tag: &str,
        priority: Priority,
        work: Work,
    ) -> JobId {
        let meta = Meta {
            kind: kind.to_owned(),
            label: label.to_owned(),
            tag: tag.to_owned(),
        };
        let mut st = self.inner.lock();
        st.next_id += 1;
        let id = st.next_id;
        st.queue.push(Queued {
            priority,
            seq: id,
            id,
            meta: meta.clone(),
            cancel: Arc::new(AtomicBool::new(false)),
            work,
        });
        drop(st);
        (self.inner.sink)(event(id, &meta, JobState::Queued, None, None));
        self.inner.wake.notify_one();
        id
    }

    /// Bricht einen Job ab: wartend → sofort entfernt, laufend → Abbruch-Flag gesetzt.
    pub fn cancel(&self, id: JobId) {
        self.cancel_where(|job_id, _| job_id == id);
    }

    /// Bricht alle Jobs einer Art ab (z. B. alle Thumbnails beim Projektwechsel).
    pub fn cancel_kind(&self, kind: &str) {
        self.cancel_where(|_, job_kind| job_kind == kind);
    }

    fn cancel_where(&self, matches: impl Fn(JobId, &str) -> bool) {
        let mut st = self.inner.lock();
        for (id, (kind, flag)) in &st.running {
            if matches(*id, kind) {
                flag.store(true, Ordering::Relaxed);
            }
        }
        let (removed, kept): (Vec<_>, Vec<_>) = std::mem::take(&mut st.queue)
            .into_iter()
            .partition(|q| matches(q.id, &q.meta.kind));
        st.queue = kept.into_iter().collect();
        drop(st);
        for q in removed {
            (self.inner.sink)(event(q.id, &q.meta, JobState::Cancelled, None, None));
        }
    }

    /// Anzahl wartender + laufender Jobs.
    pub fn pending(&self) -> usize {
        let st = self.inner.lock();
        st.queue.len() + st.running.len()
    }
}

impl Drop for JobQueue {
    fn drop(&mut self) {
        {
            let mut st = self.inner.lock();
            st.shutdown = true;
            for (_, flag) in st.running.values() {
                flag.store(true, Ordering::Relaxed);
            }
        }
        self.inner.wake.notify_all();
        for w in self.workers.drain(..) {
            let _ = w.join();
        }
    }
}

fn worker_loop(inner: &Inner) {
    loop {
        let job = {
            let mut st = inner.lock();
            loop {
                if st.shutdown {
                    return;
                }
                if let Some(job) = st.queue.pop() {
                    st.running
                        .insert(job.id, (job.meta.kind.clone(), job.cancel.clone()));
                    break job;
                }
                st = inner.wake.wait(st).unwrap_or_else(|e| e.into_inner());
            }
        };

        let Queued {
            id,
            meta,
            cancel,
            work,
            ..
        } = job;
        (inner.sink)(event(id, &meta, JobState::Running, None, None));
        let ctx = JobContext {
            id,
            meta: meta.clone(),
            cancel: cancel.clone(),
            sink: inner.sink.clone(),
        };
        // Panics im Job dürfen den Worker-Thread nicht beenden.
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(&ctx)))
            .unwrap_or_else(|_| Err("Job ist abgestürzt".to_owned()));
        inner.lock().running.remove(&id);

        let (state, error) = match result {
            _ if cancel.load(Ordering::Relaxed) => (JobState::Cancelled, None),
            Ok(()) => (JobState::Done, None),
            Err(e) => (JobState::Failed, Some(e)),
        };
        (inner.sink)(event(id, &meta, state, None, error));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::mpsc;
    use std::time::Duration;

    fn collecting_sink() -> (EventSink, Arc<Mutex<Vec<JobEvent>>>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let e = events.clone();
        (Arc::new(move |ev| e.lock().unwrap().push(ev)), events)
    }

    fn wait_until(cond: impl Fn() -> bool) {
        for _ in 0..500 {
            if cond() {
                return;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        panic!("Bedingung nicht erreicht");
    }

    /// Blockiert den einzigen Worker, bis `release` gesendet wird.
    fn blocker(q: &JobQueue) -> mpsc::Sender<()> {
        let (tx, rx) = mpsc::channel::<()>();
        q.submit(
            "block",
            "block",
            Priority::High,
            Box::new(move |_| {
                let _ = rx.recv();
                Ok(())
            }),
        );
        tx
    }

    #[test]
    fn runs_by_priority_then_fifo() {
        let (sink, _) = collecting_sink();
        let q = JobQueue::new(1, sink);
        let release = blocker(&q);
        wait_until(|| q.inner.lock().running.len() == 1);

        let order = Arc::new(Mutex::new(Vec::new()));
        for (name, prio) in [
            ("a", Priority::Normal),
            ("b", Priority::Background),
            ("c", Priority::High),
            ("d", Priority::Normal),
        ] {
            let o = order.clone();
            q.submit(
                "t",
                name,
                prio,
                Box::new(move |_| {
                    o.lock().unwrap().push(name);
                    Ok(())
                }),
            );
        }
        release.send(()).unwrap();
        wait_until(|| q.pending() == 0);
        assert_eq!(*order.lock().unwrap(), ["c", "a", "d", "b"]);
    }

    #[test]
    fn respects_parallel_limit() {
        let (sink, _) = collecting_sink();
        let q = JobQueue::new(2, sink);
        let (active, max) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
        for _ in 0..8 {
            let (active, max) = (active.clone(), max.clone());
            q.submit(
                "t",
                "t",
                Priority::Normal,
                Box::new(move |_| {
                    let now = active.fetch_add(1, Ordering::SeqCst) + 1;
                    max.fetch_max(now, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(10));
                    active.fetch_sub(1, Ordering::SeqCst);
                    Ok(())
                }),
            );
        }
        wait_until(|| q.pending() == 0);
        assert_eq!(max.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn cancels_queued_and_running_jobs() {
        let (sink, events) = collecting_sink();
        let q = JobQueue::new(1, sink);
        let running = q.submit(
            "thumb",
            "lang",
            Priority::Normal,
            Box::new(|ctx| {
                while !ctx.is_cancelled() {
                    std::thread::sleep(Duration::from_millis(2));
                }
                Ok(())
            }),
        );
        let queued = q.submit(
            "thumb",
            "wartet",
            Priority::Normal,
            Box::new(|_| panic!("darf nicht laufen")),
        );
        let other = q.submit("other", "bleibt", Priority::Normal, Box::new(|_| Ok(())));
        wait_until(|| q.inner.lock().running.contains_key(&running));

        q.cancel_kind("thumb");
        wait_until(|| q.pending() == 0);

        let final_state = |id| {
            events
                .lock()
                .unwrap()
                .iter()
                .rev()
                .find(|e| e.id == id)
                .map(|e| e.state)
        };
        assert_eq!(final_state(running), Some(JobState::Cancelled));
        assert_eq!(final_state(queued), Some(JobState::Cancelled));
        assert_eq!(final_state(other), Some(JobState::Done));
    }

    #[test]
    fn reports_failures_progress_and_survives_panics() {
        let (sink, events) = collecting_sink();
        let q = JobQueue::new(1, sink);
        let failing = q.submit(
            "t",
            "f",
            Priority::Normal,
            Box::new(|_| Err("kaputt".into())),
        );
        let panicking = q.submit("t", "p", Priority::Normal, Box::new(|_| panic!("boom")));
        let progressing = q.submit(
            "t",
            "ok",
            Priority::Normal,
            Box::new(|ctx| {
                ctx.progress(0.5);
                Ok(())
            }),
        );
        wait_until(|| q.pending() == 0);

        let ev = events.lock().unwrap();
        let last = |id| ev.iter().rev().find(|e| e.id == id).unwrap().clone();
        assert_eq!(
            (last(failing).state, last(failing).error.as_deref()),
            (JobState::Failed, Some("kaputt"))
        );
        assert_eq!(last(panicking).state, JobState::Failed);
        assert_eq!(last(progressing).state, JobState::Done);
        assert!(
            ev.iter()
                .any(|e| e.id == progressing && e.progress == Some(0.5))
        );
    }
}
