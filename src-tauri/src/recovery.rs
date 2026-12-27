use crate::model::Rescued;
use crate::session::{read_file, write_safely};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

type Outcome<T> = Result<T, String>;

const PICTURE: &str = "picture-";
const STATE: &str = "state.json";

#[derive(Serialize, Deserialize)]
struct Kept {
    base: String,
    path: String,
    disk: Option<u64>,
    when: u64,
    state: String,
}

struct Mine {
    name: String,
    folder: PathBuf,
    _lock: File,
    bases: HashMap<u32, (Arc<Vec<u8>>, u32)>,
}

pub struct Recovery {
    root: PathBuf,
    mine: Mutex<Option<Mine>>,
    held: Mutex<HashMap<String, File>>,
}

pub struct Original {
    pub path: PathBuf,
    pub bytes: Arc<Vec<u8>>,
    pub disk_time: Option<SystemTime>,
}

pub struct Rescue {
    pub original: Original,
    pub state: String,
    pub pictures: BTreeMap<String, String>,
}

fn since_epoch(time: SystemTime) -> Duration {
    time.duration_since(UNIX_EPOCH).unwrap_or_default()
}

fn locked(path: &Path) -> Option<File> {
    let file = File::options().create(true).truncate(false).write(true).open(path).ok()?;
    file.try_lock().ok()?;
    Some(file)
}

fn folders(path: &Path) -> Vec<String> {
    let entries = fs::read_dir(path).into_iter().flatten().flatten();
    entries.filter(|entry| entry.path().is_dir()).filter_map(|entry| entry.file_name().into_string().ok()).collect()
}

fn made(folder: &Path) -> Outcome<()> {
    fs::create_dir_all(folder).map_err(|error| format!("Couldn't write the recovery copy: {error}"))
}

impl Mine {
    fn start(root: &Path) -> Outcome<Self> {
        made(root)?;
        let name = format!("{}-{}", std::process::id(), since_epoch(SystemTime::now()).as_nanos());
        let lock = locked(&root.join(format!("{name}.lock"))).ok_or("Couldn't write the recovery copy.")?;
        Ok(Self { folder: root.join(&name), name, _lock: lock, bases: HashMap::new() })
    }
}

impl Recovery {
    pub fn new(root: PathBuf) -> Self {
        Self { root, mine: Mutex::default(), held: Mutex::default() }
    }

    fn with_mine<T>(&self, work: impl FnOnce(&mut Mine) -> Outcome<T>) -> Outcome<T> {
        let mut mine = self.mine.lock().unwrap();
        if mine.is_none() {
            *mine = Some(Mine::start(&self.root)?);
        }
        work(mine.as_mut().unwrap())
    }

    pub fn keep(&self, id: u32, original: &Original, state: String) -> Outcome<()> {
        self.with_mine(|mine| {
            let folder = mine.folder.join(id.to_string());
            made(&folder)?;
            let known = mine.bases.get(&id).filter(|(bytes, _)| Arc::ptr_eq(bytes, &original.bytes)).map(|(_, version)| *version);
            let version = known.unwrap_or_else(|| mine.bases.get(&id).map_or(1, |(_, version)| version + 1));
            let base = format!("base-{version}.pdf");
            if known.is_none() {
                write_safely(&folder.join(&base), &original.bytes)?;
            }
            let kept = Kept {
                base,
                path: original.path.to_string_lossy().into_owned(),
                disk: original.disk_time.map(|time| since_epoch(time).as_nanos() as u64),
                when: since_epoch(SystemTime::now()).as_millis() as u64,
                state,
            };
            write_safely(&folder.join(STATE), &serde_json::to_vec(&kept).map_err(|e| e.to_string())?)?;
            if known.is_none() {
                if let Some((_, old)) = mine.bases.insert(id, (original.bytes.clone(), version)) {
                    let _ = fs::remove_file(folder.join(format!("base-{old}.pdf")));
                }
            }
            Ok(())
        })
    }

    pub fn keep_picture(&self, id: u32, picture: &str, data: &str) -> Outcome<()> {
        if !picture.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err("That isn't a picture name.".into());
        }
        self.with_mine(|mine| {
            let folder = mine.folder.join(id.to_string());
            made(&folder)?;
            write_safely(&folder.join(format!("{PICTURE}{picture}")), data.as_bytes())
        })
    }

    pub fn forget(&self, id: u32) {
        if let Some(mine) = self.mine.lock().unwrap().as_mut() {
            mine.bases.remove(&id);
            let _ = fs::remove_dir_all(mine.folder.join(id.to_string()));
        }
    }

    pub fn list(&self) -> Vec<Rescued> {
        let own = self.mine.lock().unwrap().as_ref().map(|mine| mine.name.clone());
        let mut held = self.held.lock().unwrap();
        let mut found = Vec::new();
        for name in folders(&self.root).into_iter().filter(|name| Some(name) != own.as_ref()) {
            if !held.contains_key(&name) {
                let Some(lock) = locked(&self.root.join(format!("{name}.lock"))) else { continue };
                held.insert(name.clone(), lock);
            }
            for entry in folders(&self.root.join(&name)) {
                let key = format!("{name}/{entry}");
                let Ok(kept) = self.read(&key) else { continue };
                let file = Path::new(&kept.path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                found.push(Rescued { key, name: file, path: kept.path, when: kept.when });
            }
        }
        found.sort_by_key(|one| one.when);
        found
    }

    fn folder(&self, key: &str) -> Outcome<PathBuf> {
        let (name, entry) = key.split_once('/').ok_or("That recovery copy is gone.")?;
        let known = self.held.lock().unwrap().contains_key(name) && entry.chars().all(|c| c.is_ascii_digit()) && !entry.is_empty();
        known.then(|| self.root.join(name).join(entry)).ok_or_else(|| "That recovery copy is gone.".into())
    }

    fn read(&self, key: &str) -> Outcome<Kept> {
        let (name, entry) = key.split_once('/').ok_or("That recovery copy is gone.")?;
        let folder = self.root.join(name).join(entry);
        let kept: Kept = serde_json::from_slice(&read_file(&folder.join(STATE))?).map_err(|e| e.to_string())?;
        if !folder.join(&kept.base).is_file() {
            return Err("That recovery copy is damaged.".into());
        }
        Ok(kept)
    }

    pub fn open(&self, key: &str) -> Outcome<Rescue> {
        let folder = self.folder(key)?;
        let kept = self.read(key)?;
        let pictures = fs::read_dir(&folder)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name().into_string().ok()?;
                Some((name.strip_prefix(PICTURE)?.to_string(), fs::read_to_string(entry.path()).ok()?))
            })
            .collect();
        Ok(Rescue {
            original: Original {
                path: PathBuf::from(&kept.path),
                bytes: Arc::new(read_file(&folder.join(&kept.base))?),
                disk_time: kept.disk.map(|nanos| UNIX_EPOCH + Duration::from_nanos(nanos)),
            },
            state: kept.state,
            pictures,
        })
    }

    pub fn discard(&self, key: &str) -> Outcome<()> {
        let folder = self.folder(key)?;
        fs::remove_dir_all(&folder).map_err(|error| format!("Couldn't remove the recovery copy: {error}"))?;
        let name = key.split_once('/').map_or(key, |(name, _)| name);
        if fs::remove_dir(self.root.join(name)).is_ok() {
            self.held.lock().unwrap().remove(name);
            let _ = fs::remove_file(self.root.join(format!("{name}.lock")));
        }
        Ok(())
    }

    pub fn finish(&self) {
        if let Some(mine) = self.mine.lock().unwrap().take() {
            let _ = fs::remove_dir(&mine.folder);
            if !mine.folder.exists() {
                drop(mine._lock);
                let _ = fs::remove_file(self.root.join(format!("{}.lock", mine.name)));
            }
        }
    }
}
