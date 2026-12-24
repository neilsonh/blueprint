use blueprint_core::model::{Edits, PageOp};
use blueprint_core::session::Session;
use lopdf::{Document, Object, Stream, dictionary};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use tempfile::{TempDir, tempdir};

fn drawing(folder: &Path, rotation: i64, modern: bool) -> PathBuf {
    let mut doc = Document::with_version("1.5");
    let root = doc.new_object_id();
    let kids: Vec<Object> = (0..3)
        .map(|_| {
            let content = doc.add_object(Stream::new(dictionary! {}, b"10 10 100 100 re S".to_vec()));
            doc.add_object(dictionary! {
                "Type" => "Page", "Parent" => root, "Contents" => content,
                "MediaBox" => vec![20.into(), 30.into(), 620.into(), 430.into()], "Rotate" => rotation,
            })
            .into()
        })
        .collect();
    doc.objects.insert(root, dictionary! { "Type" => "Pages", "Count" => 3, "Kids" => kids }.into());
    let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => root, "PageLabels" => labels() });
    doc.trailer.set("Root", catalog);
    let path = folder.join("drawing.pdf");
    if modern {
        let mut bytes = Vec::new();
        doc.save_modern(&mut bytes).unwrap();
        fs::write(&path, bytes).unwrap();
    } else {
        doc.save(&path).unwrap();
    }
    path
}

fn labels() -> lopdf::Dictionary {
    let named = |name: &str| dictionary! { "P" => Object::string_literal(name) };
    dictionary! { "Nums" => vec![0.into(), named("A-101").into(), 1.into(), named("A-102").into(), 2.into(), named("A-103").into()] }
}

fn labels_in(bytes: &[u8]) -> Vec<String> {
    let doc = Document::load_mem(bytes).unwrap();
    let nums = doc.catalog().unwrap().get(b"PageLabels").unwrap().as_dict().unwrap().get(b"Nums").unwrap().as_array().unwrap().clone();
    nums.chunks(2)
        .map(|pair| {
            let style = pair[1].as_dict().unwrap();
            style.get(b"P").map_or_else(|_| style.get(b"St").unwrap().as_i64().unwrap().to_string(), |name| String::from_utf8_lossy(name.as_str().unwrap()).into_owned())
        })
        .collect()
}

fn edits(value: Value) -> Edits {
    serde_json::from_value(value).unwrap()
}

fn rectangle(page: u32, x: f64) -> Value {
    json!({
        "id": format!("m{page}-{x}"), "page": page, "subtype": "Square", "bounds": { "x": x, "y": 40, "width": 80, "height": 50 },
        "color": "#ff0000", "width": 2, "opacity": 1, "subject": "Rectangle", "author": "A", "contents": "Ünïcode “note”",
        "created": "D:20260101000000Z", "modified": "D:20260101000000Z", "data": "{\"kind\":\"rectangle\"}",
        "ops": [{ "op": "path", "d": [["M", [x, 40]], ["L", [x + 80.0, 90]]], "stroke": "#ff0000", "width": 2 }],
    })
}

fn open(path: &Path) -> (Session, u32) {
    let session = Session::default();
    let id = session.open(path.to_str().unwrap()).unwrap().id;
    (session, id)
}

fn setup(rotation: i64, modern: bool) -> (TempDir, PathBuf) {
    let folder = tempdir().unwrap();
    let path = drawing(folder.path(), rotation, modern);
    (folder, path)
}

#[test]
fn markups_come_back_in_place_on_every_rotation_and_file_style() {
    for rotation in [0, 90, 180, 270] {
        for modern in [false, true] {
            let (_folder, path) = setup(rotation, modern);
            let before = fs::read(&path).unwrap();
            let (session, id) = open(&path);
            session.save(id, None, &edits(json!({ "markups": [rectangle(2, 60.0)] }))).unwrap();
            assert!(fs::read(&path).unwrap().starts_with(&before));
            let (session, id) = open(&path);
            let info = session.inspect(id).unwrap();
            assert_eq!(info.pages.len(), 3);
            assert_eq!(info.pages[1].width, if rotation % 180 == 0 { 600.0 } else { 400.0 });
            let [note] = info.annotations.as_slice() else { panic!("{rotation} {modern}") };
            let rect = note.rect.unwrap();
            assert_eq!(note.page, 2);
            assert!((rect.x - 59.0).abs() < 0.01 && (rect.y - 39.0).abs() < 0.01 && (rect.width - 82.0).abs() < 0.01, "{rotation} {rect:?}");
            assert_eq!(note.contents, "Ünïcode “note”");
            assert_eq!(note.data.as_deref(), Some("{\"kind\":\"rectangle\"}"));
        }
    }
}

#[test]
fn saving_twice_never_doubles_markups() {
    let (_folder, path) = setup(0, true);
    let (session, id) = open(&path);
    let first = edits(json!({ "markups": [rectangle(1, 60.0)] }));
    session.save(id, None, &first).unwrap();
    session.save(id, None, &edits(json!({ "markups": [rectangle(1, 60.0), rectangle(1, 200.0)] }))).unwrap();
    let (session, id) = open(&path);
    let notes = session.inspect(id).unwrap().annotations;
    assert_eq!(notes.len(), 2);
    session.save(id, None, &edits(json!({ "removed": [notes[0].object] }))).unwrap();
    let (session, id) = open(&path);
    assert_eq!(session.inspect(id).unwrap().annotations.len(), 1);
}

#[test]
fn page_scales_are_kept_and_cleared() {
    let (_folder, path) = setup(0, false);
    let scale = json!({ "label": "1/8\" = 1'-0\"", "feetPerPoint": 0.1111 });
    let (session, id) = open(&path);
    session.save(id, None, &edits(json!({ "scales": { "1": scale } }))).unwrap();
    let (session, id) = open(&path);
    assert_eq!(session.inspect(id).unwrap().pages[0].scale, Some(scale));
    session.save(id, None, &edits(json!({ "scales": { "1": null } }))).unwrap();
    let (session, id) = open(&path);
    assert_eq!(session.inspect(id).unwrap().pages[0].scale, None);
}

#[test]
fn refuses_to_overwrite_a_file_someone_else_changed() {
    let (folder, path) = setup(0, false);
    let (session, id) = open(&path);
    std::thread::sleep(std::time::Duration::from_millis(20));
    let theirs = [fs::read(&path).unwrap(), b"\n".to_vec()].concat();
    fs::write(&path, &theirs).unwrap();
    let mine = edits(json!({ "markups": [rectangle(1, 60.0)] }));
    assert!(session.save(id, None, &mine).unwrap_err().contains("changed on disk"));
    assert_eq!(fs::read(&path).unwrap(), theirs);
    let copy = folder.path().join("copy.pdf");
    assert_eq!(session.save(id, copy.to_str(), &mine).unwrap().name, "copy.pdf");
    session.save(id, None, &mine).unwrap();
    assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 2);
}

#[test]
fn rotating_deleting_and_extracting_keep_markups_on_their_page() {
    let (folder, path) = setup(0, true);
    let (session, id) = open(&path);
    let marked = edits(json!({ "markups": [rectangle(3, 60.0)] }));
    session.change_pages(id, &marked, &PageOp::Delete { pages: vec![1] }).unwrap();
    session.change_pages(id, &Edits::default(), &PageOp::Rotate { pages: vec![2], degrees: -90 }).unwrap();
    let info = session.inspect(id).unwrap();
    assert_eq!((info.pages.len(), info.pages[1].width), (2, 400.0));
    assert_eq!(info.annotations[0].page, 2);
    assert!(session.change_pages(id, &Edits::default(), &PageOp::Delete { pages: vec![1, 2] }).is_err());
    let piece = folder.path().join("piece.pdf");
    session.extract(id, &Edits::default(), &[2], piece.to_str().unwrap()).unwrap();
    let (session, id) = open(&piece);
    let info = session.inspect(id).unwrap();
    assert_eq!((info.pages.len(), info.annotations.len()), (1, 1));
}

#[test]
fn a_file_that_is_not_a_pdf_is_an_error_not_a_crash() {
    let folder = tempdir().unwrap();
    let path = folder.path().join("notes.pdf");
    fs::write(&path, "hello").unwrap();
    let (session, id) = open(&path);
    assert!(session.inspect(id).is_err());
    assert!(session.save(id, None, &edits(json!({ "markups": [rectangle(1, 1.0)] }))).is_err());
    assert_eq!(fs::read(&path).unwrap(), b"hello");
}

#[test]
fn sheet_names_stay_with_their_sheets() {
    let (folder, path) = setup(0, false);
    let (session, id) = open(&path);
    session.change_pages(id, &Edits::default(), &PageOp::Insert { after: 1, width: 300.0, height: 200.0, count: 1 }).unwrap();
    let info = session.inspect(id).unwrap();
    assert_eq!(info.pages.iter().map(|page| page.width).collect::<Vec<_>>(), [600.0, 300.0, 600.0, 600.0]);
    assert_eq!(labels_in(&session.bytes(id).unwrap()), ["A-101", "2", "A-102", "A-103"]);
    session.change_pages(id, &Edits::default(), &PageOp::Delete { pages: vec![1, 2] }).unwrap();
    assert_eq!(labels_in(&session.bytes(id).unwrap()), ["A-102", "A-103"]);
    let piece = folder.path().join("piece.pdf");
    session.extract(id, &Edits::default(), &[2], piece.to_str().unwrap()).unwrap();
    assert_eq!(labels_in(&fs::read(piece).unwrap()), ["A-103"]);
}

#[test]
fn flattening_moves_markups_into_the_page() {
    for rotation in [0, 90] {
        let (_folder, path) = setup(rotation, true);
        let (session, id) = open(&path);
        let marked = edits(json!({ "markups": [rectangle(1, 60.0), rectangle(2, 60.0)] }));
        session.change_pages(id, &marked, &PageOp::Flatten { pages: vec![1] }).unwrap();
        assert_eq!(session.inspect(id).unwrap().annotations.iter().map(|note| note.page).collect::<Vec<_>>(), [2]);
        let doc = Document::load_mem(&session.bytes(id).unwrap()).unwrap();
        let page = doc.get_pages()[&1];
        let content = String::from_utf8(doc.get_page_content(page)).unwrap();
        assert!(content.contains("10 10 100 100 re S") && content.contains("q 1.000000 0 0 1.000000 0.0000 0.0000 cm /BPFlat"), "{content}");
    }
}

#[test]
fn a_new_pdf_has_the_size_and_pages_asked_for() {
    let folder = tempdir().unwrap();
    let path = folder.path().join("new.pdf");
    Session::default().create(path.to_str().unwrap(), 3024.0, 2160.0, 2).unwrap();
    let (session, id) = open(&path);
    let info = session.inspect(id).unwrap();
    assert_eq!((info.pages.len(), info.pages[0].width, info.pages[1].height), (2, 3024.0, 2160.0));
}

#[test]
fn new_sheet_names_are_saved_and_can_be_reset() {
    for modern in [false, true] {
        let (_folder, path) = setup(0, modern);
        let (session, id) = open(&path);
        session.save(id, None, &edits(json!({ "labels": ["A-1 – PLAN", "2", "C"] }))).unwrap();
        let named = labels_in(&fs::read(&path).unwrap());
        assert_eq!((named.len(), named[1].as_str(), named[2].as_str()), (3, "2", "C"));
        session.save(id, None, &edits(json!({ "labels": ["1", "2", "3"] }))).unwrap();
        let doc = Document::load_mem(&fs::read(&path).unwrap()).unwrap();
        assert!(!doc.catalog().unwrap().has(b"PageLabels"));
    }
}

#[test]
fn copied_and_inserted_pages_bring_their_markups_and_names() {
    let (folder, path) = setup(90, true);
    let (session, id) = open(&path);
    let marked = edits(json!({ "markups": [rectangle(2, 60.0)] }));
    assert!(session.change_pages(id, &marked, &PageOp::Paste { after: 0, path: None }).is_err());
    session.copy_pages(id, &marked, &[2]).unwrap();
    session.change_pages(id, &marked, &PageOp::Paste { after: 3, path: None }).unwrap();
    let info = session.inspect(id).unwrap();
    assert_eq!(info.annotations.iter().map(|note| note.page).collect::<Vec<_>>(), [2, 4]);
    assert_eq!((info.pages[3].width, info.pages[3].height), (info.pages[0].width, info.pages[0].height));
    assert_eq!(labels_in(&session.bytes(id).unwrap()), ["A-101", "A-102", "A-103", "A-102"]);
    let other = folder.path().join("other.pdf");
    session.create(other.to_str().unwrap(), 300.0, 200.0, 2).unwrap();
    session.change_pages(id, &Edits::default(), &PageOp::Paste { after: 0, path: Some(other.to_str().unwrap().into()) }).unwrap();
    let info = session.inspect(id).unwrap();
    assert_eq!((info.pages.len(), info.pages[1].width), (6, 300.0));
    assert_eq!(info.annotations.iter().map(|note| note.page).collect::<Vec<_>>(), [4, 6]);
    assert_eq!(labels_in(&session.bytes(id).unwrap()), ["1", "2", "A-101", "A-102", "A-103", "A-102"]);
}
