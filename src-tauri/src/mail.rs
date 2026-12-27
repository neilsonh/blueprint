use std::path::Path;

#[cfg(windows)]
pub fn attach(file: &Path, window: isize) -> Result<(), String> {
    use std::ffi::c_void;
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows::Win32::System::Mapi::{MapiFileDescW, MapiMessageW};
    use windows::core::{PWSTR, s, w};

    type Send = unsafe extern "system" fn(usize, usize, *const MapiMessageW, u32, u32) -> u32;
    const LOGON: u32 = 0x1;
    const SHOW: u32 = 0x8;
    const SENT: u32 = 0;
    const CLOSED: u32 = 1;
    const MISSING: &str = "Windows couldn't start an email. Check that a desktop email app is set as the default.";

    let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let name = file.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    let (mut path, mut name, mut subject) = (wide(&file.to_string_lossy()), wide(&name), wide(&name));
    let mut attached = MapiFileDescW { nPosition: u32::MAX, lpszPathName: PWSTR(path.as_mut_ptr()), lpszFileName: PWSTR(name.as_mut_ptr()), ..Default::default() };
    let message = MapiMessageW { lpszSubject: PWSTR(subject.as_mut_ptr()), nFileCount: 1, lpFiles: &mut attached, ..Default::default() };
    let answer = unsafe {
        let library = LoadLibraryW(w!("mapi32.dll")).map_err(|_| MISSING)?;
        let send = GetProcAddress(library, s!("MAPISendMailW")).ok_or(MISSING)?;
        let send: Send = std::mem::transmute::<*const c_void, Send>(send as *const c_void);
        send(0, window as usize, &message, LOGON | SHOW, 0)
    };
    if answer == SENT || answer == CLOSED { Ok(()) } else { Err(MISSING.into()) }
}

#[cfg(not(windows))]
pub fn attach(_file: &Path, _window: isize) -> Result<(), String> {
    Err("Email works in the Windows app.".into())
}
