use crate::annotate::drawn;
use crate::flatten::draw_over;
use crate::model::{Header, Rect};
use crate::pages::{geometry, inherited, text};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, text_string};

const MARK: &[u8] = b"BPHeader";

fn parts(doc: &Document, page: ObjectId) -> Vec<Object> {
    let contents = doc.get_dictionary(page).ok().and_then(|dict| dict.get(b"Contents").ok());
    match contents.map(|contents| (contents, doc.dereference(contents))) {
        Some((_, Ok((_, Object::Array(parts))))) => parts.clone(),
        Some((one, _)) => vec![one.clone()],
        None => Vec::new(),
    }
}

fn header(doc: &Document, part: &Object) -> Option<String> {
    let dict = &doc.dereference(part).ok()?.1.as_stream().ok()?.dict;
    dict.has(MARK).then(|| text(doc, dict, MARK))
}

pub fn read(doc: &Document) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for page in doc.page_iter() {
        for data in parts(doc, page).iter().filter_map(|part| header(doc, part)) {
            if !found.contains(&data) {
                found.push(data);
            }
        }
    }
    found
}

fn clear(doc: &mut Document, page: ObjectId) -> Result<(), String> {
    let before = parts(doc, page);
    let kept: Vec<Object> = before.iter().filter(|part| header(doc, part).is_none()).cloned().collect();
    if kept.len() == before.len() {
        return Ok(());
    }
    let mut resources = inherited(doc, page, b"Resources").and_then(|r| r.as_dict().ok()).cloned().unwrap_or_default();
    if let Some(mut forms) = resources.get_deref(b"XObject", doc).ok().and_then(|forms| forms.as_dict().ok()).cloned() {
        let ours: Vec<Vec<u8>> = forms.iter().map(|(name, _)| name.clone()).filter(|name| name.starts_with(MARK)).collect();
        for name in ours {
            forms.remove(&name);
        }
        resources.set("XObject", forms);
    }
    let dict = doc.get_dictionary_mut(page).map_err(|e| e.to_string())?;
    dict.set("Contents", kept);
    dict.set("Resources", resources);
    Ok(())
}

pub fn write(doc: &mut Document, headers: &[Header]) -> Result<(), String> {
    let ids = doc.get_pages();
    for page in ids.values() {
        clear(doc, *page)?;
    }
    for Header { data, drawings } in headers {
        for drawing in drawings.iter().filter(|drawing| !drawing.ops.is_empty()) {
            let Some(page) = ids.get(&drawing.page).copied() else { continue };
            let (width, height, matrix) = geometry(doc, page);
            let form = doc.add_object(drawn(&drawing.ops, &Rect { x: 0.0, y: 0.0, width, height }, &matrix));
            let name = format!("BPHeader{}", form.0);
            let wrapped = parts(doc, page).iter().any(|part| header(doc, part).is_some());
            if !wrapped {
                draw_over(doc, page, String::new(), "XObject", Vec::new())?;
            }
            let mut resources = inherited(doc, page, b"Resources").and_then(|r| r.as_dict().ok()).cloned().unwrap_or_default();
            let mut forms = resources.get_deref(b"XObject", doc).ok().and_then(|forms| forms.as_dict().ok()).cloned().unwrap_or_default();
            forms.set(name.clone(), form);
            resources.set("XObject", forms);
            let mut mark = Dictionary::new();
            mark.set(MARK, text_string(data));
            let content = format!("/Artifact <</Type /Pagination>> BDC q /{name} Do Q EMC\n");
            let stream = doc.add_object(Stream::new(mark, content.into_bytes()));
            let mut contents = parts(doc, page);
            contents.push(stream.into());
            let dict = doc.get_dictionary_mut(page).map_err(|e| e.to_string())?;
            dict.set("Contents", contents);
            dict.set("Resources", resources);
        }
    }
    doc.prune_objects();
    Ok(())
}
