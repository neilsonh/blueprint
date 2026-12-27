use crate::annotate::Appearance;
use crate::model::{ComposedPage, Rect};
use crate::overlay::reals;
use crate::picture;
use lopdf::{Dictionary, Document, Object, dictionary};
use std::collections::BTreeMap;

pub fn build(sheets: &[ComposedPage], pictures: &BTreeMap<String, String>) -> Result<Document, String> {
    let mut doc = Document::with_version("1.7");
    let mut stored = Dictionary::new();
    for (name, data) in pictures {
        stored.set(name.as_str(), picture::store(&mut doc, data)?);
    }
    let stored = doc.add_object(stored);
    let root = doc.new_object_id();
    let mut kids: Vec<Object> = Vec::new();
    for sheet in sheets {
        let mut appearance = Appearance::default();
        for op in &sheet.ops {
            appearance.draw(op);
        }
        let area = Rect { x: 0.0, y: 0.0, width: sheet.width, height: sheet.height };
        let mut form = appearance.stream(&area, &[1.0, 0.0, 0.0, -1.0, 0.0, sheet.height], None);
        if let Ok(Object::Dictionary(resources)) = form.dict.get_mut(b"Resources") {
            resources.set("XObject", stored);
        }
        let form = doc.add_object(form);
        let contents = doc.add_object(lopdf::Stream::new(Dictionary::new(), b"/Sheet Do".to_vec()));
        let page = dictionary! {
            "Type" => "Page", "Parent" => root, "Contents" => contents, "MediaBox" => reals([0.0, 0.0, sheet.width, sheet.height]),
            "Resources" => dictionary! { "XObject" => dictionary! { "Sheet" => form } },
        };
        kids.push(doc.add_object(page).into());
    }
    doc.objects.insert(root, dictionary! { "Type" => "Pages", "Count" => kids.len() as i64, "Kids" => kids }.into());
    let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => root });
    doc.trailer.set("Root", catalog);
    Ok(doc)
}
