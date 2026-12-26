use base64::{Engine, engine::general_purpose::STANDARD};
use blueprint_core::session::Session;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::io::{BufRead, Write, stdin, stdout};

#[derive(Deserialize)]
struct Call {
    command: String,
    args: Value,
}

fn arg<T: DeserializeOwned>(args: &Value, key: &str) -> Result<T, String> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Value::Null)).map_err(|e| format!("{key}: {e}"))
}

fn value(result: impl Serialize) -> Result<Value, String> {
    serde_json::to_value(result).map_err(|e| e.to_string())
}

fn answer(session: &Session, call: &Call) -> Result<Value, String> {
    let a = &call.args;
    let id = || arg::<u32>(a, "id");
    match call.command.as_str() {
        "open" => value(session.open(&arg::<String>(a, "path")?)?),
        "bytes" => value(STANDARD.encode(session.bytes(id()?)?)),
        "inspect" => value(session.inspect(id()?)?),
        "picture" => value(session.picture(id()?, arg(a, "object")?)?),
        "overlay" => value(session.overlay(&arg::<Vec<_>>(a, "layers")?, &arg::<String>(a, "path")?)?),
        "close" => value(session.close(id()?)),
        "save" => value(session.save(id()?, arg::<Option<String>>(a, "path")?.as_deref(), &arg(a, "edits")?)?),
        "change_pages" => value(session.change_pages(id()?, &arg(a, "edits")?, &arg(a, "op")?)?),
        "copy_pages" => value(session.copy_pages(id()?, &arg(a, "edits")?, &arg::<Vec<u32>>(a, "pages")?)?),
        "extract" => value(session.extract(id()?, &arg(a, "edits")?, &arg::<Vec<u32>>(a, "pages")?, &arg::<String>(a, "path")?)?),
        "printable" => value(STANDARD.encode(session.printable(id()?, &arg(a, "edits")?, arg(a, "markups")?)?)),
        "create" => value(session.create(&arg::<String>(a, "path")?, arg(a, "width")?, arg(a, "height")?, arg(a, "count")?)?),
        "user" => value(session.user()),
        "write_text" => value(session.write_text(&arg::<String>(a, "path")?, &arg::<String>(a, "content")?)?),
        other => Err(format!("Unknown command {other}")),
    }
}

fn main() {
    let session = Session::default();
    for line in stdin().lock().lines().map_while(Result::ok) {
        let result = serde_json::from_str::<Call>(&line).map_err(|e| e.to_string()).and_then(|call| answer(&session, &call));
        let reply = match result {
            Ok(value) => json!({ "ok": value }),
            Err(error) => json!({ "error": error }),
        };
        println!("{reply}");
        let _ = stdout().flush();
    }
}
