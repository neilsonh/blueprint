use crate::annotate::rescaled_font;
use crate::model::{Matrix, Point, Rect};
use crate::overlay::{drawing, reals, then};
use crate::pages::{apply, bounds, geometry, inherited, map_rect, number, numbers};
use crate::read::annotation_refs;
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, dictionary};

const POINTS: [&[u8]; 5] = [b"L", b"Vertices", b"QuadPoints", b"CL", b"InkList"];
const BOXES: [&[u8]; 2] = [b"Rect", b"BPRect"];
const STALE: [&[u8]; 4] = [b"TrimBox", b"BleedBox", b"ArtBox", b"PieceInfo"];

fn moved(doc: &Document, value: &Object, m: &Matrix) -> Object {
    if let Ok((_, Object::Array(items))) = doc.dereference(value) {
        let nested = items.iter().any(|item| matches!(doc.dereference(item), Ok((_, Object::Array(_)))));
        if nested {
            return Object::Array(items.iter().map(|item| moved(doc, item, m)).collect());
        }
    }
    let flat = numbers(doc, value);
    reals(flat.chunks_exact(2).flat_map(|pair| {
        let at = apply(m, pair[0], pair[1]);
        [at.x, at.y]
    }))
}

fn moved_box(doc: &Document, value: &Object, m: &Matrix) -> Object {
    let flat = numbers(doc, value);
    let points: Vec<Point> = flat.chunks_exact(2).map(|pair| apply(m, pair[0], pair[1])).collect();
    let at = bounds(&points);
    reals([at.x, at.y, at.x + at.width, at.y + at.height])
}

fn measured(doc: &Document, value: &Object, grown: f64) -> Option<Object> {
    let mut dict = doc.dereference(value).ok()?.1.as_dict().ok()?.clone();
    for key in [b"X".as_slice(), b"Y"] {
        let Some(first) = dict.get_deref(key, doc).ok().and_then(|x| x.as_array().ok()).cloned() else { continue };
        let units = first.iter().enumerate().map(|(i, unit)| {
            let Some(mut unit) = doc.dereference(unit).ok().and_then(|(_, unit)| unit.as_dict().ok()).cloned() else { return unit.clone() };
            if let (0, Some(factor)) = (i, unit.get_deref(b"C", doc).ok().and_then(number)) {
                unit.set("C", factor / grown);
            }
            unit.into()
        });
        let units: Vec<Object> = units.collect();
        dict.set(key, units);
    }
    Some(dict.into())
}

fn note(doc: &Document, before: &Dictionary, m: &Matrix) -> Dictionary {
    let mut dict = before.clone();
    for key in POINTS {
        if let Ok(value) = before.get(key) {
            dict.set(key, moved(doc, value, m));
        }
    }
    for key in BOXES {
        if let Ok(value) = before.get(key) {
            dict.set(key, moved_box(doc, value, m));
        }
    }
    if let Ok(insets) = before.get(b"RD") {
        dict.set("RD", reals(numbers(doc, insets).into_iter().map(|v| v * m[0])));
    }
    if let Ok(own) = before.get(b"BPMatrix").map(|value| numbers(doc, value)) {
        if let Ok(own) = Matrix::try_from(own) {
            dict.set("BPMatrix", reals(then(&own, m)));
        }
    }
    if let Ok(Object::Dictionary(style)) = before.get_deref(b"BS", doc) {
        let mut style = style.clone();
        if let Some(width) = style.get_deref(b"W", doc).ok().and_then(number) {
            style.set("W", width * m[0]);
        }
        dict.set("BS", style);
    }
    if let Ok(Object::String(look, format)) = before.get_deref(b"DA", doc) {
        dict.set("DA", Object::String(rescaled_font(look, m[0]), *format));
    }
    if let Some(scale) = before.get(b"Measure").ok().and_then(|measure| measured(doc, measure, m[0])) {
        dict.set("Measure", scale);
    }
    dict
}

fn viewports(doc: &Document, page: &Dictionary, m: &Matrix) -> Option<Object> {
    let ports = page.get_deref(b"VP", doc).ok()?.as_array().ok()?;
    let changed = ports.iter().filter_map(|port| {
        let mut port = doc.dereference(port).ok()?.1.as_dict().ok()?.clone();
        if let Ok(area) = port.get(b"BBox").cloned() {
            port.set("BBox", moved_box(doc, &area, m));
        }
        if let Some(scale) = port.get(b"Measure").ok().and_then(|measure| measured(doc, measure, m[0])) {
            port.set("Measure", scale);
        }
        Some(port.into())
    });
    Some(Object::Array(changed.collect()))
}

fn one(doc: &mut Document, page: ObjectId, width: f64, height: f64, fit: bool) -> Result<(), String> {
    let (wide, tall, to_user) = geometry(doc, page);
    let old = map_rect(&to_user, &Rect { x: 0.0, y: 0.0, width: wide, height: tall });
    let sideways = to_user[0] == 0.0;
    let (new_wide, new_tall) = if sideways { (height, width) } else { (width, height) };
    let grown = if fit { (width / wide).min(height / tall) } else { 1.0 };
    let m = [grown, 0.0, 0.0, grown, new_wide / 2.0 - (old.x + old.width / 2.0) * grown, new_tall / 2.0 - (old.y + old.height / 2.0) * grown];
    let mut form = dictionary! {
        "Type" => "XObject", "Subtype" => "Form", "Matrix" => reals(m),
        "BBox" => reals([old.x, old.y, old.x + old.width, old.y + old.height]),
        "Resources" => inherited(doc, page, b"Resources").cloned().unwrap_or_else(|| Dictionary::new().into()),
    };
    if let Ok(group) = doc.get_dictionary(page).map_err(|e| e.to_string())?.get_deref(b"Group", doc) {
        form.set("Group", group.clone());
    }
    let mut form = Stream::new(form, drawing(doc, page)?);
    let _ = form.compress();
    let form = doc.add_object(form);
    let contents = doc.add_object(Stream::new(Dictionary::new(), b"/BPSheet Do".to_vec()));
    let mut notes = Vec::new();
    for entry in annotation_refs(doc, page) {
        let Some((id, dict)) = doc.dereference(&entry).ok().and_then(|(id, dict)| Some((id, note(doc, dict.as_dict().ok()?, &m)))) else { continue };
        match id {
            Some(id) => {
                doc.objects.insert(id, dict.into());
                notes.push(id.into());
            }
            None => notes.push(dict.into()),
        }
    }
    let ports = viewports(doc, doc.get_dictionary(page).map_err(|e| e.to_string())?, &m);
    let dict = doc.get_dictionary_mut(page).map_err(|e| e.to_string())?;
    for key in STALE {
        dict.remove(key);
    }
    dict.set("MediaBox", reals([0.0, 0.0, new_wide, new_tall]));
    dict.set("CropBox", reals([0.0, 0.0, new_wide, new_tall]));
    dict.set("Contents", contents);
    dict.set("Resources", dictionary! { "XObject" => dictionary! { "BPSheet" => form } });
    if !notes.is_empty() {
        dict.set("Annots", notes);
    }
    if let Some(ports) = ports {
        dict.set("VP", ports);
    }
    Ok(())
}

pub fn resize(doc: &mut Document, chosen: &[u32], width: f64, height: f64, fit: bool) -> Result<(), String> {
    if !(width.is_finite() && height.is_finite() && width >= 1.0 && height >= 1.0) {
        return Err("That page size doesn't work.".into());
    }
    let ids = doc.get_pages();
    chosen.iter().filter_map(|page| ids.get(page)).try_for_each(|page| one(doc, *page, width, height, fit))
}
