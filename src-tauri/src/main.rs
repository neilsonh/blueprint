#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use blueprint_core::model::{DocumentInfo, Edits, Handle, Layer, PageOp};
use blueprint_core::print::{Band, Job, Printer, PrinterName, Printing, Started, Step};
use blueprint_core::session::Session;
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use tauri_plugin_opener::OpenerExt;

#[derive(Default)]
struct Requested(Mutex<Vec<String>>);

type Outcome<T> = Result<T, String>;

#[tauri::command(async)]
fn open(session: State<Session>, path: String) -> Outcome<Handle> {
    session.open(&path)
}

#[tauri::command(async)]
fn bytes(session: State<Session>, id: u32) -> Outcome<Response> {
    session.bytes(id).map(Response::new)
}

#[tauri::command(async)]
fn inspect(session: State<Session>, id: u32) -> Outcome<DocumentInfo> {
    session.inspect(id)
}

#[tauri::command(async)]
fn picture(session: State<Session>, id: u32, object: u32) -> Outcome<String> {
    session.picture(id, object)
}

#[tauri::command(async)]
fn overlay(session: State<Session>, layers: Vec<Layer>, path: String) -> Outcome<()> {
    session.overlay(&layers, &path)
}

#[tauri::command(async)]
fn open_link(app: AppHandle, url: String) -> Outcome<()> {
    let scheme = url.split_once(':').map(|(scheme, _)| scheme.to_lowercase()).unwrap_or_default();
    if !["http", "https", "mailto"].contains(&scheme.as_str()) {
        return Err("Blueprint only opens web and email links.".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn close(session: State<Session>, id: u32) {
    session.close(id);
}

#[tauri::command(async)]
fn save(session: State<Session>, id: u32, path: Option<String>, edits: Edits) -> Outcome<Handle> {
    session.save(id, path.as_deref(), &edits)
}

#[tauri::command(async)]
fn change_pages(session: State<Session>, id: u32, edits: Edits, op: PageOp) -> Outcome<()> {
    session.change_pages(id, &edits, &op)
}

#[tauri::command(async)]
fn extract(session: State<Session>, id: u32, edits: Edits, pages: Vec<u32>, path: String) -> Outcome<()> {
    session.extract(id, &edits, &pages, &path)
}

#[tauri::command(async)]
fn copy_pages(session: State<Session>, id: u32, edits: Edits, pages: Vec<u32>) -> Outcome<()> {
    session.copy_pages(id, &edits, &pages)
}

#[tauri::command(async)]
fn printable(session: State<Session>, id: u32, edits: Edits, markups: bool) -> Outcome<Response> {
    session.printable(id, &edits, markups).map(Response::new)
}

#[tauri::command(async)]
fn printers(printing: State<Printing>) -> Outcome<Vec<PrinterName>> {
    printing.printers()
}

#[tauri::command(async)]
fn printer(printing: State<Printing>, name: String, paper: Option<i16>) -> Outcome<Printer> {
    printing.printer(&name, paper)
}

#[tauri::command(async)]
fn printer_properties(window: tauri::WebviewWindow, printing: State<Printing>, name: String, paper: Option<i16>) -> Outcome<Printer> {
    #[cfg(windows)]
    let handle = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
    #[cfg(not(windows))]
    let handle = {
        let _ = window;
        0
    };
    printing.properties(&name, paper, handle)
}

#[tauri::command(async)]
fn start_print(printing: State<Printing>, job: Job) -> Outcome<Started> {
    printing.start(job)
}

#[tauri::command(async)]
fn print_step(printing: State<Printing>, step: String, landscape: Option<bool>) -> Outcome<()> {
    printing.step(match step.as_str() {
        "begin" => Step::Begin { landscape: landscape.unwrap_or(false) },
        "end" => Step::End,
        _ => Step::Finish,
    })
}

#[tauri::command(async)]
fn print_strip(printing: State<Printing>, request: Request) -> Outcome<()> {
    let band: Band = request.headers().get("strip").and_then(|text| serde_json::from_slice(text.as_bytes()).ok()).ok_or("A page strip arrived damaged.")?;
    let InvokeBody::Raw(bits) = request.body() else { return Err("A page strip arrived damaged.".into()) };
    printing.step(Step::Draw(band, bits.clone()))
}

#[tauri::command(async)]
fn cancel_print(printing: State<Printing>) {
    printing.cancel();
}

#[tauri::command(async)]
fn create(session: State<Session>, path: String, width: f64, height: f64, count: u32) -> Outcome<()> {
    session.create(&path, width, height, count)
}

#[tauri::command]
fn user(session: State<Session>) -> String {
    session.user()
}

#[tauri::command(async)]
fn write_text(session: State<Session>, path: String, content: String) -> Outcome<()> {
    session.write_text(&path, &content)
}

#[tauri::command]
fn requested(waiting: State<Requested>) -> Vec<String> {
    std::mem::take(&mut waiting.0.lock().unwrap())
}

fn main() {
    let launched: Vec<String> = std::env::args().skip(1).filter(|arg| arg.to_lowercase().ends_with(".pdf")).collect();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Session::default())
        .manage(Printing::default())
        .manage(Requested(Mutex::new(launched)))
        .invoke_handler(tauri::generate_handler![open, bytes, inspect, picture, overlay, open_link, close, save, change_pages, copy_pages, extract, printable, printers, printer, printer_properties, start_print, print_step, print_strip, cancel_print, create, user, write_text, requested])
        .build(tauri::generate_context!())
        .expect("Blueprint could not start");
    app.run(|handle, event| {
        #[cfg(target_os = "macos")]
        if let RunEvent::Opened { urls } = event {
            let paths = urls.iter().filter_map(|url| url.to_file_path().ok()).map(|path| path.to_string_lossy().into_owned());
            handle.state::<Requested>().0.lock().unwrap().extend(paths);
            let _ = handle.emit("files-requested", ());
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (handle, event);
    });
}
