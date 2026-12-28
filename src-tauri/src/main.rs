#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use blueprint_core::model::{ComposedPage, DocumentInfo, Edits, Handle, Layer, PageOp, Reopened, Rescued};
use blueprint_core::print::{Band, Job, Printer, PrinterName, Printing, Started, Step};
use blueprint_core::session::Session;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use tauri_plugin_opener::OpenerExt;

#[derive(Default)]
struct Requested(Mutex<Vec<String>>);

type Outcome<T> = Result<T, String>;

#[cfg(windows)]
fn handle_of(window: &tauri::WebviewWindow) -> Outcome<isize> {
    Ok(window.hwnd().map_err(|error| error.to_string())?.0 as isize)
}

#[cfg(not(windows))]
fn handle_of(_window: &tauri::WebviewWindow) -> Outcome<isize> {
    Ok(0)
}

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
    printing.properties(&name, paper, handle_of(&window)?)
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
fn keep(session: State<Session>, id: u32, state: String) -> Outcome<()> {
    session.keep(id, state)
}

#[tauri::command(async)]
fn keep_picture(session: State<Session>, id: u32, picture: String, data: String) -> Outcome<()> {
    session.keep_picture(id, &picture, &data)
}

#[tauri::command(async)]
fn forget(session: State<Session>, id: u32) {
    session.forget(id);
}

#[tauri::command(async)]
fn recoverable(session: State<Session>) -> Vec<Rescued> {
    session.recoverable()
}

#[tauri::command(async)]
fn recover(session: State<Session>, key: String) -> Outcome<Reopened> {
    session.recover(&key)
}

#[tauri::command(async)]
fn discard(session: State<Session>, key: String) -> Outcome<()> {
    session.discard(&key)
}

fn header<T: serde::de::DeserializeOwned>(request: &Request, name: &str) -> Outcome<T> {
    request.headers().get(name).and_then(|value| serde_json::from_slice(value.as_bytes()).ok()).ok_or_else(|| "The file arrived damaged.".into())
}

#[tauri::command(async)]
fn repair(session: State<Session>, request: Request) -> Outcome<()> {
    let id: u32 = header(&request, "id")?;
    let pages: usize = header(&request, "pages")?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err("The repaired file arrived damaged.".into()) };
    session.repair(id, bytes, pages)
}

#[tauri::command(async)]
fn write_file(session: State<Session>, request: Request) -> Outcome<()> {
    let path: String = header(&request, "path")?;
    let fresh: bool = header(&request, "fresh")?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err("The file arrived damaged.".into()) };
    session.write_file(&path, bytes, fresh)
}

#[tauri::command(async)]
fn compose(session: State<Session>, path: String, sheets: Vec<ComposedPage>, pictures: BTreeMap<String, String>) -> Outcome<()> {
    session.compose(&path, &sheets, &pictures)
}

#[tauri::command(async)]
fn page_count(session: State<Session>, path: String) -> Outcome<u32> {
    session.page_count(&path)
}

#[tauri::command(async)]
fn email(window: tauri::WebviewWindow, session: State<Session>, id: u32, edits: Edits, pages: Option<Vec<u32>>) -> Outcome<()> {
    session.email(id, &edits, pages.as_deref(), handle_of(&window)?)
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

fn pdfs(args: impl IntoIterator<Item = String>, folder: &Path) -> Vec<String> {
    args.into_iter().skip(1).filter(|arg| arg.to_lowercase().ends_with(".pdf")).map(|arg| folder.join(arg).to_string_lossy().into_owned()).collect()
}

fn take_in(app: &AppHandle, paths: Vec<String>) {
    app.state::<Requested>().0.lock().unwrap().extend(paths);
    let _ = app.emit("files-requested", ());
}

fn main() {
    let launched = pdfs(std::env::args(), &std::env::current_dir().unwrap_or_default());
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, folder| {
            take_in(app, pdfs(args, Path::new(&folder)));
            if let Some(window) = app.get_webview_window("main") {
                if window.is_minimized().unwrap_or(false) {
                    let _ = window.unminimize();
                }
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Session::default())
        .setup(|app| {
            let folder = app.path().app_local_data_dir()?.join("recovery");
            app.state::<Session>().recover_in(folder);
            Ok(())
        })
        .manage(Printing::default())
        .manage(Requested(Mutex::new(launched)))
        .invoke_handler(tauri::generate_handler![open, bytes, inspect, picture, overlay, open_link, close, save, change_pages, copy_pages, extract, printable, printers, printer, printer_properties, start_print, print_step, print_strip, cancel_print, keep, keep_picture, forget, recoverable, recover, discard, repair, write_file, compose, page_count, email, create, user, write_text, requested])
        .build(tauri::generate_context!())
        .expect("Blueprint could not start");
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            handle.state::<Session>().finish();
        }
        #[cfg(target_os = "macos")]
        if let RunEvent::Opened { urls } = event {
            take_in(handle, urls.iter().filter_map(|url| url.to_file_path().ok()).map(|path| path.to_string_lossy().into_owned()).collect());
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (handle, event);
    });
}
