use super::{Job, Outcome, Printer, PrinterName, Request, Setup, Started};
use std::sync::mpsc::{Receiver, Sender};

const UNAVAILABLE: &str = "Printing works on Windows only.";

pub fn printers() -> Outcome<Vec<PrinterName>> {
    Err(UNAVAILABLE.into())
}

pub fn describe(_: &str, _: Option<Setup>, _: Option<i16>) -> Outcome<Printer> {
    Err(UNAVAILABLE.into())
}

pub fn properties(_: &str, _: Option<Setup>, _: Option<i16>, _: isize) -> Outcome<Option<Setup>> {
    Err(UNAVAILABLE.into())
}

pub fn run(_: &Job, _: Option<Setup>, ready: &Sender<Outcome<Started>>, _: &Receiver<Request>) {
    let _ = ready.send(Err(UNAVAILABLE.into()));
}
