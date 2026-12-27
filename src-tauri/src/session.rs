use crate::annotate::apply_edits;
use crate::model::{ComposedPage, DocumentInfo, Edits, Handle, Layer, PageOp, Reopened, Rescued};
use crate::pages::Origin;
use crate::recovery::{Original, Recovery};
use crate::{compose, flatten, headers, mail, ocr, outline, overlay, pages, picture, read, replace, resize};
use lopdf::{Document, Object, dictionary};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;

pub struct Opened {
    path: PathBuf,
    bytes: Arc<Vec<u8>>,
    parsed: Arc<OnceLock<Outcome<Document>>>,
    disk_time: Mutex<Option<SystemTime>>,
}

#[derive(Default)]
pub struct Session {
    next: AtomicU32,
    documents: Mutex<HashMap<u32, Arc<Opened>>>,
    copied: Mutex<Option<Vec<u8>>>,
    recovery: OnceLock<Recovery>,
    mailed: Mutex<Vec<PathBuf>>,
}

type Outcome<T> = Result<T, String>;

impl Opened {
    fn new(path: PathBuf, bytes: Vec<u8>) -> Self {
        Self { disk_time: Mutex::new(disk_time(&path)), path, bytes: Arc::new(bytes), parsed: Arc::default() }
    }

    fn document(&self) -> Outcome<&Document> {
        self.parsed.get_or_init(|| parse(&self.bytes)).as_ref().map_err(String::clone)
    }

    fn handle(&self, id: u32) -> Handle {
        Handle {
            id,
            path: self.path.to_string_lossy().into_owned(),
            name: self.path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        }
    }

    fn edited(&self, edits: &Edits) -> Outcome<Vec<u8>> {
        apply_edits(&self.bytes, self.document()?, edits)
    }
}

fn parse(bytes: &[u8]) -> Outcome<Document> {
    let document = Document::load_mem(bytes).map_err(|error| format!("This file couldn't be read as a PDF ({error})."))?;
    if document.page_iter().next().is_none() {
        return Err("This PDF is password protected or has no pages.".into());
    }
    Ok(document)
}

fn disk_time(path: &Path) -> Option<SystemTime> {
    fs::metadata(path).and_then(|meta| meta.modified()).ok()
}

pub fn write_safely(path: &Path, bytes: &[u8]) -> Outcome<()> {
    let folder = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let file_name = path.file_name().ok_or("That isn't a file name.")?.to_string_lossy();
    let draft = folder.join(format!(".{file_name}.{}.tmp", std::process::id()));
    let attempt = || -> std::io::Result<()> {
        let mut file = fs::File::create(&draft)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        if let Ok(meta) = fs::metadata(path) {
            fs::set_permissions(&draft, meta.permissions())?;
        }
        fs::rename(&draft, path)
    };
    attempt().map_err(|error| {
        let _ = fs::remove_file(&draft);
        format!("Couldn't save {}: {error}", path.display())
    })
}

pub fn read_file(path: &Path) -> Outcome<Vec<u8>> {
    fs::read(path).map_err(|error| format!("Couldn't open {}: {error}", path.display()))
}

fn saved(document: &mut Document) -> Outcome<Vec<u8>> {
    let mut out = Vec::new();
    document.save_to(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

impl Session {
    pub fn with_recovery(folder: PathBuf) -> Self {
        let session = Self::default();
        session.recover_in(folder);
        session
    }

    pub fn recover_in(&self, folder: PathBuf) {
        let _ = self.recovery.set(Recovery::new(folder));
    }

    fn put(&self, opened: Opened) -> Handle {
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let handle = opened.handle(id);
        self.documents.lock().unwrap().insert(id, Arc::new(opened));
        handle
    }

    pub fn keep(&self, id: u32, state: String) -> Outcome<()> {
        let Some(recovery) = self.recovery.get() else { return Ok(()) };
        let opened = self.get(id)?;
        let original = Original { path: opened.path.clone(), bytes: opened.bytes.clone(), disk_time: *opened.disk_time.lock().unwrap() };
        recovery.keep(id, &original, state)
    }

    pub fn keep_picture(&self, id: u32, picture: &str, data: &str) -> Outcome<()> {
        self.recovery.get().map_or(Ok(()), |recovery| recovery.keep_picture(id, picture, data))
    }

    pub fn forget(&self, id: u32) {
        if let Some(recovery) = self.recovery.get() {
            recovery.forget(id);
        }
    }

    pub fn recoverable(&self) -> Vec<Rescued> {
        self.recovery.get().map(Recovery::list).unwrap_or_default()
    }

    pub fn recover(&self, key: &str) -> Outcome<Reopened> {
        let rescue = self.recovery.get().ok_or("There is nothing to recover.")?.open(key)?;
        let Original { path, bytes, disk_time } = rescue.original;
        let handle = self.put(Opened { path, bytes, parsed: Arc::default(), disk_time: Mutex::new(disk_time) });
        Ok(Reopened { handle, state: rescue.state, pictures: rescue.pictures })
    }

    pub fn discard(&self, key: &str) -> Outcome<()> {
        self.recovery.get().map_or(Ok(()), |recovery| recovery.discard(key))
    }

    pub fn finish(&self) {
        for folder in self.mailed.lock().unwrap().drain(..) {
            let _ = fs::remove_dir_all(folder);
        }
        if let Some(recovery) = self.recovery.get() {
            recovery.finish();
        }
    }

    pub fn repair(&self, id: u32, bytes: &[u8], pages: usize) -> Outcome<()> {
        let opened = self.get(id)?;
        let mut document = parse(bytes)?;
        if document.page_iter().count() != pages {
            return Err("Some pages couldn't be read, so nothing was changed.".into());
        }
        document.prune_objects();
        self.swap(id, &opened, saved(&mut document)?);
        Ok(())
    }

    fn swap(&self, id: u32, opened: &Opened, bytes: Vec<u8>) {
        let changed = Opened { disk_time: Mutex::new(*opened.disk_time.lock().unwrap()), path: opened.path.clone(), bytes: Arc::new(bytes), parsed: Arc::default() };
        self.documents.lock().unwrap().insert(id, Arc::new(changed));
    }

    pub fn compose(&self, path: &str, sheets: &[ComposedPage], pictures: &BTreeMap<String, String>) -> Outcome<()> {
        write_safely(Path::new(path), &saved(&mut compose::build(sheets, pictures)?)?)
    }

    pub fn write_file(&self, path: &str, bytes: &[u8], fresh: bool) -> Outcome<()> {
        let wanted = Path::new(path);
        let (stem, extension) = (wanted.file_stem().unwrap_or_default().to_string_lossy(), wanted.extension().unwrap_or_default().to_string_lossy());
        let mut target = wanted.to_path_buf();
        for copy in 2.. {
            if !fresh || !target.exists() {
                break;
            }
            target = wanted.with_file_name(format!("{stem} ({copy}).{extension}"));
        }
        write_safely(&target, bytes)
    }

    pub fn page_count(&self, path: &str) -> Outcome<u32> {
        Ok(parse(&read_file(Path::new(path))?)?.page_iter().count() as u32)
    }

    pub fn email(&self, id: u32, edits: &Edits, pages: Option<&[u32]>, window: isize) -> Outcome<()> {
        let opened = self.get(id)?;
        let bytes = match pages {
            Some(pages) => self.only(id, edits, pages)?,
            None => opened.edited(edits)?,
        };
        let folder = std::env::temp_dir().join(format!("blueprint-mail-{}-{}", std::process::id(), self.next.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
        let file = folder.join(opened.path.file_name().ok_or("That isn't a file name.")?);
        self.mailed.lock().unwrap().push(folder);
        write_safely(&file, &bytes)?;
        mail::attach(&file, window)
    }

    fn get(&self, id: u32) -> Outcome<Arc<Opened>> {
        self.documents.lock().unwrap().get(&id).cloned().ok_or_else(|| "That document is no longer open.".into())
    }

    pub fn open(&self, path: &str) -> Outcome<Handle> {
        let path = PathBuf::from(path);
        let bytes = read_file(&path)?;
        Ok(self.put(Opened::new(path, bytes)))
    }

    pub fn inspect(&self, id: u32) -> Outcome<DocumentInfo> {
        let opened = self.get(id)?;
        let document = opened.document()?;
        Ok(DocumentInfo {
            pages: pages::list(document),
            bookmarks: outline::read(document),
            annotations: read::annotations(document),
            locked: document.is_encrypted() || document.was_encrypted(),
            headers: headers::read(document),
        })
    }

    pub fn bytes(&self, id: u32) -> Outcome<Vec<u8>> {
        Ok(self.get(id)?.bytes.to_vec())
    }

    pub fn picture(&self, id: u32, object: u32) -> Outcome<String> {
        let opened = self.get(id)?;
        picture::read(opened.document()?, object)
    }

    pub fn overlay(&self, layers: &[Layer], path: &str) -> Outcome<()> {
        let opened = layers.iter().map(|layer| self.get(layer.id)).collect::<Outcome<Vec<_>>>()?;
        let sheets = opened.iter().zip(layers).map(|(opened, layer)| Ok((opened.document()?, layer))).collect::<Outcome<Vec<_>>>()?;
        write_safely(Path::new(path), &saved(&mut overlay::build(&sheets)?)?)
    }

    pub fn close(&self, id: u32) {
        self.documents.lock().unwrap().remove(&id);
    }

    pub fn save(&self, id: u32, path: Option<&str>, edits: &Edits) -> Outcome<Handle> {
        let opened = self.get(id)?;
        let target = path.map(PathBuf::from).unwrap_or_else(|| opened.path.clone());
        let same = target == opened.path;
        let mut known = opened.disk_time.lock().unwrap();
        if same && target.exists() && *known != disk_time(&target) {
            return Err("This file changed on disk after it was opened. Use Save As so nobody's work is lost.".into());
        }
        write_safely(&target, &opened.edited(edits)?)?;
        if same {
            *known = disk_time(&target);
            return Ok(opened.handle(id));
        }
        drop(known);
        let moved = Opened {
            disk_time: Mutex::new(disk_time(&target)),
            path: target,
            bytes: opened.bytes.clone(),
            parsed: opened.parsed.clone(),
        };
        let handle = moved.handle(id);
        self.documents.lock().unwrap().insert(id, Arc::new(moved));
        Ok(handle)
    }

    pub fn change_pages(&self, id: u32, edits: &Edits, op: &PageOp) -> Outcome<()> {
        let opened = self.get(id)?;
        let mut document = parse(&opened.edited(edits)?)?;
        match op {
            PageOp::Rotate { pages: chosen, degrees } => {
                let ids = document.get_pages();
                for page in chosen {
                    let Some(page_id) = ids.get(page) else { continue };
                    let turned = (pages::rotation(&document, *page_id) + degrees).rem_euclid(360);
                    document.get_dictionary_mut(*page_id).map_err(|e| e.to_string())?.set("Rotate", turned);
                }
            }
            PageOp::Delete { pages: chosen } => {
                if chosen.len() >= document.page_iter().count() {
                    return Err("A PDF needs at least one page.".into());
                }
                let order: Vec<Origin> = (0..document.page_iter().count()).filter(|page| !chosen.contains(&(*page as u32 + 1))).map(Origin::Kept).collect();
                pages::relabel(&mut document, &order);
                document.delete_pages(chosen);
            }
            PageOp::Flatten { pages: chosen } => flatten::flatten(&mut document, chosen)?,
            PageOp::Insert { after, width, height, count } => pages::insert_blank(&mut document, *after, *width, *height, *count)?,
            PageOp::Paste { after, path } => {
                let bytes = match path {
                    Some(path) => read_file(Path::new(path))?,
                    None => self.copied.lock().unwrap().clone().ok_or("No pages have been copied.")?,
                };
                pages::paste(&mut document, parse(&bytes)?, *after)?;
            }
            PageOp::Ocr { read } => ocr::write(&mut document, read)?,
            PageOp::Resize { pages: chosen, width, height, fit } => resize::resize(&mut document, chosen, *width, *height, *fit)?,
            PageOp::Replace { pages: chosen, path, from, content_only } => replace::replace(&mut document, parse(&read_file(Path::new(path))?)?, chosen, from, *content_only)?,
            PageOp::Headers { headers } => headers::write(&mut document, headers)?,
        }
        self.swap(id, &opened, saved(&mut document)?);
        Ok(())
    }

    pub fn extract(&self, id: u32, edits: &Edits, chosen: &[u32], path: &str) -> Outcome<()> {
        write_safely(Path::new(path), &self.only(id, edits, chosen)?)
    }

    pub fn printable(&self, id: u32, edits: &Edits, markups: bool) -> Outcome<Vec<u8>> {
        let opened = self.get(id)?;
        let edited = opened.edited(edits)?;
        if markups {
            return Ok(edited);
        }
        let mut document = parse(&edited)?;
        pages::without_markups(&mut document);
        saved(&mut document)
    }

    pub fn copy_pages(&self, id: u32, edits: &Edits, chosen: &[u32]) -> Outcome<()> {
        let bytes = self.only(id, edits, chosen)?;
        *self.copied.lock().unwrap() = Some(bytes);
        Ok(())
    }

    fn only(&self, id: u32, edits: &Edits, chosen: &[u32]) -> Outcome<Vec<u8>> {
        let opened = self.get(id)?;
        let mut document = parse(&opened.edited(edits)?)?;
        let others: Vec<u32> = document.get_pages().keys().copied().filter(|page| !chosen.contains(page)).collect();
        let order: Vec<Origin> = (0..document.page_iter().count()).filter(|page| chosen.contains(&(*page as u32 + 1))).map(Origin::Kept).collect();
        pages::relabel(&mut document, &order);
        document.delete_pages(&others);
        if let Ok(catalog) = document.catalog_mut() {
            for key in [b"Outlines".as_slice(), b"Names", b"Dests", b"OpenAction", b"StructTreeRoot"] {
                catalog.remove(key);
            }
        }
        document.prune_objects();
        saved(&mut document)
    }

    pub fn create(&self, path: &str, width: f64, height: f64, count: u32) -> Outcome<()> {
        let mut document = Document::with_version("1.7");
        let root = document.new_object_id();
        let kids: Vec<Object> = (0..count.max(1)).map(|_| document.add_object(pages::blank(root, width, height)).into()).collect();
        document.objects.insert(root, dictionary! { "Type" => "Pages", "Count" => kids.len() as i64, "Kids" => kids }.into());
        let catalog = document.add_object(dictionary! { "Type" => "Catalog", "Pages" => root });
        document.trailer.set("Root", catalog);
        write_safely(Path::new(path), &saved(&mut document)?)
    }

    pub fn user(&self) -> String {
        std::env::var("USERNAME").or_else(|_| std::env::var("USER")).unwrap_or_default()
    }

    pub fn write_text(&self, path: &str, content: &str) -> Outcome<()> {
        write_safely(Path::new(path), content.as_bytes())
    }
}
