use crate::annotate::win_ansi;
use crate::flatten::draw_over;
use crate::model::{ReadPage, Word};
use crate::pages::{apply, geometry};
use lopdf::{Document, dictionary};
use std::fmt::Write as _;

const CAPS: f64 = 0.72;
const SMALL: f64 = 0.53;
const TAIL: f64 = 0.21;
const OTHER_WIDTH: u32 = 556;
const WIDTHS: [u32; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

fn width(bytes: &[u8]) -> f64 {
    bytes.iter().map(|byte| WIDTHS.get(usize::from(*byte).wrapping_sub(32)).copied().unwrap_or(OTHER_WIDTH)).sum::<u32>() as f64 / 1000.0
}

fn place(Word { text, rect }: &Word) -> Option<(f64, f64, f64, Vec<u8>)> {
    let bytes = win_ansi(text);
    if bytes.is_empty() || rect.width <= 0.0 || rect.height <= 0.0 {
        return None;
    }
    let tall = text.chars().any(|c| !c.is_lowercase() || "bdfhijklt".contains(c));
    let tail = if text.chars().any(|c| "gjpqy".contains(c)) { TAIL } else { 0.0 };
    let size = rect.height / (if tall { CAPS } else { SMALL } + tail);
    Some((rect.width / width(&bytes), size, rect.y + rect.height - tail * size, bytes))
}

pub fn write(doc: &mut Document, read: &[ReadPage]) -> Result<(), String> {
    let ids = doc.get_pages();
    let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica", "Encoding" => "WinAnsiEncoding" });
    for ReadPage { page, words } in read {
        let Some(id) = ids.get(page) else { continue };
        let (_, _, m) = geometry(doc, *id);
        let mut content = String::from("q BT 3 Tr /BPRead 1 Tf\n");
        for word in words {
            let Some((across, size, baseline, bytes)) = place(word) else { continue };
            let at = apply(&m, word.rect.x, baseline);
            let _ = write!(content, "{:.4} {:.4} {:.4} {:.4} {:.3} {:.3} Tm <", m[0] * across, m[1] * across, -m[2] * size, -m[3] * size, at.x, at.y);
            for byte in bytes {
                let _ = write!(content, "{byte:02x}");
            }
            content.push_str("> Tj\n");
        }
        content.push_str("ET Q\n");
        draw_over(doc, *id, content, "Font", vec![("BPRead".into(), font)])?;
    }
    Ok(())
}
