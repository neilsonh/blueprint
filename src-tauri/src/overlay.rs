use crate::model::{Layer, Matrix};
use crate::pages::{geometry, inherited, invert, references};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, dictionary};
use std::fmt::Write as _;

pub fn reals(values: impl IntoIterator<Item = f64>) -> Object {
    Object::Array(values.into_iter().map(Object::Real).collect())
}

pub fn then(first: &Matrix, second: &Matrix) -> Matrix {
    let [a, b, c, d, e, f] = *first;
    let [p, q, r, s, t, u] = *second;
    [a * p + b * r, a * q + b * s, c * p + d * r, c * q + d * s, e * p + f * r + t, e * q + f * s + u]
}

pub fn drawing(doc: &Document, page: ObjectId) -> Result<Vec<u8>, String> {
    let contents = doc.get_dictionary(page).map_err(|e| e.to_string())?.get_deref(b"Contents", doc).ok();
    let parts: Vec<&Object> = match contents {
        Some(Object::Array(parts)) => parts.iter().collect(),
        Some(whole) => vec![whole],
        None => Vec::new(),
    };
    let mut out = Vec::new();
    for part in parts {
        let Ok((_, Object::Stream(stream))) = doc.dereference(part) else { continue };
        if stream.dict.has(b"Filter") {
            out.extend(stream.decompressed_content().map_err(|_| "One of these pages couldn't be read.")?);
        } else {
            out.extend(&stream.content);
        }
        out.push(b'\n');
    }
    Ok(out)
}

#[derive(Default)]
struct Layers {
    all: Vec<Object>,
    off: Vec<Object>,
}

fn bring(out: &mut Document, source: &Document, layer: &Layer, height: f64, seen: &mut Layers) -> Result<ObjectId, String> {
    let page = *source.get_pages().get(&layer.page).ok_or("That page is no longer there.")?;
    let (wide, tall, to_user) = geometry(source, page);
    let to_sheet = then(&then(&invert(&to_user), &layer.matrix), &[1.0, 0.0, 0.0, -1.0, 0.0, height]);
    let corners = crate::pages::map_rect(&to_user, &crate::model::Rect { x: 0.0, y: 0.0, width: wide, height: tall });
    let mut form = dictionary! {
        "Type" => "XObject", "Subtype" => "Form", "Matrix" => reals(to_sheet),
        "BBox" => reals([corners.x, corners.y, corners.x + corners.width, corners.y + corners.height]),
        "Resources" => inherited(source, page, b"Resources").cloned().unwrap_or_else(|| Dictionary::new().into()),
    };
    if let Ok(group) = source.get_dictionary(page).map_err(|e| e.to_string())?.get_deref(b"Group", source) {
        form.set("Group", group.clone());
    }
    let mut kept = Document::new();
    let options = source.catalog().ok().and_then(|catalog| catalog.get_deref(b"OCProperties", source).ok()).cloned().unwrap_or(Object::Null);
    let mut waiting = Vec::new();
    let form = Object::Stream(Stream::new(form, drawing(source, page)?));
    references(&form, &mut waiting);
    references(&options, &mut waiting);
    while let Some(id) = waiting.pop() {
        if kept.objects.contains_key(&id) {
            continue;
        }
        let Some(object) = source.objects.get(&id) else { continue };
        if matches!(object.as_dict(), Ok(dict) if dict.has_type(b"Page") || dict.has_type(b"Pages") || dict.has_type(b"Catalog")) {
            continue;
        }
        references(object, &mut waiting);
        kept.objects.insert(id, object.clone());
    }
    kept.max_id = source.max_id;
    let (form_id, options_id) = (kept.add_object(form), kept.add_object(options));
    kept.trailer.set("Form", form_id);
    kept.trailer.set("Options", options_id);
    kept.renumber_objects_with(out.max_id + 1);
    let named = |key: &[u8]| kept.trailer.get(key).and_then(Object::as_reference).map_err(|e| e.to_string());
    let (form_id, options_id) = (named(b"Form")?, named(b"Options")?);
    if let Ok(options) = kept.get_dictionary(options_id) {
        let list = |dict: &Dictionary, key: &[u8]| dict.get_deref(key, &kept).ok().and_then(|items| items.as_array().ok()).cloned().unwrap_or_default();
        let all = list(options, b"OCGs");
        if let Ok(usual) = options.get_deref(b"D", &kept).and_then(Object::as_dict) {
            let on = list(usual, b"ON");
            let base_off = matches!(usual.get(b"BaseState"), Ok(Object::Name(state)) if state == b"OFF");
            seen.off.extend(if base_off { all.iter().filter(|group| !on.contains(group)).cloned().collect() } else { list(usual, b"OFF") });
        }
        seen.all.extend(all);
    }
    kept.objects.remove(&options_id);
    out.max_id = out.max_id.max(kept.max_id);
    out.objects.append(&mut kept.objects);
    if let Ok(Object::Stream(stream)) = out.get_object_mut(form_id) {
        let _ = stream.compress();
    }
    Ok(form_id)
}

fn tinted(out: &mut Document, sheet: ObjectId, color: &str, width: f64, height: f64) -> ObjectId {
    let digits = color.trim_start_matches('#');
    let part = |at: usize| digits.get(at..at + 2).and_then(|v| u8::from_str_radix(v, 16).ok()).unwrap_or(0) as f64 / 255.0;
    let area = format!("0 0 {width:.3} {height:.3} re f");
    let content = format!("1 g {area} q /Sheet Do Q /Gray gs 0 g {area} /Tint gs {:.4} {:.4} {:.4} rg {area}", part(0), part(2), part(4));
    let blend = |mode: &str| dictionary! { "Type" => "ExtGState", "BM" => mode };
    let dict = dictionary! {
        "Type" => "XObject", "Subtype" => "Form", "BBox" => reals([0.0, 0.0, width, height]),
        "Group" => dictionary! { "S" => "Transparency", "I" => true, "CS" => "DeviceRGB" },
        "Resources" => dictionary! {
            "XObject" => dictionary! { "Sheet" => sheet },
            "ExtGState" => dictionary! { "Gray" => blend("Saturation"), "Tint" => blend("Screen") },
        },
    };
    out.add_object(Stream::new(dict, content.into_bytes()))
}

pub fn build(sheets: &[(&Document, &Layer)]) -> Result<Document, String> {
    let (first, base) = sheets.first().ok_or("Pick the pages to overlay.")?;
    let page = *first.get_pages().get(&base.page).ok_or("That page is no longer there.")?;
    let (width, height, _) = geometry(first, page);
    let mut out = Document::with_version("1.7");
    let (mut named, mut content, mut seen) = (Dictionary::new(), String::from("/Over gs"), Layers::default());
    for (i, (source, layer)) in sheets.iter().enumerate() {
        let sheet = bring(&mut out, source, layer, height, &mut seen)?;
        named.set(format!("Layer{i}"), tinted(&mut out, sheet, &layer.color, width, height));
        let _ = write!(content, " /Layer{i} Do");
    }
    let contents = out.add_object(Stream::new(Dictionary::new(), content.into_bytes()));
    let root = out.new_object_id();
    let sheet = out.add_object(dictionary! {
        "Type" => "Page", "Parent" => root, "MediaBox" => reals([0.0, 0.0, width, height]), "Contents" => contents,
        "Group" => dictionary! { "S" => "Transparency", "CS" => "DeviceRGB" },
        "Resources" => dictionary! { "XObject" => named, "ExtGState" => dictionary! { "Over" => dictionary! { "Type" => "ExtGState", "BM" => "Multiply" } } },
    });
    out.objects.insert(root, dictionary! { "Type" => "Pages", "Count" => 1, "Kids" => vec![sheet.into()] }.into());
    let mut catalog = dictionary! { "Type" => "Catalog", "Pages" => root };
    if !seen.all.is_empty() {
        catalog.set("OCProperties", dictionary! { "D" => dictionary! { "Order" => seen.all.clone(), "OFF" => seen.off }, "OCGs" => seen.all });
    }
    let catalog = out.add_object(catalog);
    out.trailer.set("Root", catalog);
    Ok(out)
}
