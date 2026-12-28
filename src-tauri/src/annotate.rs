use crate::model::{Edits, MarkupOut, Matrix, Measure, Op, Point, Rect, ReplyOut, Target};
use crate::pages::{apply, geometry, map_rect, name_pages};
use crate::{outline, picture};
use crate::read::{annotation_refs, answers};
use lopdf::{Dictionary, Document, IncrementalDocument, Object, ObjectId, Stream, dictionary, text_string};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt::Write as _;

const PRINT: i64 = 4;
const LOCKED: i64 = 128;
const RECT_PAD: f64 = 1.0;
const STEADY: i64 = PRINT | 8 | 16;

fn real(value: f64) -> Object {
    Object::Real(value)
}

fn reals(values: impl IntoIterator<Item = f64>) -> Object {
    Object::Array(values.into_iter().map(real).collect())
}

fn name(value: &str) -> Object {
    Object::Name(value.as_bytes().to_vec())
}

fn rgb(hex: &str) -> [f64; 3] {
    let digits = hex.trim_start_matches('#');
    let part = |at: usize| digits.get(at..at + 2).and_then(|v| u8::from_str_radix(v, 16).ok()).unwrap_or(0) as f64 / 255.0;
    [part(0), part(2), part(4)]
}

fn flat(points: &[Point], m: &Matrix) -> Vec<f64> {
    points
        .iter()
        .flat_map(|p| {
            let at = apply(m, p.x, p.y);
            [at.x, at.y]
        })
        .collect()
}

pub fn win_ansi(text: &str) -> Vec<u8> {
    const HIGH: [(char, u8); 18] = [
        ('€', 0x80), ('‚', 0x82), ('„', 0x84), ('…', 0x85), ('†', 0x86), ('‰', 0x89), ('‹', 0x8b), ('Œ', 0x8c), ('‘', 0x91),
        ('’', 0x92), ('“', 0x93), ('”', 0x94), ('•', 0x95), ('–', 0x96), ('—', 0x97), ('™', 0x99), ('›', 0x9b), ('œ', 0x9c),
    ];
    text.chars()
        .map(|c| match c as u32 {
            0x20..=0x7e | 0xa0..=0xff => c as u32 as u8,
            _ => HIGH.iter().find(|(known, _)| *known == c).map_or(b'?', |(_, byte)| *byte),
        })
        .collect()
}

#[derive(Default)]
pub struct Appearance {
    content: String,
    states: BTreeMap<String, Dictionary>,
    fonts: BTreeMap<String, String>,
}

impl Appearance {
    fn state(&mut self, stroke: f64, fill: f64, multiply: bool) {
        let key = format!("G{}x{}{}", (stroke * 1000.0) as i64, (fill * 1000.0) as i64, if multiply { "m" } else { "" });
        let blend = if multiply { "Multiply" } else { "Normal" };
        self.states.entry(key.clone()).or_insert_with(|| {
            dictionary! { "Type" => "ExtGState", "CA" => real(stroke), "ca" => real(fill), "BM" => name(blend) }
        });
        let _ = writeln!(self.content, "/{key} gs");
    }

    fn color(&mut self, hex: &str, operator: &str) {
        let [r, g, b] = rgb(hex);
        let _ = writeln!(self.content, "{r:.4} {g:.4} {b:.4} {operator}");
    }

    fn trace(&mut self, d: &[(String, Vec<f64>)]) {
        for (command, values) in d {
            for value in values {
                let _ = write!(self.content, "{value:.3} ");
            }
            self.content.push_str(match command.as_str() {
                "M" => "m\n",
                "L" => "l\n",
                "C" => "c\n",
                _ => "h\n",
            });
        }
    }

    pub fn draw(&mut self, op: &Op) {
        self.content.push_str("q\n");
        match op {
            Op::Path { d, stroke, fill, width, dash, stroke_alpha, fill_alpha, multiply, clip } => {
                self.state(*stroke_alpha, *fill_alpha, *multiply);
                if !clip.is_empty() {
                    self.trace(clip);
                    self.content.push_str("W* n\n");
                }
                let stroke = stroke.as_ref().filter(|_| *width > 0.0);
                if let Some(color) = stroke {
                    self.color(color, "RG");
                    let dashes: Vec<String> = dash.iter().map(|v| format!("{v:.3}")).collect();
                    let _ = writeln!(self.content, "{width:.3} w 1 J 1 j [{}] 0 d", dashes.join(" "));
                }
                if let Some(color) = fill {
                    self.color(color, "rg");
                }
                self.trace(d);
                self.content.push_str(match (stroke.is_some(), fill.is_some()) {
                    (true, true) => "B*\n",
                    (true, false) => "S\n",
                    (false, true) => "f*\n",
                    _ => "n\n",
                });
            }
            Op::Image { x, y, width, height, turns, angle, named, alpha } => {
                self.state(*alpha, *alpha, false);
                if *angle != 0.0 {
                    let (sin, cos) = angle.sin_cos();
                    let (cx, cy) = (x + width / 2.0, y + height / 2.0);
                    let _ = writeln!(self.content, "{cos:.6} {sin:.6} {:.6} {cos:.6} {:.4} {:.4} cm", -sin, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy);
                }
                let (right, bottom) = (x + width, y + height);
                let m = match turns.rem_euclid(4) {
                    1 => [0.0, *height, *width, 0.0, *x, *y],
                    2 => [-width, 0.0, 0.0, *height, right, *y],
                    3 => [0.0, -height, -width, 0.0, right, bottom],
                    _ => [*width, 0.0, 0.0, -height, *x, bottom],
                };
                let placed: Vec<String> = m.iter().map(|v| format!("{v:.3}")).collect();
                let _ = writeln!(self.content, "{} cm /{} Do", placed.join(" "), named.as_deref().unwrap_or("Picture"));
            }
            Op::Text { x, y, angle, size, font, color, text, alpha } => {
                self.state(*alpha, *alpha, false);
                self.color(color, "rg");
                let count = self.fonts.len();
                let key = self.fonts.entry(font.clone()).or_insert_with(|| format!("F{count}")).clone();
                let (sin, cos) = angle.sin_cos();
                let _ = write!(self.content, "BT /{key} {size:.3} Tf {cos:.5} {sin:.5} {sin:.5} {:.5} {x:.3} {y:.3} Tm <", -cos);
                for byte in win_ansi(text) {
                    let _ = write!(self.content, "{byte:02x}");
                }
                self.content.push_str("> Tj ET\n");
            }
        }
        self.content.push_str("Q\n");
    }

    pub fn stream(self, bounds: &Rect, matrix: &Matrix, picture: Option<ObjectId>) -> Stream {
        let mut states = Dictionary::new();
        for (key, state) in self.states {
            states.set(key, state);
        }
        let mut fonts = Dictionary::new();
        for (base, key) in self.fonts {
            fonts.set(key, dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => name(&base), "Encoding" => "WinAnsiEncoding" });
        }
        let mut dict = dictionary! {
            "Type" => "XObject",
            "Subtype" => "Form",
            "BBox" => reals([bounds.x, bounds.y, bounds.x + bounds.width, bounds.y + bounds.height]),
            "Matrix" => reals(*matrix),
            "Resources" => dictionary! { "ExtGState" => states, "Font" => fonts },
        };
        if let (Some(id), Ok(Object::Dictionary(resources))) = (picture, dict.get_mut(b"Resources")) {
            resources.set("XObject", dictionary! { "Picture" => id });
        }
        let mut stream = Stream::new(dict, self.content.into_bytes());
        let _ = stream.compress();
        stream
    }
}

pub fn drawn(ops: &[Op], bounds: &Rect, matrix: &Matrix) -> Stream {
    let mut appearance = Appearance::default();
    for op in ops {
        appearance.draw(op);
    }
    appearance.stream(bounds, matrix, None)
}

pub fn rescaled_font(look: &[u8], grown: f64) -> Vec<u8> {
    let look = String::from_utf8_lossy(look);
    let mut words: Vec<String> = look.split_whitespace().map(str::to_string).collect();
    if let Some(at) = words.iter().position(|word| word == "Tf").and_then(|at| at.checked_sub(1)) {
        if let Ok(size) = words[at].parse::<f64>() {
            words[at] = format!("{:.2}", size * grown);
        }
    }
    words.join(" ").into_bytes()
}

fn measure(scale: &Measure) -> Dictionary {
    let format = |unit: &str, factor: f64| {
        Object::Array(vec![Object::Dictionary(
            dictionary! { "Type" => "NumberFormat", "U" => text_string(unit), "C" => real(factor), "D" => 100, "F" => "D" },
        )])
    };
    let mut dict = dictionary! {
        "Type" => "Measure",
        "Subtype" => "RL",
        "R" => text_string(&scale.label),
        "X" => format("ft", scale.feet_per_point),
        "D" => format("ft", 1.0),
        "A" => format("sf", 1.0),
    };
    if let Some(upright) = scale.feet_per_point_y {
        dict.set("Y", format("ft", upright));
        dict.set("CYX", real(1.0));
    }
    dict
}

fn link(dict: &mut Dictionary, target: &Target, pages: &[ObjectId], width: f64) {
    dict.set("Border", reals([0.0, 0.0, width]));
    dict.set("H", "I");
    if let Some(url) = &target.url {
        dict.set("A", dictionary! { "Type" => "Action", "S" => "URI", "URI" => Object::string_literal(url.as_str()) });
    } else if let Some(page) = target.page.and_then(|page| pages.get(page.checked_sub(1)? as usize)) {
        dict.set("Dest", vec![(*page).into(), "Fit".into()]);
    }
}

fn build(markup: &MarkupOut, page: ObjectId, m: &Matrix, appearance: ObjectId, bounds: &Rect) -> Dictionary {
    let user = map_rect(m, bounds);
    let rect = [user.x, user.y, user.x + user.width, user.y + user.height];
    let mut flags = PRINT;
    if markup.locked {
        flags |= LOCKED;
    }
    let mut dict = dictionary! {
        "Type" => "Annot",
        "Subtype" => name(&markup.subtype),
        "P" => page,
        "Rect" => reals(rect),
        "NM" => text_string(&markup.id),
        "T" => text_string(&markup.author),
        "Subj" => text_string(&markup.subject),
        "Contents" => text_string(&markup.contents),
        "CreationDate" => text_string(&markup.created),
        "M" => text_string(&markup.modified),
        "F" => flags,
        "CA" => real(markup.opacity),
        "AP" => dictionary! { "N" => appearance },
        "BPData" => text_string(&markup.data),
        "BPRect" => reals(rect),
        "BPModified" => text_string(&markup.modified),
        "BPContents" => text_string(&markup.contents),
        "BPMatrix" => reals(*m),
    };
    let mut style = dictionary! { "Type" => "Border", "W" => real(markup.width), "S" => if markup.dash.is_empty() { "S" } else { "D" } };
    if !markup.dash.is_empty() {
        style.set("D", reals(markup.dash.iter().copied()));
    }
    dict.set("BS", style);
    if let Some(color) = &markup.color {
        dict.set("C", reals(rgb(color)));
    }
    if let Some(fill) = &markup.fill {
        dict.set("IC", reals(rgb(fill)));
    }
    if let Some(intent) = &markup.intent {
        dict.set("IT", name(intent));
    }
    if !markup.line.is_empty() {
        dict.set("L", reals(flat(&markup.line, m)));
    }
    if !markup.vertices.is_empty() {
        dict.set("Vertices", reals(flat(&markup.vertices, m)));
    }
    if !markup.ink.is_empty() {
        dict.set("InkList", Object::Array(markup.ink.iter().map(|stroke| reals(flat(stroke, m))).collect()));
    }
    if !markup.quads.is_empty() {
        let corners = markup.quads.iter().flat_map(|q| {
            let (right, bottom) = (q.x + q.width, q.y + q.height);
            flat(&[Point { x: q.x, y: q.y }, Point { x: right, y: q.y }, Point { x: q.x, y: bottom }, Point { x: right, y: bottom }], m)
        });
        dict.set("QuadPoints", reals(corners));
    }
    if !markup.callout.is_empty() {
        dict.set("CL", reals(flat(&markup.callout, m)));
    }
    if let Some(inner) = &markup.inner {
        let inner = map_rect(m, inner);
        dict.set("RD", reals([inner.x - rect[0], inner.y - rect[1], rect[2] - inner.x - inner.width, rect[3] - inner.y - inner.height].map(|v| v.max(0.0))));
    }
    if let Some((start, end)) = &markup.line_endings {
        dict.set("LE", Object::Array(vec![name(start), name(end)]));
    }
    if markup.cloud {
        dict.set("BE", dictionary! { "S" => "C", "I" => 2 });
    }
    if markup.subtype == "FreeText" {
        let [r, g, b] = rgb(markup.text_color.as_deref().unwrap_or("#000000"));
        dict.set("DA", text_string(&format!("{r:.3} {g:.3} {b:.3} rg /Helv {:.2} Tf", markup.font_size)));
        dict.set("Q", markup.align);
    }
    if let Some(scale) = &markup.measure {
        dict.set("Measure", measure(scale));
    }
    dict
}

fn reply(markup: &ReplyOut, page: ObjectId, parent: ObjectId, rect: Object, blank: ObjectId) -> Dictionary {
    dictionary! {
        "Type" => "Annot",
        "Subtype" => "Text",
        "P" => page,
        "Rect" => rect,
        "IRT" => parent,
        "RT" => "R",
        "NM" => text_string(&markup.id),
        "T" => text_string(&markup.author),
        "Contents" => text_string(&markup.contents),
        "CreationDate" => text_string(&markup.created),
        "M" => text_string(&markup.modified),
        "F" => STEADY,
        "AP" => dictionary! { "N" => blank },
    }
}

fn standing(doc: &Document, from: ObjectId, removed: &HashSet<u32>, replaced: &HashMap<u32, ObjectId>) -> Option<ObjectId> {
    let mut at = from;
    for _ in 0..32 {
        if let Some(new) = replaced.get(&at.0) {
            return Some(*new);
        }
        if !removed.contains(&at.0) {
            return Some(at);
        }
        at = answers(doc, doc.get_dictionary(at).ok()?)?;
    }
    None
}

struct PageEdits<'a> {
    replies: Vec<&'a ReplyOut>,
    added: Vec<&'a MarkupOut>,
    scale: Option<&'a Option<serde_json::Value>>,
    pages: &'a [ObjectId],
}

fn edit_page(prev: &Document, next: &mut Document, page: ObjectId, edits: &PageEdits, removed: &HashSet<u32>) -> Result<(), String> {
    let mut dict = prev.get_dictionary(page).map_err(|e| e.to_string())?.clone();
    let before = annotation_refs(prev, page);
    let dropped = |entry: &Object| {
        let Object::Reference(id) = entry else { return false };
        if removed.contains(&id.0) {
            return true;
        }
        let parent = prev.get_dictionary(*id).ok().filter(|d| d.has_type(b"Popup") || matches!(d.get(b"Subtype"), Ok(Object::Name(n)) if n == b"Popup"));
        parent
            .and_then(|d| d.get(b"Parent").ok())
            .and_then(|p| p.as_reference().ok())
            .is_some_and(|id| removed.contains(&id.0))
    };
    let mut refs: Vec<Object> = before.iter().filter(|entry| !dropped(entry)).cloned().collect();
    if refs.len() == before.len() && edits.added.is_empty() && edits.replies.is_empty() && edits.scale.is_none() {
        return Ok(());
    }
    let (_, _, matrix) = geometry(prev, page);
    let mut replaced: HashMap<u32, ObjectId> = HashMap::new();
    let mut made: HashMap<&str, ObjectId> = HashMap::new();
    for markup in &edits.added {
        let drawn = markup.bounds.ok_or("A markup has no bounds")?;
        let bounds = Rect {
            x: drawn.x - RECT_PAD,
            y: drawn.y - RECT_PAD,
            width: drawn.width + RECT_PAD * 2.0,
            height: drawn.height + RECT_PAD * 2.0,
        };
        let mut appearance = Appearance::default();
        for op in &markup.ops {
            appearance.draw(op);
        }
        let picture = markup.picture.as_ref().map(|data| picture::store(next, data)).transpose()?;
        let form = next.add_object(appearance.stream(&bounds, &matrix, picture));
        let mut note = build(markup, page, &matrix, form, &bounds);
        if let Some(picture) = picture {
            note.set("BPPicture", picture);
        }
        if markup.subtype == "Link" {
            link(&mut note, markup.target.as_ref().unwrap_or(&Target::default()), edits.pages, markup.width);
        }
        let id = next.add_object(note);
        replaced.extend(markup.source.map(|source| (source, id)));
        made.insert(&markup.id, id);
        refs.push(id.into());
    }
    refs.retain(|entry| {
        let Object::Reference(id) = entry else { return true };
        let Ok(note) = prev.get_dictionary(*id) else { return true };
        let Some(parent) = answers(prev, note).filter(|_| !next.objects.contains_key(id)) else { return true };
        match standing(prev, parent, removed, &replaced) {
            Some(now) if now == parent => true,
            Some(now) => {
                let mut note = note.clone();
                note.set("IRT", now);
                next.objects.insert(*id, note.into());
                true
            }
            None => false,
        }
    });
    for answer in &edits.replies {
        let known = before.iter().filter_map(|entry| entry.as_reference().ok()).find(|id| Some(id.0) == answer.parent);
        let Some(parent) = made.get(answer.markup.as_str()).copied().or(known) else { continue };
        let rect = next.get_dictionary(parent).or_else(|_| prev.get_dictionary(parent)).and_then(|note| note.get(b"Rect")).map_err(|e| e.to_string())?.clone();
        let blank = next.add_object(Appearance::default().stream(&Rect { x: 0.0, y: 0.0, width: 1.0, height: 1.0 }, &[1.0, 0.0, 0.0, 1.0, 0.0, 0.0], None));
        let note = reply(answer, page, parent, rect, blank);
        refs.push(next.add_object(note).into());
    }
    dict.set("Annots", Object::Array(refs));
    if let Some(scale) = edits.scale {
        match scale {
            Some(value) => dict.set("BPScale", text_string(&value.to_string())),
            None => {
                dict.remove(b"BPScale");
            }
        }
    }
    next.objects.insert(page, Object::Dictionary(dict));
    Ok(())
}

fn baseline(doc: &Document) -> Document {
    let mut light = Document::new();
    light.version = doc.version.clone();
    light.trailer = doc.trailer.clone();
    light.max_id = doc.max_id;
    light.xref_start = doc.xref_start;
    light.reference_table.cross_reference_type = doc.reference_table.cross_reference_type;
    light
}

pub fn apply_edits(bytes: &[u8], doc: &Document, edits: &Edits) -> Result<Vec<u8>, String> {
    if doc.is_encrypted() || doc.was_encrypted() {
        return Err("This PDF is password protected, so changes can't be saved into it.".into());
    }
    let removed: HashSet<u32> = edits.removed.iter().copied().collect();
    let mut next = Document::new_from_prev(&baseline(doc));
    let mut by_page: HashMap<u32, Vec<&MarkupOut>> = HashMap::new();
    for markup in &edits.markups {
        by_page.entry(markup.page).or_default().push(markup);
    }
    let mut answers_by_page: HashMap<u32, Vec<&ReplyOut>> = HashMap::new();
    for answer in &edits.replies {
        answers_by_page.entry(answer.page).or_default().push(answer);
    }
    let pages: Vec<ObjectId> = doc.page_iter().collect();
    for (index, page) in pages.iter().copied().enumerate() {
        let number = index as u32 + 1;
        let page_edits = PageEdits {
            added: by_page.remove(&number).unwrap_or_default(),
            replies: answers_by_page.remove(&number).unwrap_or_default(),
            scale: edits.scales.get(&number),
            pages: &pages,
        };
        edit_page(doc, &mut next, page, &page_edits, &removed)?;
    }
    if edits.labels.is_some() || edits.bookmarks.is_some() {
        let root = doc.trailer.get(b"Root").and_then(Object::as_reference).map_err(|e| e.to_string())?;
        let mut catalog = doc.catalog().map_err(|e| e.to_string())?.clone();
        if let Some(labels) = &edits.labels {
            name_pages(&mut catalog, labels);
        }
        if let Some(marks) = &edits.bookmarks {
            outline::write(doc, &mut next, &mut catalog, marks, &pages);
        }
        next.objects.insert(root, catalog.into());
    }
    if next.objects.is_empty() {
        return Ok(bytes.to_vec());
    }
    let mut out = Vec::with_capacity(bytes.len() + 65_536);
    if doc.xref_start != 0 && doc.xref_recovery.is_none() {
        let mut incremental = IncrementalDocument::create_from(bytes.to_vec(), baseline(doc));
        incremental.new_document = next;
        incremental.save_to(&mut out).map_err(|e| e.to_string())?;
        return Ok(out);
    }
    let mut whole = doc.clone();
    whole.max_id = next.max_id;
    whole.objects.append(&mut next.objects);
    whole.save_to(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}
