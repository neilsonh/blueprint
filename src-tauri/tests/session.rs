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

fn png(alpha: bool) -> String {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, 2, 1);
    encoder.set_color(png::ColorType::Rgba);
    encoder.write_header().unwrap().write_image_data(&[255, 0, 0, if alpha { 128 } else { 255 }, 0, 0, 255, 255]).unwrap();
    STANDARD.encode(out)
}

fn pixels(data: &str) -> Vec<u8> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let mut reader = png::Decoder::new(std::io::Cursor::new(STANDARD.decode(data).unwrap())).read_info().unwrap();
    let mut out = vec![0; reader.output_buffer_size().unwrap()];
    reader.next_frame(&mut out).unwrap();
    out
}

fn placed(kind: &str, extra: Value) -> Value {
    let mut markup = json!({
        "id": kind, "page": 1, "subtype": kind, "bounds": { "x": 50, "y": 40, "width": 80, "height": 40 }, "opacity": 1,
        "created": "D:20260101000000Z", "modified": "D:20260101000000Z", "data": "{}", "ops": [],
    });
    markup.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    markup
}

#[test]
fn pictures_come_back_exactly_as_they_went_in() {
    for (alpha, expected) in [(true, vec![255, 0, 0, 128, 0, 0, 255, 255]), (false, vec![255, 0, 0, 0, 0, 255])] {
        let folder = tempdir().unwrap();
        let path = drawing(folder.path(), 90, false);
        let session = Session::default();
        let id = session.open(path.to_str().unwrap()).unwrap().id;
        let op = json!({ "op": "image", "picture": "p", "x": 50, "y": 40, "width": 80, "height": 40, "turns": 1, "alpha": 1 });
        session.save(id, None, &edits(json!({ "markups": [placed("Stamp", json!({ "picture": png(alpha), "ops": [op] }))] }))).unwrap();
        let again = session.open(path.to_str().unwrap()).unwrap().id;
        let note = session.inspect(again).unwrap().annotations.remove(0);
        assert!(note.picture);
        assert_eq!(pixels(&session.picture(again, note.object).unwrap()), expected);
    }
}

#[test]
fn links_follow_their_page_when_pages_move() {
    let folder = tempdir().unwrap();
    let path = drawing(folder.path(), 0, false);
    let session = Session::default();
    let id = session.open(path.to_str().unwrap()).unwrap().id;
    let links = json!({ "markups": [
        placed("Link", json!({ "target": { "page": 3, "url": null } })),
        placed("Link", json!({ "id": "web", "target": { "page": null, "url": "https://example.com/(a)" } })),
    ] });
    session.change_pages(id, &edits(links), &PageOp::Insert { after: 1, width: 100.0, height: 100.0, count: 2 }).unwrap();
    let targets = |id| session.inspect(id).unwrap().annotations.into_iter().map(|note| (note.target.page, note.target.url)).collect::<Vec<_>>();
    assert_eq!(targets(id), [(Some(5), None), (None, Some("https://example.com/(a)".to_string()))]);
    session.change_pages(id, &Edits::default(), &PageOp::Delete { pages: vec![5] }).unwrap();
    assert_eq!(targets(id)[0], (None, None));
}

#[test]
fn an_overlay_is_one_page_with_a_layer_for_each_sheet() {
    let folder = tempdir().unwrap();
    let path = drawing(folder.path(), 90, true);
    let session = Session::default();
    let id = session.open(path.to_str().unwrap()).unwrap().id;
    let target = folder.path().join("overlay.pdf");
    let layer = |page: u32, color: &str| json!({ "id": id, "page": page, "color": color, "matrix": [1, 0, 0, 1, 0, 0] });
    let layers = serde_json::from_value::<Vec<_>>(json!([layer(1, "#ff0000"), layer(2, "#0000ff"), layer(3, "#00a651")])).unwrap();
    session.overlay(&layers, target.to_str().unwrap()).unwrap();
    let made = session.open(target.to_str().unwrap()).unwrap().id;
    let info = session.inspect(made).unwrap();
    assert_eq!(info.pages.iter().map(|page| (page.width, page.height)).collect::<Vec<_>>(), [(400.0, 600.0)]);
    let doc = Document::load(&target).unwrap();
    let forms = doc.objects.values().filter(|object| object.as_stream().is_ok_and(|stream| matches!(stream.dict.get(b"Subtype"), Ok(Object::Name(name)) if name == b"Form"))).count();
    assert_eq!(forms, 6);
    let bad = serde_json::from_value::<Vec<_>>(json!([layer(9, "#ff0000")])).unwrap();
    assert!(session.overlay(&bad, target.to_str().unwrap()).is_err());
}

fn recovering(folder: &Path) -> Session {
    Session::with_recovery(folder.join("recovery"))
}

#[test]
fn a_crash_leaves_a_copy_that_comes_back_once() {
    let (folder, path) = setup(0, true);
    let crashed = recovering(folder.path());
    let id = crashed.open(path.to_str().unwrap()).unwrap().id;
    crashed.keep(id, "first".into()).unwrap();
    crashed.change_pages(id, &Edits::default(), &PageOp::Delete { pages: vec![1] }).unwrap();
    crashed.keep(id, "second".into()).unwrap();
    crashed.keep_picture(id, "a-1", "cGljdHVyZQ==").unwrap();
    assert!(crashed.keep_picture(id, "../a", "x").is_err());
    let beside = recovering(folder.path());
    assert!(beside.recoverable().is_empty());
    drop(crashed);
    let [found] = &beside.recoverable()[..] else { panic!() };
    assert_eq!((found.name.as_str(), found.path.as_str()), ("drawing.pdf", path.to_str().unwrap()));
    assert!(recovering(folder.path()).recoverable().is_empty());
    let back = beside.recover(&found.key).unwrap();
    assert_eq!(back.state, "second");
    assert_eq!(back.pictures["a-1"], "cGljdHVyZQ==");
    assert_eq!(beside.inspect(back.handle.id).unwrap().pages.len(), 2);
    beside.discard(&found.key).unwrap();
    assert!(beside.recoverable().is_empty());
    beside.save(back.handle.id, None, &Edits::default()).unwrap();
    assert_eq!(Document::load(&path).unwrap().get_pages().len(), 2);
    beside.finish();
    assert_eq!(fs::read_dir(folder.path().join("recovery")).unwrap().count(), 0);
}

#[test]
fn a_recovered_file_never_overwrites_a_newer_one() {
    let (folder, path) = setup(0, true);
    let crashed = recovering(folder.path());
    let id = crashed.open(path.to_str().unwrap()).unwrap().id;
    crashed.keep(id, String::new()).unwrap();
    drop(crashed);
    std::thread::sleep(std::time::Duration::from_millis(20));
    fs::write(&path, [fs::read(&path).unwrap(), b"\n".to_vec()].concat()).unwrap();
    let session = recovering(folder.path());
    let back = session.recover(&session.recoverable()[0].key).unwrap();
    assert!(session.save(back.handle.id, None, &Edits::default()).unwrap_err().contains("changed on disk"));
}

#[test]
fn saved_or_closed_files_leave_nothing_to_recover() {
    let (folder, path) = setup(0, true);
    let session = recovering(folder.path());
    let id = session.open(path.to_str().unwrap()).unwrap().id;
    session.keep(id, String::new()).unwrap();
    session.forget(id);
    drop(session);
    assert!(recovering(folder.path()).recoverable().is_empty());
}

fn mark(title: &str, page: u32, level: u32, source: Option<u32>) -> Value {
    json!({ "title": title, "page": page, "level": level, "source": source })
}

#[test]
fn bookmarks_are_added_nested_renamed_and_removed() {
    for modern in [false, true] {
        let (_folder, path) = setup(0, modern);
        let (session, id) = open(&path);
        session.save(id, None, &edits(json!({ "bookmarks": [mark("Archi Ünï", 1, 0, None), mark("Plans", 2, 1, None), mark("Detail", 3, 2, None), mark("Structural", 3, 0, None)] }))).unwrap();
        let (session, id) = open(&path);
        let marks = session.inspect(id).unwrap().bookmarks;
        let shape = |marks: &[blueprint_core::model::Bookmark]| marks.iter().map(|m| (m.title.clone(), m.page, m.level)).collect::<Vec<_>>();
        assert_eq!(shape(&marks), [("Archi Ünï".into(), Some(1), 0), ("Plans".into(), Some(2), 1), ("Detail".into(), Some(3), 2), ("Structural".into(), Some(3), 0)]);
        let doc = Document::load(&path).unwrap();
        let root = doc.catalog().unwrap().get_deref(b"Outlines", &doc).unwrap().as_dict().unwrap();
        assert_eq!(root.get(b"Count").unwrap().as_i64().unwrap(), 4);
        session.save(id, None, &edits(json!({ "bookmarks": [mark("Structural", 1, 0, Some(marks[3].source)), mark("Renamed", 1, 1, Some(marks[0].source))] }))).unwrap();
        let (session, id) = open(&path);
        assert_eq!(shape(&session.inspect(id).unwrap().bookmarks), [("Structural".into(), Some(1), 0), ("Renamed".into(), Some(1), 1)]);
        session.save(id, None, &edits(json!({ "bookmarks": [] }))).unwrap();
        let (session, id) = open(&path);
        assert!(session.inspect(id).unwrap().bookmarks.is_empty());
    }
}

#[test]
fn resizing_scales_markups_with_the_drawing_on_every_rotation() {
    for rotation in [0, 90, 180, 270] {
        let (_folder, path) = setup(rotation, true);
        let (session, id) = open(&path);
        let (wide, tall) = if rotation % 180 == 0 { (600.0, 400.0) } else { (400.0, 600.0) };
        let marked = edits(json!({ "markups": [rectangle(2, 60.0)] }));
        session.change_pages(id, &marked, &PageOp::Resize { pages: vec![2], width: wide * 2.0, height: tall * 2.0 + 100.0, fit: true }).unwrap();
        let info = session.inspect(id).unwrap();
        assert_eq!((info.pages[1].width, info.pages[1].height), (wide * 2.0, tall * 2.0 + 100.0));
        assert_eq!(info.pages[0].width, wide);
        let rect = info.annotations[0].rect.unwrap();
        assert!((rect.x - 118.0).abs() < 0.01 && (rect.y - 128.0).abs() < 0.01 && (rect.width - 164.0).abs() < 0.01, "{rotation} {rect:?}");
        assert!(info.annotations[0].data.is_some());
        session.change_pages(id, &Edits::default(), &PageOp::Resize { pages: vec![2], width: wide, height: tall, fit: false }).unwrap();
        let rect = session.inspect(id).unwrap().annotations[0].rect.unwrap();
        assert!((rect.width - 164.0).abs() < 0.01 && (rect.x - (118.0 - wide / 2.0)).abs() < 0.01, "{rotation} {rect:?}");
    }
}

#[test]
fn replacing_pages_keeps_or_drops_markups() {
    let folder = tempdir().unwrap();
    let path = drawing(folder.path(), 0, true);
    let newer = tempdir().unwrap();
    let from = drawing(newer.path(), 90, false);
    let (session, theirs) = open(&from);
    session.save(theirs, None, &edits(json!({ "markups": [rectangle(3, 10.0)] }))).unwrap();
    let marked = edits(json!({ "markups": [rectangle(1, 60.0)], "bookmarks": [mark("First", 1, 0, None)] }));
    for (content_only, page) in [(true, 1), (false, 1)] {
        let (session, id) = open(&path);
        let op = PageOp::Replace { pages: vec![1], path: from.to_string_lossy().into(), from: vec![3], content_only };
        session.change_pages(id, &marked, &op).unwrap();
        let info = session.inspect(id).unwrap();
        assert_eq!((info.pages.len(), info.pages[0].width, info.pages[1].width), (3, 400.0, 600.0));
        assert_eq!(info.bookmarks[0].page, Some(page));
        assert_eq!(info.annotations.len(), 1);
        assert_eq!(info.annotations[0].page, 1);
        assert_eq!(info.annotations[0].rect.unwrap().width < 80.0, content_only);
        let uneven = PageOp::Replace { pages: vec![1, 2], path: from.to_string_lossy().into(), from: vec![3], content_only };
        assert!(session.change_pages(id, &Edits::default(), &uneven).is_err());
    }
}

#[test]
fn headers_can_be_changed_and_taken_off_after_saving() {
    let (_folder, path) = setup(90, true);
    let (session, id) = open(&path);
    let set = |headers: Value| -> PageOp { serde_json::from_value(json!({ "kind": "headers", "headers": headers })).unwrap() };
    let text = |text: &str| json!({ "op": "text", "x": 50, "y": 50, "size": 12, "font": "Helvetica", "color": "#000000", "text": text });
    let entry = |data: &str, words: &str| json!({ "data": data, "drawings": [{ "page": 1, "ops": [text(words)] }, { "page": 2, "ops": [text(words)] }] });
    session.change_pages(id, &Edits::default(), &set(json!([entry("one", "AAA"), entry("two", "BBB")]))).unwrap();
    session.save(id, None, &Edits::default()).unwrap();
    let (session, id) = open(&path);
    assert_eq!(session.inspect(id).unwrap().headers, ["one", "two"]);
    session.change_pages(id, &Edits::default(), &set(json!([entry("two", "BBB")]))).unwrap();
    assert_eq!(session.inspect(id).unwrap().headers, ["two"]);
    session.change_pages(id, &Edits::default(), &set(json!([]))).unwrap();
    assert!(session.inspect(id).unwrap().headers.is_empty());
    let doc = Document::load_mem(&session.bytes(id).unwrap()).unwrap();
    assert!(!doc.objects.values().any(|object| object.as_stream().is_ok_and(|stream| stream.dict.has(b"BPHeader"))));
}

#[test]
fn composed_pages_open_as_a_pdf() {
    let folder = tempdir().unwrap();
    let path = folder.path().join("summary.pdf");
    let sheets = serde_json::from_value::<Vec<_>>(json!([{ "width": 792, "height": 612, "ops": [{ "op": "text", "x": 50, "y": 50, "size": 12, "font": "Helvetica", "color": "#000000", "text": "Summary" }] }])).unwrap();
    Session::default().compose(path.to_str().unwrap(), &sheets, &Default::default()).unwrap();
    let (session, id) = open(&path);
    assert_eq!(session.inspect(id).unwrap().pages[0].width, 792.0);
    assert_eq!(session.page_count(path.to_str().unwrap()).unwrap(), 1);
}

fn said(markup: &str, text: &str, parent: Option<u32>) -> Value {
    json!({ "id": text, "page": 1, "markup": markup, "parent": parent, "author": "Someone", "contents": text, "created": "D:20260101000000Z", "modified": "D:20260101000000Z" })
}

#[test]
fn replies_follow_their_markup_through_edits_and_leave_with_it() {
    let (_folder, path) = setup(0, true);
    let (session, id) = open(&path);
    let first = rectangle(1, 60.0);
    let name = first["id"].as_str().unwrap().to_string();
    session.save(id, None, &edits(json!({ "markups": [first.clone()], "replies": [said(&name, "One", None), said(&name, "Two", None)] }))).unwrap();
    let read = |path: &Path| {
        let (session, id) = open(path);
        let notes = session.inspect(id).unwrap().annotations;
        (session, id, notes)
    };
    let (session, id, notes) = read(&path);
    assert_eq!(notes.len(), 1);
    assert_eq!(notes[0].replies.iter().map(|r| r.contents.as_str()).collect::<Vec<_>>(), ["One", "Two"]);

    let (parent, gone) = (notes[0].object, notes[0].replies[0].object);
    let mut moved = rectangle(1, 90.0);
    moved["source"] = json!(parent);
    moved["id"] = json!(name);
    session.save(id, None, &edits(json!({ "markups": [moved], "removed": [parent, gone], "replies": [said(&name, "Three", Some(parent))] }))).unwrap();
    let (session, id, notes) = read(&path);
    assert_eq!(notes.len(), 1);
    assert_eq!(notes[0].replies.iter().map(|r| r.contents.as_str()).collect::<Vec<_>>(), ["Two", "Three"]);

    session.save(id, None, &edits(json!({ "replies": [said("unknown", "Four", Some(notes[0].object))] }))).unwrap();
    let (session, id, notes) = read(&path);
    assert_eq!(notes[0].replies.len(), 3);

    session.save(id, None, &edits(json!({ "removed": [notes[0].object] }))).unwrap();
    let file = lopdf::Document::load(&path).unwrap();
    let page = file.page_iter().next().unwrap();
    assert_eq!(file.get_dictionary(page).unwrap().get(b"Annots").unwrap().as_array().unwrap().len(), 0);
}
