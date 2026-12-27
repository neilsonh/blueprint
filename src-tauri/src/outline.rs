use crate::model::{Bookmark, PlacedBookmark};
use crate::pages::{Destinations, number, text};
use lopdf::{Dictionary, Document, Object, ObjectId, text_string};
use std::collections::{HashMap, HashSet};

const MOST: usize = 20_000;
const PLACES: [&[u8]; 6] = [b"First", b"Last", b"Next", b"Prev", b"Parent", b"Count"];

fn walk(doc: &Document) -> Vec<(ObjectId, u32)> {
    let mut out = Vec::new();
    let first = doc.catalog().and_then(|catalog| catalog.get_deref(b"Outlines", doc)).and_then(Object::as_dict).and_then(|root| root.get(b"First")).and_then(Object::as_reference);
    let mut stack: Vec<(ObjectId, u32)> = first.into_iter().map(|id| (id, 0)).collect();
    let mut seen = HashSet::new();
    while let Some((id, level)) = stack.pop() {
        if out.len() >= MOST || !seen.insert(id) {
            continue;
        }
        let Ok(dict) = doc.get_dictionary(id) else { continue };
        out.push((id, level));
        stack.extend(dict.get(b"Next").and_then(Object::as_reference).map(|next| (next, level)));
        stack.extend(dict.get(b"First").and_then(Object::as_reference).map(|child| (child, level + 1)));
    }
    out
}

fn goal(doc: &Document, dict: &Dictionary, destinations: &Destinations) -> Option<u32> {
    let target = dict.get(b"Dest").or_else(|_| dict.get(b"A")).ok()?;
    destinations.page(doc, target, 0)
}

pub fn read(doc: &Document) -> Vec<Bookmark> {
    let destinations = Destinations::new(doc);
    walk(doc)
        .into_iter()
        .filter_map(|(id, level)| {
            let dict = doc.get_dictionary(id).ok()?;
            Some(Bookmark { title: text(doc, dict, b"Title"), page: goal(doc, dict, &destinations), level, source: id.0 })
        })
        .collect()
}

pub fn write(doc: &Document, next: &mut Document, catalog: &mut Dictionary, marks: &[PlacedBookmark], pages: &[ObjectId]) {
    if marks.is_empty() {
        catalog.remove(b"Outlines");
        return;
    }
    let known: HashMap<u32, ObjectId> = walk(doc).into_iter().map(|(id, _)| (id.0, id)).collect();
    let destinations = Destinations::new(doc);
    let root = next.new_object_id();
    let ids: Vec<ObjectId> = marks.iter().map(|_| next.new_object_id()).collect();
    let mut parents: Vec<Option<usize>> = Vec::with_capacity(marks.len());
    let mut children: Vec<Vec<usize>> = vec![Vec::new(); marks.len()];
    let mut top = Vec::new();
    let mut trail: Vec<usize> = Vec::new();
    for (i, mark) in marks.iter().enumerate() {
        trail.truncate(mark.level as usize);
        let parent = trail.last().copied();
        match parent {
            Some(parent) => children[parent].push(i),
            None => top.push(i),
        }
        parents.push(parent);
        trail.push(i);
    }
    let sources: Vec<Option<&Dictionary>> = marks.iter().map(|mark| doc.get_dictionary(*known.get(&mark.source?)?).ok()).collect();
    let shut = |i: usize| sources[i].is_some_and(|dict| dict.get_deref(b"Count", doc).ok().and_then(number).is_some_and(|count| count < 0.0));
    let mut shown = vec![0i64; marks.len()];
    let seen = |i: usize, shown: &[i64]| 1 + if shut(i) { 0 } else { shown[i] };
    for i in (0..marks.len()).rev() {
        shown[i] = children[i].iter().map(|child| seen(*child, &shown)).sum();
    }
    let ends = |dict: &mut Dictionary, kids: &[usize]| {
        if let (Some(first), Some(last)) = (kids.first(), kids.last()) {
            dict.set("First", ids[*first]);
            dict.set("Last", ids[*last]);
        }
    };
    for (i, mark) in marks.iter().enumerate() {
        let mut dict = sources[i].cloned().unwrap_or_default();
        for key in PLACES {
            dict.remove(key);
        }
        if sources[i].is_none_or(|source| goal(doc, source, &destinations) != mark.page) {
            dict.remove(b"A");
            dict.remove(b"Dest");
            if let Some(page) = mark.page.and_then(|page| pages.get(page.checked_sub(1)? as usize)) {
                dict.set("Dest", vec![(*page).into(), "Fit".into()]);
            }
        }
        dict.set("Title", text_string(&mark.title));
        dict.set("Parent", parents[i].map_or(root, |parent| ids[parent]));
        let siblings = parents[i].map_or(&top, |parent| &children[parent]);
        let at = siblings.binary_search(&i).unwrap_or_default();
        if at > 0 {
            dict.set("Prev", ids[siblings[at - 1]]);
        }
        if let Some(after) = siblings.get(at + 1) {
            dict.set("Next", ids[*after]);
        }
        if !children[i].is_empty() {
            ends(&mut dict, &children[i]);
            dict.set("Count", if shut(i) { -shown[i] } else { shown[i] });
        }
        next.objects.insert(ids[i], dict.into());
    }
    let mut outline = lopdf::dictionary! { "Type" => "Outlines", "Count" => top.iter().map(|i| seen(*i, &shown)).sum::<i64>() };
    ends(&mut outline, &top);
    next.objects.insert(root, outline.into());
    catalog.set("Outlines", root);
}
