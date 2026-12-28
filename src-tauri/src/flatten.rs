use crate::model::{Matrix, Rect};
use crate::pages::{inherited, map_rect, numbers};
use crate::read::{annotation_refs, answers};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream};
use std::collections::HashSet;
use std::fmt::Write as _;

const HIDDEN: i64 = 2 | 32;
const KEPT: [&[u8]; 3] = [b"Link", b"Popup", b"Widget"];

fn picture(doc: &Document, note: &Dictionary) -> Option<ObjectId> {
    let normal = note.get_deref(b"AP", doc).ok()?.as_dict().ok()?.get(b"N").ok()?;
    let id = match doc.dereference(normal).ok()? {
        (id, Object::Stream(_)) => id,
        (_, Object::Dictionary(states)) => states.get(note.get(b"AS").ok()?.as_name().ok()?).ok()?.as_reference().ok(),
        _ => None,
    }?;
    matches!(doc.get_object(id), Ok(Object::Stream(_))).then_some(id)
}

fn normal(corners: &[f64]) -> Option<Rect> {
    let [a, b, c, d] = corners[..] else { return None };
    Some(Rect { x: a.min(c), y: b.min(d), width: (c - a).abs(), height: (d - b).abs() })
}

fn placement(doc: &Document, note: &Dictionary, form: ObjectId) -> Option<Matrix> {
    let form = &doc.get_object(form).ok()?.as_stream().ok()?.dict;
    let own: Matrix = form.get(b"Matrix").ok().and_then(|m| numbers(doc, m).try_into().ok()).unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let drawn = map_rect(&own, &normal(&numbers(doc, form.get(b"BBox").ok()?))?);
    let wanted = normal(&numbers(doc, note.get(b"Rect").ok()?))?;
    let ratio = |to: f64, from: f64| if from.abs() < 1e-9 { 1.0 } else { to / from };
    let (sx, sy) = (ratio(wanted.width, drawn.width), ratio(wanted.height, drawn.height));
    Some([sx, 0.0, 0.0, sy, wanted.x - drawn.x * sx, wanted.y - drawn.y * sy])
}

fn page(doc: &mut Document, page: ObjectId) -> Result<(), String> {
    let mut kept = Vec::new();
    let mut baked = HashSet::new();
    let mut content = String::new();
    let mut forms = Vec::new();
    for entry in annotation_refs(doc, page) {
        let made = doc.dereference(&entry).ok().and_then(|(id, note)| {
            let note = note.as_dict().ok()?;
            let subtype = note.get(b"Subtype").ok()?.as_name().ok()?;
            let flags = note.get(b"F").ok().and_then(|f| f.as_i64().ok()).unwrap_or(0);
            if KEPT.contains(&subtype) || flags & HIDDEN != 0 {
                return None;
            }
            let form = picture(doc, note)?;
            Some((id, form, placement(doc, note, form)?))
        });
        let Some((id, form, m)) = made else {
            kept.push(entry);
            continue;
        };
        baked.extend(id);
        let _ = writeln!(content, "q {:.6} 0 0 {:.6} {:.4} {:.4} cm /BPFlat{} Do Q", m[0], m[3], m[4], m[5], form.0);
        forms.push(form);
    }
    if forms.is_empty() {
        return Ok(());
    }
    kept.retain(|entry| {
        let parent = doc.dereference(entry).ok().and_then(|(_, note)| {
            let note = note.as_dict().ok()?;
            note.get(b"Parent").ok().and_then(|parent| parent.as_reference().ok()).or_else(|| answers(doc, note))
        });
        parent.is_none_or(|id| !baked.contains(&id))
    });
    for form in &forms {
        if let Ok(Object::Stream(stream)) = doc.get_object_mut(*form) {
            stream.dict.set("Type", "XObject");
            stream.dict.set("Subtype", "Form");
        }
    }
    let named = forms.into_iter().map(|form| (format!("BPFlat{}", form.0), form)).collect();
    draw_over(doc, page, content, "XObject", named)?;
    doc.get_dictionary_mut(page).map_err(|e| e.to_string())?.set("Annots", kept);
    Ok(())
}

pub fn draw_over(doc: &mut Document, page: ObjectId, content: String, kind: &str, named: Vec<(String, ObjectId)>) -> Result<(), String> {
    let copied = |object: Option<&Object>| object.and_then(|o| o.as_dict().ok()).cloned().unwrap_or_default();
    let mut resources = copied(inherited(doc, page, b"Resources"));
    let mut group = copied(resources.get_deref(kind.as_bytes(), doc).ok());
    for (name, id) in named {
        group.set(name, id);
    }
    resources.set(kind, group);
    let contents = doc.get_dictionary(page).map_err(|e| e.to_string())?.get(b"Contents").ok().cloned();
    let drawing = match contents.as_ref().map(|c| doc.dereference(c)) {
        Some(Ok((_, Object::Array(parts)))) => parts.clone(),
        Some(Ok((Some(id), Object::Stream(_)))) => vec![id.into()],
        _ => Vec::new(),
    };
    let open = doc.add_object(Stream::new(Dictionary::new(), b"q\n".to_vec()));
    let mut over = Stream::new(Dictionary::new(), format!("\nQ\n{content}").into_bytes());
    let _ = over.compress();
    let close = doc.add_object(over);
    let dict = doc.get_dictionary_mut(page).map_err(|e| e.to_string())?;
    dict.set("Contents", [vec![open.into()], drawing, vec![close.into()]].concat());
    dict.set("Resources", resources);
    Ok(())
}

pub fn flatten(doc: &mut Document, chosen: &[u32]) -> Result<(), String> {
    let ids = doc.get_pages();
    chosen.iter().filter_map(|number| ids.get(number)).try_for_each(|id| page(doc, *id))
}
