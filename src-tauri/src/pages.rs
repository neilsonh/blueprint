use crate::model::{Bookmark, Matrix, PageInfo, Point, Rect};
use lopdf::{Dictionary, Document, Object, ObjectId, decode_text_string, dictionary, text_string};
use std::collections::{HashMap, HashSet};

const MAX_DEPTH: usize = 64;
const MAX_BOOKMARKS: usize = 20_000;
const LETTER: [f64; 4] = [0.0, 0.0, 612.0, 792.0];

pub fn number(object: &Object) -> Option<f64> {
    match object {
        Object::Integer(value) => Some(*value as f64),
        Object::Real(value) => Some(*value),
        _ => None,
    }
}

pub fn numbers(doc: &Document, object: &Object) -> Vec<f64> {
    let Ok((_, Object::Array(items))) = doc.dereference(object) else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| doc.dereference(item).ok().and_then(|(_, value)| number(value)))
        .collect()
}

pub fn text(doc: &Document, dict: &Dictionary, key: &[u8]) -> String {
    dict.get_deref(key, doc)
        .ok()
        .and_then(|value| match value {
            Object::String(..) => decode_text_string(value).ok(),
            Object::Name(name) => Some(String::from_utf8_lossy(name).into_owned()),
            _ => None,
        })
        .unwrap_or_default()
}

pub fn inherited<'a>(doc: &'a Document, page: ObjectId, key: &[u8]) -> Option<&'a Object> {
    let mut dict = doc.get_dictionary(page).ok()?;
    for _ in 0..MAX_DEPTH {
        if let Ok(value) = dict.get_deref(key, doc) {
            return Some(value);
        }
        dict = dict.get_deref(b"Parent", doc).ok()?.as_dict().ok()?;
    }
    None
}

fn page_box(doc: &Document, page: ObjectId, key: &[u8]) -> Option<[f64; 4]> {
    let values = numbers(doc, inherited(doc, page, key)?);
    let [a, b, c, d] = values[..] else {
        return None;
    };
    let normal = [a.min(c), b.min(d), a.max(c), b.max(d)];
    (normal[2] > normal[0] && normal[3] > normal[1]).then_some(normal)
}

pub fn rotation(doc: &Document, page: ObjectId) -> i64 {
    let degrees = inherited(doc, page, b"Rotate").and_then(number).unwrap_or(0.0) as i64;
    degrees.rem_euclid(360) / 90 * 90
}

pub fn geometry(doc: &Document, page: ObjectId) -> (f64, f64, Matrix) {
    let media = page_box(doc, page, b"MediaBox").unwrap_or(LETTER);
    let crop = page_box(doc, page, b"CropBox").unwrap_or(media);
    let clipped = [
        crop[0].max(media[0]),
        crop[1].max(media[1]),
        crop[2].min(media[2]),
        crop[3].min(media[3]),
    ];
    let [left, bottom, right, top] = if clipped[2] > clipped[0] && clipped[3] > clipped[1] {
        clipped
    } else {
        media
    };
    let (width, height) = (right - left, top - bottom);
    match rotation(doc, page) {
        90 => (height, width, [0.0, 1.0, 1.0, 0.0, left, bottom]),
        180 => (width, height, [-1.0, 0.0, 0.0, 1.0, right, bottom]),
        270 => (height, width, [0.0, -1.0, -1.0, 0.0, right, top]),
        _ => (width, height, [1.0, 0.0, 0.0, -1.0, left, top]),
    }
}

pub fn apply(m: &Matrix, x: f64, y: f64) -> Point {
    Point {
        x: m[0] * x + m[2] * y + m[4],
        y: m[1] * x + m[3] * y + m[5],
    }
}

pub fn invert(m: &Matrix) -> Matrix {
    let det = m[0] * m[3] - m[1] * m[2];
    let (a, b, c, d) = (m[3] / det, -m[1] / det, -m[2] / det, m[0] / det);
    [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])]
}

pub fn bounds(points: &[Point]) -> Rect {
    let fold = |pick: fn(&Point) -> f64, start: f64, better: fn(f64, f64) -> f64| points.iter().map(pick).fold(start, better);
    let x = fold(|p| p.x, f64::INFINITY, f64::min);
    let y = fold(|p| p.y, f64::INFINITY, f64::min);
    Rect {
        x,
        y,
        width: fold(|p| p.x, f64::NEG_INFINITY, f64::max) - x,
        height: fold(|p| p.y, f64::NEG_INFINITY, f64::max) - y,
    }
}

pub fn corners(rect: &Rect) -> [(f64, f64); 4] {
    let (right, bottom) = (rect.x + rect.width, rect.y + rect.height);
    [(rect.x, rect.y), (right, rect.y), (right, bottom), (rect.x, bottom)]
}

pub fn map_rect(m: &Matrix, rect: &Rect) -> Rect {
    bounds(&corners(rect).map(|(x, y)| apply(m, x, y)))
}

pub fn list(doc: &Document) -> Vec<PageInfo> {
    doc.page_iter()
        .map(|id| {
            let (width, height, matrix) = geometry(doc, id);
            let scale = doc
                .get_dictionary(id)
                .ok()
                .map(|dict| text(doc, dict, b"BPScale"))
                .and_then(|json| serde_json::from_str(&json).ok());
            PageInfo {
                width,
                height,
                matrix,
                scale,
            }
        })
        .collect()
}

fn collect_tree(doc: &Document, node: &Dictionary, key: &[u8], depth: usize, out: &mut Vec<(Object, Object)>) {
    if depth > MAX_DEPTH {
        return;
    }
    if let Ok(Object::Array(items)) = node.get_deref(key, doc) {
        for pair in items.chunks_exact(2) {
            out.push((pair[0].clone(), pair[1].clone()));
        }
    }
    if let Ok(Object::Array(kids)) = node.get_deref(b"Kids", doc) {
        for kid in kids {
            if let Ok((_, Object::Dictionary(dict))) = doc.dereference(kid) {
                collect_tree(doc, dict, key, depth + 1, out);
            }
        }
    }
}

struct Labels(Vec<(usize, Dictionary)>);

impl Labels {
    fn read(doc: &Document) -> Option<Self> {
        let tree = doc.catalog().ok()?.get_deref(b"PageLabels", doc).ok()?.as_dict().ok()?;
        let mut entries = Vec::new();
        collect_tree(doc, tree, b"Nums", 0, &mut entries);
        let mut ranges: Vec<(usize, Dictionary)> = entries
            .iter()
            .filter_map(|(start, style)| {
                let start = usize::try_from(doc.dereference(start).ok()?.1.as_i64().ok()?).ok()?;
                Some((start, doc.dereference(style).ok()?.1.as_dict().ok()?.clone()))
            })
            .collect();
        ranges.sort_by_key(|(start, _)| *start);
        (!ranges.is_empty()).then_some(Self(ranges))
    }

    fn of(&self, page: usize) -> Dictionary {
        let Some((start, style)) = self.0.iter().rev().find(|(start, _)| *start <= page) else {
            return numbered(page);
        };
        let mut style = style.clone();
        if style.has(b"S") {
            let first = style.get(b"St").ok().and_then(number).unwrap_or(1.0) as i64;
            style.set("St", first + (page - start) as i64);
        }
        style
    }
}

fn numbered(page: usize) -> Dictionary {
    dictionary! { "S" => "D", "St" => page as i64 + 1 }
}

pub enum Origin {
    Kept(usize),
    Blank,
    Pasted(usize),
}

pub fn relabel(doc: &mut Document, order: &[Origin]) {
    relabel_with(doc, order, None);
}

fn relabel_with(doc: &mut Document, order: &[Origin], pasted: Option<Labels>) {
    let kept = Labels::read(doc);
    if kept.is_none() && pasted.is_none() {
        return;
    }
    let style = |labels: &Option<Labels>, page: usize, now: usize| labels.as_ref().map_or_else(|| numbered(now), |labels| labels.of(page));
    let nums = order
        .iter()
        .enumerate()
        .flat_map(|(now, origin)| {
            let label = match origin {
                Origin::Kept(page) => style(&kept, *page, now),
                Origin::Pasted(page) => style(&pasted, *page, now),
                Origin::Blank => numbered(now),
            };
            [Object::Integer(now as i64), label.into()]
        })
        .collect();
    if let Ok(catalog) = doc.catalog_mut() {
        catalog.set("PageLabels", dictionary! { "Nums" => Object::Array(nums) });
    }
}

pub fn name_pages(catalog: &mut Dictionary, labels: &[String]) {
    if labels.iter().enumerate().all(|(i, label)| *label == (i + 1).to_string()) {
        catalog.remove(b"PageLabels");
        return;
    }
    let nums = labels.iter().enumerate().flat_map(|(i, label)| [Object::Integer(i as i64), dictionary! { "P" => text_string(label) }.into()]).collect();
    catalog.set("PageLabels", dictionary! { "Nums" => Object::Array(nums) });
}

pub fn blank(parent: ObjectId, width: f64, height: f64) -> Dictionary {
    let area = || Object::Array([0.0, 0.0, width, height].map(Object::Real).to_vec());
    dictionary! { "Type" => "Page", "Parent" => parent, "MediaBox" => area(), "CropBox" => area(), "Rotate" => 0, "Resources" => Dictionary::new() }
}

struct Slot {
    after: usize,
    total: usize,
    neighbor: ObjectId,
    parent: ObjectId,
}

impl Slot {
    fn find(doc: &Document, after: u32) -> Result<Self, String> {
        let ids: Vec<ObjectId> = doc.page_iter().collect();
        let after = (after as usize).min(ids.len());
        let neighbor = ids[after.max(1) - 1];
        let parent = doc.get_dictionary(neighbor).and_then(|page| page.get(b"Parent")).and_then(Object::as_reference).map_err(|e| e.to_string())?;
        Ok(Self { after, total: ids.len(), neighbor, parent })
    }

    fn order(&self, made: impl Iterator<Item = Origin>) -> Vec<Origin> {
        (0..self.after).map(Origin::Kept).chain(made).chain((self.after..self.total).map(Origin::Kept)).collect()
    }
}

pub fn without_markups(document: &mut Document) {
    let pages: Vec<ObjectId> = document.page_iter().collect();
    for page in pages {
        let notes = document.get_dictionary(page).ok().and_then(|dict| dict.get_deref(b"Annots", document).ok()).and_then(|notes| notes.as_array().ok()).cloned().unwrap_or_default();
        let fields: Vec<Object> = notes
            .into_iter()
            .filter(|note| {
                let dict = document.dereference(note).ok().and_then(|(_, note)| note.as_dict().ok());
                dict.and_then(|dict| dict.get_deref(b"Subtype", document).ok()).and_then(|kind| kind.as_name().ok()) == Some(b"Widget")
            })
            .collect();
        if let Ok(dict) = document.get_dictionary_mut(page) {
            dict.set("Annots", fields);
        }
    }
}

pub fn insert_blank(doc: &mut Document, after: u32, width: f64, height: f64, count: u32) -> Result<(), String> {
    let slot = Slot::find(doc, after)?;
    let made = (0..count).map(|_| doc.add_object(blank(slot.parent, width, height)).into()).collect();
    put_in(doc, &slot, made)?;
    relabel(doc, &slot.order((0..count).map(|_| Origin::Blank)));
    Ok(())
}

pub fn paste(doc: &mut Document, mut source: Document, after: u32) -> Result<(), String> {
    const HANDED_DOWN: [&[u8]; 4] = [b"Resources", b"MediaBox", b"CropBox", b"Rotate"];
    let slot = Slot::find(doc, after)?;
    source.renumber_objects_with(doc.max_id + 1);
    let ids: Vec<ObjectId> = source.page_iter().collect();
    for id in &ids {
        let handed: Vec<_> = HANDED_DOWN.iter().filter_map(|key| Some((*key, inherited(&source, *id, key)?.clone()))).collect();
        let page = source.get_dictionary_mut(*id).map_err(|e| e.to_string())?;
        for (key, value) in handed {
            page.set(key, value);
        }
        page.set("Parent", slot.parent);
        page.remove(b"StructParents");
    }
    let labels = Labels::read(&source);
    let mut waiting = ids.clone();
    while let Some(id) = waiting.pop() {
        let Some(object) = source.objects.remove(&id) else { continue };
        references(&object, &mut waiting);
        doc.objects.insert(id, object);
    }
    doc.max_id = doc.max_id.max(source.max_id);
    put_in(doc, &slot, ids.iter().map(|id| (*id).into()).collect())?;
    relabel_with(doc, &slot.order((0..ids.len()).map(Origin::Pasted)), labels);
    Ok(())
}

pub fn references(object: &Object, out: &mut Vec<ObjectId>) {
    match object {
        Object::Reference(id) => out.push(*id),
        Object::Array(items) => items.iter().for_each(|item| references(item, out)),
        Object::Dictionary(dict) => dict.iter().for_each(|(_, value)| references(value, out)),
        Object::Stream(stream) => stream.dict.iter().for_each(|(_, value)| references(value, out)),
        _ => {}
    }
}

fn put_in(doc: &mut Document, slot: &Slot, made: Vec<Object>) -> Result<(), String> {
    let (count, parent, neighbor) = (made.len() as i64, slot.parent, slot.neighbor);
    let (_, kids) = doc.get_dictionary(parent).and_then(|node| node.get(b"Kids")).and_then(|kids| doc.dereference(kids)).map_err(|e| e.to_string())?;
    let mut kids = kids.as_array().map_err(|e| e.to_string())?.clone();
    let beside = kids.iter().position(|kid| kid.as_reference().is_ok_and(|id| id == neighbor)).ok_or("The page list couldn't be read.")?;
    let at = if slot.after == 0 { beside } else { beside + 1 };
    kids.splice(at..at, made);
    doc.get_dictionary_mut(parent).map_err(|e| e.to_string())?.set("Kids", kids);
    let mut node = Some(parent);
    for _ in 0..MAX_DEPTH {
        let Some(id) = node else { break };
        let total = doc.get_dictionary(id).ok().and_then(|dict| dict.get_deref(b"Count", doc).ok()).and_then(number).unwrap_or(0.0) as i64;
        let dict = doc.get_dictionary_mut(id).map_err(|e| e.to_string())?;
        dict.set("Count", total + count);
        node = dict.get(b"Parent").and_then(Object::as_reference).ok();
    }
    Ok(())
}

pub struct Destinations {
    pages: HashMap<ObjectId, u32>,
    named: HashMap<Vec<u8>, Object>,
}

impl Destinations {
    pub fn new(doc: &Document) -> Self {
        let pages = doc.page_iter().enumerate().map(|(i, id)| (id, i as u32 + 1)).collect();
        let mut named = HashMap::new();
        if let Ok(catalog) = doc.catalog() {
            if let Ok(Object::Dictionary(old)) = catalog.get_deref(b"Dests", doc) {
                for (name, value) in old.iter() {
                    named.insert(name.clone(), value.clone());
                }
            }
            let tree = catalog
                .get_deref(b"Names", doc)
                .ok()
                .and_then(|names| names.as_dict().ok())
                .and_then(|names| names.get_deref(b"Dests", doc).ok())
                .and_then(|dests| dests.as_dict().ok());
            if let Some(tree) = tree {
                let mut entries = Vec::new();
                collect_tree(doc, tree, b"Names", 0, &mut entries);
                for (name, value) in entries {
                    if let Object::String(bytes, _) = name {
                        named.insert(bytes, value);
                    }
                }
            }
        }
        Self { pages, named }
    }

    pub fn page(&self, doc: &Document, target: &Object, depth: usize) -> Option<u32> {
        if depth > 8 {
            return None;
        }
        let (_, target) = doc.dereference(target).ok()?;
        match target {
            Object::Array(items) => match items.first()? {
                Object::Reference(id) => self.pages.get(id).copied(),
                Object::Integer(index) => u32::try_from(index + 1).ok(),
                _ => None,
            },
            Object::Name(name) | Object::String(name, _) => self.page(doc, self.named.get(name)?, depth + 1),
            Object::Dictionary(dict) => self.page(doc, dict.get(b"D").ok()?, depth + 1),
            _ => None,
        }
    }
}

pub fn bookmarks(doc: &Document) -> Vec<Bookmark> {
    let mut out = Vec::new();
    let Some(first) = doc
        .catalog()
        .ok()
        .and_then(|c| c.get_deref(b"Outlines", doc).ok())
        .and_then(|o| o.as_dict().ok())
        .and_then(|o| o.get(b"First").ok())
        .and_then(|o| o.as_reference().ok())
    else {
        return out;
    };
    let destinations = Destinations::new(doc);
    let mut seen = HashSet::new();
    let mut stack = vec![(first, 0)];
    while let Some((id, level)) = stack.pop() {
        if out.len() >= MAX_BOOKMARKS || !seen.insert(id) {
            continue;
        }
        let Ok(dict) = doc.get_dictionary(id) else {
            continue;
        };
        let target = dict.get(b"Dest").ok().or_else(|| dict.get(b"A").ok());
        out.push(Bookmark {
            title: text(doc, dict, b"Title"),
            page: target.and_then(|t| destinations.page(doc, t, 0)),
            level,
        });
        if let Ok(next) = dict.get(b"Next").and_then(Object::as_reference) {
            stack.push((next, level));
        }
        if let Ok(child) = dict.get(b"First").and_then(Object::as_reference) {
            stack.push((child, level + 1));
        }
    }
    out
}
