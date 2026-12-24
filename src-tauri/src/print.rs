use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::mpsc::{Receiver, Sender, channel};

#[cfg(windows)]
mod gdi;
#[cfg(not(windows))]
#[path = "print/elsewhere.rs"]
mod gdi;

pub type Outcome<T> = Result<T, String>;
pub const CANCELLED: &str = "cancelled";

#[derive(Debug, Clone, Serialize)]
pub struct PrinterName {
    pub name: String,
    pub preferred: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Paper {
    pub id: i16,
    pub name: String,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Area {
    pub dpi_x: i32,
    pub dpi_y: i32,
    pub paper_width: i32,
    pub paper_height: i32,
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Areas {
    pub portrait: Area,
    pub landscape: Area,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Sides {
    One,
    Long,
    Short,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Printer {
    pub papers: Vec<Paper>,
    pub paper: Option<i16>,
    pub color: bool,
    pub can_color: bool,
    pub can_duplex: bool,
    pub sides: Sides,
    pub copies: u32,
    pub areas: Areas,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Job {
    pub printer: String,
    pub title: String,
    pub paper: Option<i16>,
    pub copies: u32,
    pub collate: bool,
    pub sides: Sides,
    pub color: bool,
    #[serde(default)]
    pub output: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Started {
    pub repeat: u32,
    pub jpeg: bool,
    pub areas: Areas,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Ink {
    Mono,
    Gray,
    Color,
    Jpeg,
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Band {
    pub ink: Ink,
    pub columns: u32,
    pub rows: u32,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

pub enum Step {
    Begin { landscape: bool },
    Draw(Band, Vec<u8>),
    End,
    Finish,
}

type Request = (Step, Sender<Outcome<()>>);
type Setup = Vec<u64>;

#[derive(Default)]
pub struct Printing {
    setups: Mutex<HashMap<String, Setup>>,
    running: Mutex<Option<Sender<Request>>>,
}

impl Band {
    pub fn header(&self, bytes: usize) -> Outcome<Vec<u8>> {
        let (bits, compression, colors) = match self.ink {
            Ink::Mono => (1u16, 0u32, 2u32),
            Ink::Gray => (8, 0, 256),
            Ink::Color => (24, 0, 0),
            Ink::Jpeg => (0, 4, 0),
        };
        let row = (u64::from(self.columns) * u64::from(bits)).div_ceil(32) * 4;
        let sound = self.columns > 0 && self.rows > 0 && i32::try_from(self.columns).is_ok() && i32::try_from(self.rows).is_ok();
        if !sound || bytes == 0 || (self.ink != Ink::Jpeg && row * u64::from(self.rows) != bytes as u64) {
            return Err("A page strip arrived damaged.".into());
        }
        let mut out = Vec::with_capacity(40 + 4 * colors as usize);
        for value in [40, self.columns, self.rows, 1 | u32::from(bits) << 16, compression, bytes as u32, 0, 0, colors, colors] {
            out.extend_from_slice(&value.to_le_bytes());
        }
        for shade in 0..colors {
            let level = (shade * 255 / (colors - 1)) as u8;
            out.extend_from_slice(&[level, level, level, 0]);
        }
        Ok(out)
    }
}

impl Printing {
    fn setup(&self, name: &str) -> Option<Setup> {
        self.setups.lock().unwrap().get(name).cloned()
    }

    pub fn printers(&self) -> Outcome<Vec<PrinterName>> {
        gdi::printers()
    }

    pub fn printer(&self, name: &str, paper: Option<i16>) -> Outcome<Printer> {
        gdi::describe(name, self.setup(name), paper)
    }

    pub fn properties(&self, name: &str, paper: Option<i16>, window: isize) -> Outcome<Printer> {
        if let Some(setup) = gdi::properties(name, self.setup(name), paper, window)? {
            self.setups.lock().unwrap().insert(name.into(), setup);
            return self.printer(name, None);
        }
        self.printer(name, paper)
    }

    pub fn start(&self, job: Job) -> Outcome<Started> {
        let mut running = self.running.lock().unwrap();
        if running.is_some() {
            return Err("Another print is still running.".into());
        }
        let setup = self.setup(&job.printer);
        let (steps, inbox): (Sender<Request>, Receiver<Request>) = channel();
        let (ready, opened) = channel();
        std::thread::spawn(move || gdi::run(&job, setup, &ready, &inbox));
        let started = opened.recv().map_err(|_| "The printer stopped responding.")??;
        *running = Some(steps);
        Ok(started)
    }

    pub fn step(&self, step: Step) -> Outcome<()> {
        let steps = self.running.lock().unwrap().clone().ok_or(CANCELLED)?;
        let last = matches!(step, Step::Finish);
        let (reply, answer) = channel();
        let sent = steps.send((step, reply)).map_err(|_| CANCELLED.to_string());
        let result = sent.and_then(|()| answer.recv().unwrap_or_else(|_| Err(CANCELLED.into())));
        if last || result.is_err() {
            self.cancel();
        }
        result
    }

    pub fn cancel(&self) {
        self.running.lock().unwrap().take();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_must_match_their_size() {
        let band = |ink, columns, rows| Band { ink, columns, rows, x: 0, y: 0, width: 1, height: 1 };
        assert_eq!(band(Ink::Mono, 33, 2).header(16).unwrap().len(), 48);
        assert_eq!(band(Ink::Gray, 5, 2).header(16).unwrap().len(), 40 + 1024);
        assert_eq!(band(Ink::Color, 3, 2).header(24).unwrap()[14], 24);
        assert!(band(Ink::Color, 3, 2).header(18).is_err());
        assert!(band(Ink::Jpeg, 3, 0).header(18).is_err());
    }
}
