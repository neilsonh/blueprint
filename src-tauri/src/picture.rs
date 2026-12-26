use base64::{Engine, engine::general_purpose::STANDARD};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, dictionary};
use png::{BitDepth, ColorType, Decoder, Encoder, Transformations};
use std::io::Cursor;

const DAMAGED: &str = "A picture couldn't be read.";

fn image(width: u32, height: u32, space: &str) -> Dictionary {
    dictionary! {
        "Type" => "XObject", "Subtype" => "Image", "Width" => i64::from(width), "Height" => i64::from(height),
        "ColorSpace" => space, "BitsPerComponent" => 8,
    }
}

fn packed(dict: Dictionary, bytes: Vec<u8>) -> Stream {
    let mut stream = Stream::new(dict, bytes);
    let _ = stream.compress();
    stream
}

fn jpeg_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut at = 2;
    loop {
        let (marker, length) = (*bytes.get(at + 1)?, usize::from(u16::from_be_bytes([*bytes.get(at + 2)?, *bytes.get(at + 3)?])));
        if matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc) {
            let side = |from: usize| Some(u32::from(u16::from_be_bytes([*bytes.get(at + from)?, *bytes.get(at + from + 1)?])));
            return Some((side(7)?, side(5)?));
        }
        at += length + 2;
    }
}

pub fn store(doc: &mut Document, data: &str) -> Result<ObjectId, String> {
    let bytes = STANDARD.decode(data).map_err(|_| DAMAGED)?;
    if bytes.starts_with(&[0xff, 0xd8]) {
        let (width, height) = jpeg_size(&bytes).ok_or(DAMAGED)?;
        let mut dict = image(width, height, "DeviceRGB");
        dict.set("Filter", "DCTDecode");
        return Ok(doc.add_object(Stream::new(dict, bytes).with_compression(false)));
    }
    let mut decoder = Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(Transformations::ALPHA | Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(|_| DAMAGED)?;
    let mut pixels = vec![0; reader.output_buffer_size().ok_or(DAMAGED)?];
    let info = reader.next_frame(&mut pixels).map_err(|_| DAMAGED)?;
    pixels.truncate(info.buffer_size());
    let samples = info.color_type.samples();
    let gray = samples == 2;
    let color: Vec<u8> = pixels.chunks_exact(samples).flat_map(|p| if gray { [p[0]; 3] } else { [p[0], p[1], p[2]] }).collect();
    let alpha: Vec<u8> = pixels.chunks_exact(samples).map(|p| p[samples - 1]).collect();
    let mut dict = image(info.width, info.height, "DeviceRGB");
    if alpha.iter().any(|a| *a != 255) {
        dict.set("SMask", doc.add_object(packed(image(info.width, info.height, "DeviceGray"), alpha)));
    }
    Ok(doc.add_object(packed(dict, color)))
}

pub fn read(doc: &Document, object: u32) -> Result<String, String> {
    let found = || {
        let note = doc.objects.iter().find(|((id, _), _)| *id == object)?.1.as_dict().ok()?;
        note.get_deref(b"BPPicture", doc).ok()?.as_stream().ok()
    };
    let stream = found().ok_or(DAMAGED)?;
    if matches!(stream.dict.get(b"Filter"), Ok(Object::Name(name)) if name == b"DCTDecode") {
        return Ok(STANDARD.encode(&stream.content));
    }
    let plain = |stream: &Stream| if stream.dict.has(b"Filter") { stream.decompressed_content().ok() } else { Some(stream.content.clone()) };
    let side = |key: &[u8]| stream.dict.get(key).and_then(Object::as_i64).ok().and_then(|v| u32::try_from(v).ok());
    let (width, height) = side(b"Width").zip(side(b"Height")).ok_or(DAMAGED)?;
    let color = plain(stream).ok_or(DAMAGED)?;
    let alpha = stream.dict.get_deref(b"SMask", doc).ok().and_then(|mask| mask.as_stream().ok()).and_then(plain);
    let pixels: Vec<u8> = match &alpha {
        Some(alpha) => color.chunks_exact(3).zip(alpha).flat_map(|(c, a)| [c[0], c[1], c[2], *a]).collect(),
        None => color,
    };
    let mut out = Vec::new();
    let mut encoder = Encoder::new(&mut out, width, height);
    encoder.set_color(if alpha.is_some() { ColorType::Rgba } else { ColorType::Rgb });
    encoder.set_depth(BitDepth::Eight);
    encoder.write_header().and_then(|mut writer| writer.write_image_data(&pixels)).map_err(|_| DAMAGED)?;
    Ok(STANDARD.encode(out))
}
