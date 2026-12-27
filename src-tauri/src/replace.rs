use crate::pages::{inherited, references};
use crate::read::annotation_refs;
use lopdf::{Document, Object, ObjectId};
use std::collections::HashMap;

const HANDED_DOWN: [&[u8]; 4] = [b"Resources", b"MediaBox", b"CropBox", b"Rotate"];
const CONTENT: [&[u8]; 10] = [b"Contents", b"Resources", b"MediaBox", b"CropBox", b"Rotate", b"Group", b"UserUnit", b"TrimBox", b"BleedBox", b"ArtBox"];
const SCALE: [&[u8]; 2] = [b"VP", b"BPScale"];
const PAGES: [&[u8]; 3] = [b"Page", b"Pages", b"Catalog"];

fn repoint(object: &mut Object, places: &HashMap<ObjectId, ObjectId>) {
    match object {
        Object::Reference(id) => {
            if let Some(place) = places.get(id) {
                *id = *place;
            }
        }
        Object::Array(items) => items.iter_mut().for_each(|item| repoint(item, places)),
        Object::Dictionary(dict) => dict.iter_mut().for_each(|(_, value)| repoint(value, places)),
        Object::Stream(stream) => stream.dict.iter_mut().for_each(|(_, value)| repoint(value, places)),
        _ => {}
    }
}

pub fn replace(doc: &mut Document, mut source: Document, chosen: &[u32], from: &[u32], content_only: bool) -> Result<(), String> {
    if chosen.len() != from.len() {
        return Err("Pick the same number of pages to replace and to bring in.".into());
    }
    source.renumber_objects_with(doc.max_id + 1);
    let (ours, theirs) = (doc.get_pages(), source.get_pages());
    let gone = "One of those pages isn't there.";
    let pairs: Vec<(ObjectId, ObjectId)> = chosen.iter().zip(from).map(|(to, from)| Some((*ours.get(to)?, *theirs.get(from)?))).collect::<Option<_>>().ok_or(gone)?;
    let places: HashMap<ObjectId, ObjectId> = pairs.iter().map(|(to, from)| (*from, *to)).collect();
    let mut waiting = Vec::new();
    for (to, from) in &pairs {
        let mut sheet = source.get_dictionary(*from).map_err(|e| e.to_string())?.clone();
        for key in HANDED_DOWN {
            if let Some(value) = inherited(&source, *from, key) {
                sheet.set(key, value.clone());
            }
        }
        let notes = annotation_refs(&source, *from);
        let mut page = doc.get_dictionary(*to).map_err(|e| e.to_string())?.clone();
        let taken = CONTENT.iter().chain(if content_only { [].iter() } else { SCALE.iter() });
        for key in taken {
            match sheet.get(key) {
                Ok(value) => page.set(*key, value.clone()),
                Err(_) => {
                    page.remove(key);
                }
            }
        }
        if !page.has(b"Rotate") {
            page.set("Rotate", 0);
        }
        page.remove(b"StructParents");
        if !content_only {
            page.set("Annots", notes);
        }
        let mut page = Object::Dictionary(page);
        for key in CONTENT.iter().chain(&SCALE).chain(&[b"Annots".as_slice()]) {
            if let Ok(value) = page.as_dict().and_then(|page| page.get(key)) {
                references(value, &mut waiting);
            }
        }
        repoint(&mut page, &places);
        doc.objects.insert(*to, page);
    }
    while let Some(id) = waiting.pop() {
        if places.contains_key(&id) {
            continue;
        }
        let Some(mut object) = source.objects.remove(&id) else { continue };
        if object.as_dict().is_ok_and(|dict| PAGES.iter().any(|kind| dict.has_type(kind))) {
            continue;
        }
        references(&object, &mut waiting);
        repoint(&mut object, &places);
        doc.objects.insert(id, object);
    }
    doc.max_id = doc.max_id.max(source.max_id);
    doc.prune_objects();
    Ok(())
}
