use crate::model::{Matrix, PdfAnnotation, PdfReply, Point, Rect, Target};
use crate::pages::{Destinations, apply, bounds, geometry, invert, number, numbers, text};
use lopdf::{Dictionary, Document, Object, ObjectId};
use std::collections::HashMap;

const EDITABLE: [&str; 10] = ["FreeText", "Line", "Square", "Circle", "Polygon", "PolyLine", "Highlight", "Ink", "Stamp", "Link"];
const OURS_ONLY: [&str; 2] = ["Stamp", "Link"];
const HIDDEN: i64 = 2;
const RECT_TOLERANCE: f64 = 0.01;

pub fn annotation_refs(doc: &Document, page: ObjectId) -> Vec<Object> {
    doc.get_dictionary(page)
        .ok()
        .and_then(|dict| dict.get_deref(b"Annots", doc).ok())
        .and_then(|annots| annots.as_array().ok())
        .cloned()
        .unwrap_or_default()
}

pub fn answers(doc: &Document, note: &Dictionary) -> Option<ObjectId> {
    let plain = text(doc, note, b"Subtype") == "Text" && text(doc, note, b"RT") != "Group";
    note.get(b"IRT").ok().filter(|_| plain)?.as_reference().ok()
}

fn reply(doc: &Document, id: ObjectId) -> Option<(ObjectId, PdfReply)> {
    let note = doc.get_dictionary(id).ok()?;
    let mut parent = answers(doc, note).filter(|_| !note.has(b"State"))?;
    for _ in 0..32 {
        let Some(above) = doc.get_dictionary(parent).ok().and_then(|note| answers(doc, note)) else { break };
        parent = above;
    }
    let said = PdfReply {
        object: id.0,
        author: text(doc, note, b"T"),
        contents: text(doc, note, b"Contents"),
        created: text(doc, note, b"CreationDate"),
        modified: text(doc, note, b"M"),
    };
    Some((parent, said))
}

fn hex(values: &[f64]) -> Option<String> {
    let rgb = match values {
        [gray] => [*gray; 3],
        [r, g, b] => [*r, *g, *b],
        [c, m, y, k] => [(1.0 - c) * (1.0 - k), (1.0 - m) * (1.0 - k), (1.0 - y) * (1.0 - k)],
        _ => return None,
    };
    let [r, g, b] = rgb.map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8);
    Some(format!("#{r:02x}{g:02x}{b:02x}"))
}

fn array(doc: &Document, dict: &Dictionary, key: &[u8]) -> Vec<f64> {
    dict.get(key).map(|value| numbers(doc, value)).unwrap_or_default()
}

fn points(values: &[f64], m: &Matrix) -> Vec<Point> {
    values.chunks_exact(2).map(|pair| apply(m, pair[0], pair[1])).collect()
}

fn same_rect(a: &[f64], b: &[f64]) -> bool {
    a.len() == 4 && b.len() == 4 && a.iter().zip(b).all(|(x, y)| (x - y).abs() < RECT_TOLERANCE)
}

fn border(doc: &Document, dict: &Dictionary) -> (f64, bool) {
    if let Ok(Object::Dictionary(style)) = dict.get_deref(b"BS", doc) {
        let width = style.get_deref(b"W", doc).ok().and_then(number).unwrap_or(1.0);
        return (width, text(doc, style, b"S") == "D");
    }
    let legacy = array(doc, dict, b"Border");
    (legacy.get(2).copied().unwrap_or(1.0), false)
}

fn endings(doc: &Document, dict: &Dictionary) -> (bool, bool) {
    let drawn = |object: &Object| !matches!(object, Object::Name(name) if name == b"None");
    match dict.get_deref(b"LE", doc) {
        Ok(Object::Array(items)) if items.len() == 2 => (drawn(&items[0]), drawn(&items[1])),
        _ => (false, false),
    }
}

fn target(doc: &Document, dict: &Dictionary, destinations: &Destinations) -> Target {
    let action = dict.get_deref(b"A", doc).ok().and_then(|action| action.as_dict().ok());
    let url = action.map(|action| text(doc, action, b"URI")).filter(|url| !url.is_empty());
    let page = dict.get(b"Dest").ok().and_then(|dest| destinations.page(doc, dest, 0));
    Target { url, page }
}

fn read_one(doc: &Document, dict: &Dictionary, object: u32, page: u32, m: &Matrix, destinations: &Destinations) -> Option<PdfAnnotation> {
    let subtype = text(doc, dict, b"Subtype");
    let ours_only = OURS_ONLY.contains(&subtype.as_str());
    if !EDITABLE.contains(&subtype.as_str()) || (ours_only && !dict.has(b"BPData")) {
        return None;
    }
    let flags = dict.get_deref(b"F", doc).ok().and_then(number).unwrap_or(0.0) as i64;
    if flags & HIDDEN != 0 {
        return None;
    }
    let raw_rect = array(doc, dict, b"Rect");
    let rect = (raw_rect.len() == 4).then(|| bounds(&points(&raw_rect, m)))?;
    let own = text(doc, dict, b"BPData");
    let untouched = !own.is_empty()
        && same_rect(&raw_rect, &array(doc, dict, b"BPRect"))
        && text(doc, dict, b"M") == text(doc, dict, b"BPModified")
        && text(doc, dict, b"Contents") == text(doc, dict, b"BPContents");
    if ours_only && !untouched {
        return None;
    }
    let line = array(doc, dict, b"L");
    let vertices = if line.len() == 4 { line } else { array(doc, dict, b"Vertices") };
    let strokes = match dict.get_deref(b"InkList", doc) {
        Ok(Object::Array(items)) => items.iter().map(|stroke| points(&numbers(doc, stroke), m)).collect(),
        _ => Vec::new(),
    };
    let quads: Vec<Rect> = array(doc, dict, b"QuadPoints").chunks_exact(8).map(|quad| bounds(&points(quad, m))).collect();
    let (width, dashed) = border(doc, dict);
    let (arrow_start, arrow_end) = endings(doc, dict);
    let cloud = matches!(dict.get_deref(b"BE", doc), Ok(Object::Dictionary(effect)) if text(doc, effect, b"S") == "C");
    let matrix = array(doc, dict, b"BPMatrix");
    Some(PdfAnnotation {
        object,
        page,
        intent: text(doc, dict, b"IT"),
        rect: Some(rect),
        points: points(&vertices, m),
        strokes,
        quads,
        callout: points(&array(doc, dict, b"CL"), m),
        inset: <[f64; 4]>::try_from(array(doc, dict, b"RD")).ok(),
        color: hex(&array(doc, dict, b"C")),
        fill: hex(&array(doc, dict, b"IC")),
        width,
        dashed,
        opacity: dict.get_deref(b"CA", doc).ok().and_then(number).unwrap_or(1.0),
        cloud,
        arrow_start,
        arrow_end,
        contents: text(doc, dict, b"Contents"),
        subject: text(doc, dict, b"Subj"),
        author: text(doc, dict, b"T"),
        created: text(doc, dict, b"CreationDate"),
        modified: text(doc, dict, b"M"),
        appearance: text(doc, dict, b"DA"),
        align: dict.get_deref(b"Q", doc).ok().and_then(number).unwrap_or(0.0) as i64,
        data: untouched.then_some(own),
        data_matrix: <Matrix>::try_from(matrix).ok(),
        picture: dict.has(b"BPPicture"),
        target: if subtype == "Link" { target(doc, dict, destinations) } else { Target::default() },
        replies: Vec::new(),
        subtype,
    })
}

pub fn annotations(doc: &Document) -> Vec<PdfAnnotation> {
    let mut out = Vec::new();
    let destinations = Destinations::new(doc);
    for (index, page) in doc.page_iter().enumerate() {
        let refs = annotation_refs(doc, page);
        if refs.is_empty() {
            continue;
        }
        let (_, _, matrix) = geometry(doc, page);
        let to_display = invert(&matrix);
        let mut replies: HashMap<u32, Vec<PdfReply>> = HashMap::new();
        for (parent, said) in refs.iter().filter_map(|entry| reply(doc, entry.as_reference().ok()?)) {
            replies.entry(parent.0).or_default().push(said);
        }
        for entry in refs {
            let Object::Reference(id) = entry else { continue };
            let Ok(dict) = doc.get_dictionary(id) else { continue };
            if let Some(mut note) = read_one(doc, dict, id.0, index as u32 + 1, &to_display, &destinations) {
                note.replies = replies.remove(&id.0).unwrap_or_default();
                out.push(note);
            }
        }
    }
    out
}
