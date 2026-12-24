#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use blueprint_core::model::{DocumentInfo, Edits, Handle, PageOp};
use blueprint_core::session::Session;
use std::sync::Mutex;
use tauri::ipc::Response;
use tauri::{Emitter, Manager, RunEvent, State};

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
        .manage(Session::default())
        .manage(Requested(Mutex::new(launched)))
        .invoke_handler(tauri::generate_handler![open, bytes, inspect, close, save, change_pages, copy_pages, extract, create, user, write_text, requested])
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
