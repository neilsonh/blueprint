use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub type Matrix = [f64; 6];

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageInfo {
    pub width: f64,
    pub height: f64,
    pub matrix: Matrix,
    pub scale: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Target {
    pub url: Option<String>,
    pub page: Option<u32>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Layer {
    pub id: u32,
    pub page: u32,
    pub color: String,
    pub matrix: Matrix,
}

#[derive(Debug, Clone, Serialize)]
pub struct Bookmark {
    pub title: String,
    pub page: Option<u32>,
    pub level: u32,
    pub source: u32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PlacedBookmark {
    pub title: String,
    pub page: Option<u32>,
    pub level: u32,
    pub source: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Rescued {
    pub key: String,
    pub name: String,
    pub path: String,
    pub when: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Reopened {
    pub handle: Handle,
    pub state: String,
    pub pictures: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotation {
    pub object: u32,
    pub page: u32,
    pub subtype: String,
    pub intent: String,
    pub rect: Option<Rect>,
    pub points: Vec<Point>,
    pub strokes: Vec<Vec<Point>>,
    pub quads: Vec<Rect>,
    pub callout: Vec<Point>,
    pub inset: Option<[f64; 4]>,
    pub color: Option<String>,
    pub fill: Option<String>,
    pub width: f64,
    pub dashed: bool,
    pub opacity: f64,
    pub cloud: bool,
    pub arrow_start: bool,
    pub arrow_end: bool,
    pub contents: String,
    pub subject: String,
    pub author: String,
    pub created: String,
    pub modified: String,
    pub appearance: String,
    pub align: i64,
    pub data: Option<String>,
    pub data_matrix: Option<Matrix>,
    pub picture: bool,
    pub target: Target,
    pub replies: Vec<PdfReply>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfReply {
    pub object: u32,
    pub author: String,
    pub contents: String,
    pub created: String,
    pub modified: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReplyOut {
    pub id: String,
    pub page: u32,
    pub markup: String,
    pub parent: Option<u32>,
    pub author: String,
    pub contents: String,
    pub created: String,
    pub modified: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Handle {
    pub id: u32,
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentInfo {
    pub pages: Vec<PageInfo>,
    pub bookmarks: Vec<Bookmark>,
    pub annotations: Vec<PdfAnnotation>,
    pub locked: bool,
    pub headers: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Op {
    #[serde(rename_all = "camelCase")]
    Path {
        d: Vec<(String, Vec<f64>)>,
        stroke: Option<String>,
        fill: Option<String>,
        #[serde(default)]
        width: f64,
        #[serde(default)]
        dash: Vec<f64>,
        #[serde(default = "one")]
        stroke_alpha: f64,
        #[serde(default = "one")]
        fill_alpha: f64,
        #[serde(default)]
        multiply: bool,
        #[serde(default)]
        clip: Vec<(String, Vec<f64>)>,
    },
    #[serde(rename_all = "camelCase")]
    Text {
        x: f64,
        y: f64,
        #[serde(default)]
        angle: f64,
        size: f64,
        font: String,
        color: String,
        text: String,
        #[serde(default = "one")]
        alpha: f64,
    },
    Image {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        #[serde(default)]
        turns: i64,
        #[serde(default)]
        angle: f64,
        #[serde(default)]
        named: Option<String>,
        #[serde(default = "one")]
        alpha: f64,
    },
}

fn one() -> f64 {
    1.0
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Measure {
    pub label: String,
    pub feet_per_point: f64,
    #[serde(default)]
    pub feet_per_point_y: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
#[derive(Default)]
pub struct MarkupOut {
    pub id: String,
    pub source: Option<u32>,
    pub page: u32,
    pub subtype: String,
    pub intent: Option<String>,
    pub bounds: Option<Rect>,
    pub line: Vec<Point>,
    pub vertices: Vec<Point>,
    pub ink: Vec<Vec<Point>>,
    pub quads: Vec<Rect>,
    pub callout: Vec<Point>,
    pub inner: Option<Rect>,
    pub line_endings: Option<(String, String)>,
    pub cloud: bool,
    pub color: Option<String>,
    pub fill: Option<String>,
    pub width: f64,
    pub dash: Vec<f64>,
    pub opacity: f64,
    pub text_color: Option<String>,
    pub font_size: f64,
    pub align: i64,
    pub contents: String,
    pub subject: String,
    pub author: String,
    pub created: String,
    pub modified: String,
    pub locked: bool,
    pub measure: Option<Measure>,
    pub picture: Option<String>,
    pub target: Option<Target>,
    pub ops: Vec<Op>,
    pub data: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default)]
pub struct Edits {
    pub markups: Vec<MarkupOut>,
    pub replies: Vec<ReplyOut>,
    pub removed: Vec<u32>,
    pub scales: BTreeMap<u32, Option<serde_json::Value>>,
    pub labels: Option<Vec<String>>,
    pub bookmarks: Option<Vec<PlacedBookmark>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Header {
    pub data: String,
    pub drawings: Vec<Drawing>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Drawing {
    pub page: u32,
    pub ops: Vec<Op>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ComposedPage {
    pub width: f64,
    pub height: f64,
    pub ops: Vec<Op>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Word {
    pub text: String,
    pub rect: Rect,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ReadPage {
    pub page: u32,
    pub words: Vec<Word>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PageOp {
    Rotate { pages: Vec<u32>, degrees: i64 },
    Delete { pages: Vec<u32> },
    Flatten { pages: Vec<u32> },
    Insert { after: u32, width: f64, height: f64, count: u32 },
    Paste { after: u32, path: Option<String> },
    Ocr { read: Vec<ReadPage> },
    Resize { pages: Vec<u32>, width: f64, height: f64, fit: bool },
    #[serde(rename_all = "camelCase")]
    Replace { pages: Vec<u32>, path: String, from: Vec<u32>, content_only: bool },
    Headers { headers: Vec<Header> },
}
