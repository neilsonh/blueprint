use super::{Area, Areas, Band, CANCELLED, Job, Outcome, Paper, Printer, PrinterName, Request, Setup, Sides, Started, Step};
use std::sync::mpsc::{Receiver, Sender};
use windows::Win32::Foundation::{ERROR_CANCELLED, ERROR_PRINT_CANCELLED, GetLastError, HWND};
use windows::Win32::Graphics::Gdi::{
    BITMAPINFO, CreateDCW, CreateICW, DEVMODE_COLLATE, DEVMODE_COLOR, DEVMODE_DUPLEX, DEVMODE_FIELD_FLAGS, DEVMODEW, DIB_RGB_COLORS, DeleteDC, GetDeviceCaps, HDC, HORZRES, LOGPIXELSX,
    LOGPIXELSY, PHYSICALHEIGHT, PHYSICALOFFSETX, PHYSICALOFFSETY, PHYSICALWIDTH, ResetDCW, SRCCOPY, StretchDIBits, VERTRES,
};
use windows::Win32::Graphics::Printing::{ClosePrinter, DocumentPropertiesW, EnumPrintersW, GetDefaultPrinterW, OpenPrinterW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_HANDLE, PRINTER_INFO_4W};
use windows::Win32::Storage::Xps::{
    AbortDoc, DC_COLLATE, DC_COLORDEVICE, DC_COPIES, DC_DUPLEX, DC_PAPERNAMES, DC_PAPERS, DC_PAPERSIZE, DOCINFOW, DeviceCapabilitiesW, EndDoc, EndPage, ExtEscape, PRINTER_DEVICE_CAPABILITIES,
    StartDocW, StartPage,
};
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize};
use windows::core::{PCWSTR, PWSTR};

const DM_ORIENTATION: u32 = 0x1;
const DM_PAPERSIZE: u32 = 0x2;
const DM_COPIES: u32 = 0x100;
const DM_COLOR: u32 = 0x800;
const DM_DUPLEX: u32 = 0x1000;
const DM_COLLATE: u32 = 0x8000;
const DM_FORMNAME: u32 = 0x10000;
const DM_CUSTOM_SIZE: u32 = 0xC;
const OUT: u32 = 2;
const PROMPT: u32 = 4;
const IN: u32 = 8;
const PRESSED_OK: i32 = 1;
const QUERY_SUPPORT: i32 = 8;
const POSTSCRIPT_IDENTIFY: i32 = 4117;
const CHECK_JPEG: i32 = 4119;
const PAPER_NAME: usize = 64;
const TENTH_MM_TO_POINTS: f64 = 72.0 / 254.0;

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

fn narrow(text: &[u16]) -> String {
    String::from_utf16_lossy(text.split(|unit| *unit == 0).next().unwrap_or_default())
}

fn failed(what: &str) -> String {
    let code = unsafe { GetLastError() };
    if code == ERROR_CANCELLED || code == ERROR_PRINT_CANCELLED {
        return CANCELLED.into();
    }
    let reason = windows::core::Error::from(code).message();
    if code.0 == 0 || reason.is_empty() { format!("{what}.") } else { format!("{what}: {}", reason.trim_end()) }
}

fn preferred() -> Option<String> {
    let mut length = 0;
    let _ = unsafe { GetDefaultPrinterW(None, &mut length) };
    let mut name = vec![0u16; length as usize];
    let found = length > 0 && unsafe { GetDefaultPrinterW(Some(PWSTR(name.as_mut_ptr())), &mut length) }.as_bool();
    found.then(|| narrow(&name))
}

pub fn printers() -> Outcome<Vec<PrinterName>> {
    let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
    let (mut needed, mut count) = (0, 0);
    let _ = unsafe { EnumPrintersW(flags, PCWSTR::null(), 4, None, &mut needed, &mut count) };
    if needed == 0 {
        return Ok(Vec::new());
    }
    let mut room = vec![0u64; (needed as usize).div_ceil(8)];
    let bytes = unsafe { std::slice::from_raw_parts_mut(room.as_mut_ptr().cast::<u8>(), room.len() * 8) };
    unsafe { EnumPrintersW(flags, PCWSTR::null(), 4, Some(bytes), &mut needed, &mut count) }.map_err(|_| failed("The printers couldn't be listed"))?;
    let preferred = preferred();
    let found = unsafe { std::slice::from_raw_parts(room.as_ptr().cast::<PRINTER_INFO_4W>(), count as usize) };
    let mut names: Vec<PrinterName> = found
        .iter()
        .filter_map(|info| unsafe { info.pPrinterName.to_string() }.ok())
        .map(|name| PrinterName { preferred: preferred.as_deref() == Some(name.as_str()), name })
        .collect();
    names.sort_by_key(|printer| printer.name.to_lowercase());
    Ok(names)
}

#[derive(Clone)]
struct Mode(Setup);

impl Mode {
    fn sized(bytes: usize) -> Self {
        Self(vec![0; bytes.max(size_of::<DEVMODEW>()).div_ceil(8)])
    }

    fn get(&self) -> &DEVMODEW {
        unsafe { &*self.0.as_ptr().cast() }
    }

    fn change(&mut self, fields: u32, edit: impl FnOnce(&mut DEVMODEW)) {
        let mode = unsafe { &mut *self.0.as_mut_ptr().cast::<DEVMODEW>() };
        edit(mode);
        mode.dmFields |= DEVMODE_FIELD_FLAGS(fields);
    }

    fn has(&self, field: u32) -> bool {
        self.get().dmFields.0 & field != 0
    }

    fn turn(&mut self, landscape: bool) {
        self.change(DM_ORIENTATION, |mode| mode.Anonymous1.Anonymous1.dmOrientation = if landscape { 2 } else { 1 });
    }

    fn put_paper(&mut self, paper: i16) {
        self.change(DM_PAPERSIZE, |mode| {
            mode.Anonymous1.Anonymous1.dmPaperSize = paper;
            mode.dmFields &= DEVMODE_FIELD_FLAGS(!(DM_FORMNAME | DM_CUSTOM_SIZE));
        });
    }

    fn paper(&self) -> Option<i16> {
        self.has(DM_PAPERSIZE).then(|| unsafe { self.get().Anonymous1.Anonymous1.dmPaperSize })
    }

    fn copies(&self) -> u32 {
        if self.has(DM_COPIES) { unsafe { self.get().Anonymous1.Anonymous1.dmCopies }.max(1) as u32 } else { 1 }
    }
}

struct Device {
    handle: PRINTER_HANDLE,
    name: Vec<u16>,
}

impl Device {
    fn open(name: &str) -> Outcome<Self> {
        let wide_name = wide(name);
        let mut handle = PRINTER_HANDLE::default();
        unsafe { OpenPrinterW(PCWSTR(wide_name.as_ptr()), &mut handle, None) }.map_err(|_| failed(&format!("{name} isn't available")))?;
        Ok(Self { handle, name: wide_name })
    }

    fn title(&self) -> PCWSTR {
        PCWSTR(self.name.as_ptr())
    }

    fn mode(&self, setup: Option<Setup>) -> Outcome<Mode> {
        let size = unsafe { DocumentPropertiesW(None, self.handle, self.title(), None, None, 0) };
        if size <= 0 {
            return Err(failed("The printer's settings couldn't be read"));
        }
        if let Some(setup) = setup.filter(|setup| setup.len() == Mode::sized(size as usize).0.len()) {
            return Ok(Mode(setup));
        }
        let mut mode = Mode::sized(size as usize);
        let read = unsafe { DocumentPropertiesW(None, self.handle, self.title(), Some(mode.0.as_mut_ptr().cast()), None, OUT) };
        if read < 0 { Err(failed("The printer's settings couldn't be read")) } else { Ok(mode) }
    }

    fn settle(&self, mode: &mut Mode, window: Option<HWND>) -> Outcome<bool> {
        let wanted = mode.clone();
        let flags = IN | OUT | if window.is_some() { PROMPT } else { 0 };
        let result = unsafe { DocumentPropertiesW(window, self.handle, self.title(), Some(mode.0.as_mut_ptr().cast()), Some(wanted.0.as_ptr().cast()), flags) };
        if result < 0 { Err(failed("The printer didn't accept those settings")) } else { Ok(result == PRESSED_OK) }
    }

    fn capability(&self, what: PRINTER_DEVICE_CAPABILITIES, out: Option<&mut [u16]>) -> i32 {
        unsafe { DeviceCapabilitiesW(self.title(), PCWSTR::null(), what, out.map(|room| PWSTR(room.as_mut_ptr())), None) }
    }

    fn list(&self, what: PRINTER_DEVICE_CAPABILITIES, count: usize, units: usize) -> Option<Vec<u16>> {
        let mut room = vec![0u16; count * units];
        (self.capability(what, Some(&mut room)) == count as i32).then_some(room)
    }

    fn papers(&self) -> Vec<Paper> {
        let count = self.capability(DC_PAPERS, None).clamp(0, 4096) as usize;
        if count == 0 || self.capability(DC_PAPERNAMES, None) != count as i32 || self.capability(DC_PAPERSIZE, None) != count as i32 {
            return Vec::new();
        }
        let (Some(ids), Some(names), Some(sizes)) = (self.list(DC_PAPERS, count, 1), self.list(DC_PAPERNAMES, count, PAPER_NAME), self.list(DC_PAPERSIZE, count, 4)) else {
            return Vec::new();
        };
        let points = |low: u16, high: u16| f64::from(i32::from(low) | i32::from(high) << 16) * TENTH_MM_TO_POINTS;
        ids.iter()
            .zip(names.chunks_exact(PAPER_NAME))
            .zip(sizes.chunks_exact(4))
            .map(|((id, name), size)| Paper { id: *id as i16, name: narrow(name), width: points(size[0], size[1]), height: points(size[2], size[3]) })
            .filter(|paper| paper.width > 0.0 && paper.height > 0.0 && !paper.name.is_empty())
            .collect()
    }

    fn areas(&self, mode: &Mode) -> Outcome<Areas> {
        let area = |landscape| -> Outcome<Area> {
            let mut turned = mode.clone();
            turned.turn(landscape);
            self.settle(&mut turned, None)?;
            let context = unsafe { CreateICW(PCWSTR(wide("WINSPOOL").as_ptr()), self.title(), PCWSTR::null(), Some(turned.0.as_ptr().cast())) };
            if context.is_invalid() {
                return Err(failed("The printer couldn't be opened"));
            }
            let cap = |index| unsafe { GetDeviceCaps(Some(context), index) };
            let (width, height) = (cap(HORZRES).max(1), cap(VERTRES).max(1));
            let area = Area {
                dpi_x: cap(LOGPIXELSX).max(1),
                dpi_y: cap(LOGPIXELSY).max(1),
                paper_width: cap(PHYSICALWIDTH).max(width),
                paper_height: cap(PHYSICALHEIGHT).max(height),
                left: cap(PHYSICALOFFSETX).max(0),
                top: cap(PHYSICALOFFSETY).max(0),
                width,
                height,
            };
            let _ = unsafe { DeleteDC(context) };
            Ok(area)
        };
        Ok(Areas { portrait: area(false)?, landscape: area(true)? })
    }
}

impl Drop for Device {
    fn drop(&mut self) {
        let _ = unsafe { ClosePrinter(self.handle) };
    }
}

pub fn describe(name: &str, setup: Option<Setup>, paper: Option<i16>) -> Outcome<Printer> {
    let device = Device::open(name)?;
    let mut mode = device.mode(setup)?;
    if let Some(paper) = paper {
        mode.put_paper(paper);
        device.settle(&mut mode, None)?;
    }
    let can_color = device.capability(DC_COLORDEVICE, None) > 0;
    Ok(Printer {
        papers: device.papers(),
        paper: mode.paper(),
        color: can_color && !(mode.has(DM_COLOR) && mode.get().dmColor.0 == 1),
        can_color,
        can_duplex: device.capability(DC_DUPLEX, None) > 0,
        sides: match mode.get().dmDuplex.0 {
            2 if mode.has(DM_DUPLEX) => Sides::Long,
            3 if mode.has(DM_DUPLEX) => Sides::Short,
            _ => Sides::One,
        },
        copies: mode.copies(),
        areas: device.areas(&mode)?,
    })
}

pub fn properties(name: &str, setup: Option<Setup>, paper: Option<i16>, window: isize) -> Outcome<Option<Setup>> {
    let name = name.to_string();
    let shown = std::thread::spawn(move || {
        let started = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok();
        let show = || -> Outcome<Option<Setup>> {
            let device = Device::open(&name)?;
            let mut mode = device.mode(setup)?;
            if let Some(paper) = paper {
                mode.put_paper(paper);
                device.settle(&mut mode, None)?;
            }
            Ok(device.settle(&mut mode, Some(HWND(window as *mut _)))?.then_some(mode.0))
        };
        let result = show();
        if started {
            unsafe { CoUninitialize() };
        }
        result
    });
    shown.join().map_err(|_| "The printer's settings window closed unexpectedly.")?
}

struct Paperwork {
    context: HDC,
    in_page: bool,
    finished: bool,
}

impl Paperwork {
    fn supports(&self, escape: i32) -> bool {
        unsafe { ExtEscape(self.context, QUERY_SUPPORT, Some(&escape.to_le_bytes()), None) > 0 }
    }

    fn begin(&mut self) -> Outcome<()> {
        if unsafe { StartPage(self.context) } <= 0 {
            return Err(failed("The printer didn't start the page"));
        }
        self.in_page = true;
        Ok(())
    }

    fn draw(&mut self, band: &Band, bits: &[u8]) -> Outcome<()> {
        let header = band.header(bits.len())?;
        let aligned: Vec<u32> = header.chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
        let (columns, rows) = (band.columns as i32, band.rows as i32);
        let drawn = unsafe {
            StretchDIBits(
                self.context,
                band.x,
                band.y,
                band.width,
                band.height,
                0,
                0,
                columns,
                rows,
                Some(bits.as_ptr().cast()),
                aligned.as_ptr().cast::<BITMAPINFO>(),
                DIB_RGB_COLORS,
                SRCCOPY,
            )
        };
        if drawn <= 0 { Err(failed("The printer couldn't draw the page")) } else { Ok(()) }
    }

    fn end(&mut self) -> Outcome<()> {
        self.in_page = false;
        if unsafe { EndPage(self.context) } <= 0 { Err(failed("The printer didn't finish the page")) } else { Ok(()) }
    }

    fn finish(&mut self) -> Outcome<()> {
        self.finished = true;
        if unsafe { EndDoc(self.context) } <= 0 { Err(failed("The printer didn't finish the job")) } else { Ok(()) }
    }
}

impl Drop for Paperwork {
    fn drop(&mut self) {
        unsafe {
            if !self.finished {
                if self.in_page {
                    EndPage(self.context);
                }
                AbortDoc(self.context);
            }
            let _ = DeleteDC(self.context);
        }
    }
}

struct Running {
    device: Device,
    mode: Mode,
    landscape: bool,
    paperwork: Paperwork,
}

impl Running {
    fn start(job: &Job, setup: Option<Setup>) -> Outcome<(Self, Started)> {
        let device = Device::open(&job.printer)?;
        let mut mode = device.mode(setup)?;
        if let Some(paper) = job.paper.filter(|paper| mode.paper() != Some(*paper)) {
            mode.put_paper(paper);
        }
        let copies = job.copies.clamp(1, 999);
        let theirs = if copies <= device.capability(DC_COPIES, None).max(1) as u32 && (!job.collate || copies == 1 || device.capability(DC_COLLATE, None) > 0) { copies } else { 1 };
        mode.change(DM_COPIES, |mode| mode.Anonymous1.Anonymous1.dmCopies = theirs as i16);
        if device.capability(DC_COLLATE, None) > 0 {
            mode.change(DM_COLLATE, |mode| mode.dmCollate = DEVMODE_COLLATE(i16::from(job.collate)));
        }
        if device.capability(DC_DUPLEX, None) > 0 {
            let sides = match job.sides {
                Sides::One => 1,
                Sides::Long => 2,
                Sides::Short => 3,
            };
            mode.change(DM_DUPLEX, |mode| mode.dmDuplex = DEVMODE_DUPLEX(sides));
        }
        if device.capability(DC_COLORDEVICE, None) > 0 {
            mode.change(DM_COLOR, |mode| mode.dmColor = DEVMODE_COLOR(if job.color { 2 } else { 1 }));
        }
        device.settle(&mut mode, None)?;
        let areas = device.areas(&mode)?;
        let landscape = mode.has(DM_ORIENTATION) && unsafe { mode.get().Anonymous1.Anonymous1.dmOrientation } == 2;
        let context = unsafe { CreateDCW(PCWSTR(wide("WINSPOOL").as_ptr()), device.title(), PCWSTR::null(), Some(mode.0.as_ptr().cast())) };
        if context.is_invalid() {
            return Err(failed("The printer couldn't be opened"));
        }
        let mut paperwork = Paperwork { context, in_page: false, finished: true };
        let title = wide(&job.title);
        let output = job.output.as_deref().map(wide);
        let info = DOCINFOW {
            cbSize: size_of::<DOCINFOW>() as i32,
            lpszDocName: PCWSTR(title.as_ptr()),
            lpszOutput: output.as_ref().map_or(PCWSTR::null(), |path| PCWSTR(path.as_ptr())),
            lpszDatatype: PCWSTR::null(),
            fwType: 0,
        };
        if unsafe { StartDocW(context, &info) } <= 0 {
            return Err(failed("The print job couldn't start"));
        }
        paperwork.finished = false;
        let started = Started { repeat: copies / theirs, jpeg: paperwork.supports(POSTSCRIPT_IDENTIFY) && paperwork.supports(CHECK_JPEG), areas };
        Ok((Self { device, mode, landscape, paperwork }, started))
    }

    fn take(&mut self, step: Step) -> Outcome<()> {
        match step {
            Step::Begin { landscape } => {
                if landscape != self.landscape {
                    self.mode.turn(landscape);
                    self.device.settle(&mut self.mode, None)?;
                    if unsafe { ResetDCW(self.paperwork.context, self.mode.0.as_ptr().cast()) }.is_invalid() {
                        return Err(failed("The printer couldn't turn the page"));
                    }
                    self.landscape = landscape;
                }
                self.paperwork.begin()
            }
            Step::Draw(band, bits) => self.paperwork.draw(&band, &bits),
            Step::End => self.paperwork.end(),
            Step::Finish => self.paperwork.finish(),
        }
    }
}

pub fn run(job: &Job, setup: Option<Setup>, ready: &Sender<Outcome<Started>>, inbox: &Receiver<Request>) {
    let (mut running, started) = match Running::start(job, setup) {
        Ok(opened) => opened,
        Err(error) => return drop(ready.send(Err(error))),
    };
    if ready.send(Ok(started)).is_err() {
        return;
    }
    while let Ok((step, reply)) = inbox.recv() {
        let result = running.take(step);
        let over = result.is_err();
        let _ = reply.send(result);
        if over {
            return;
        }
    }
}
