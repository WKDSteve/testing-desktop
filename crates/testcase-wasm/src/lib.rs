//! The core of the test case editor as WebAssembly, for the web variant: the page calls [`testcase_core::web::call`]
//! with a JSON request and reads its JSON answer. No wasm-bindgen: three functions and the memory are the whole
//! boundary, so the build needs nothing but the target `wasm32-unknown-unknown`.
//!
//! The page, for one call (`ui/src/web/core.ts`):
//! 1. `alloc(n)` gives a buffer of exactly `n` bytes in the memory; the page writes the request (UTF-8) into it.
//! 2. `call(ptr, n)` takes that buffer (and frees it) and answers `(ptr << 32) | len`: a buffer of exactly `len` bytes
//!    with the answer (UTF-8, always a JSON object).
//! 3. The page reads the answer and gives its buffer back with `free(ptr, len)`.
//!
//! The three names are exported in the WebAssembly build only: in a program of the system `free` is the one of its C
//! library, and an export of that name would take its place.
//!
//! A request that is no UTF-8 is answered as one that is no JSON. A panic of the core traps: the page sees an
//! exception, never a half answer.

/// A buffer of exactly `len` bytes, zeroed, that the page fills; `call` takes it back.
#[allow(unsafe_code)] // no_mangle: the name is the boundary to the page
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast::<u8>()
}

/// Give back a buffer of `len` bytes that [`alloc`] or [`call`] made.
///
/// # Safety
///
/// `ptr` and `len` are those of a buffer `alloc` or `call` gave, not given back yet.
#[allow(unsafe_code)] // the buffer is rebuilt from its parts to be dropped
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub unsafe extern "C" fn free(ptr: *mut u8, len: usize) {
    // SAFETY: the caller hands back a boxed slice of exactly `len` bytes made by this module
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// Answer the request in the buffer `ptr`, `len` (made by [`alloc`], given up by this call): the answer's buffer as
/// `(ptr << 32) | len`, to be given back with [`free`].
///
/// # Safety
///
/// `ptr` and `len` are those of a buffer `alloc` gave, not given back yet.
#[allow(unsafe_code)] // the request's buffer is taken from its parts, the answer's handed out as parts
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub unsafe extern "C" fn call(ptr: *mut u8, len: usize) -> u64 {
    // SAFETY: the caller hands over a boxed slice of exactly `len` bytes made by `alloc`
    let request = unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) };
    let answer = answer(&request);
    let len = answer.len() as u64;
    let ptr = Box::into_raw(answer.into_boxed_slice()).cast::<u8>() as usize as u64;
    (ptr << 32) | len
}

/// The answer to the request's bytes, as bytes.
#[must_use]
pub fn answer(request: &[u8]) -> Vec<u8> {
    // not UTF-8: no JSON either, and the core says so
    let text = std::str::from_utf8(request).unwrap_or("");
    testcase_core::web::call(text).into_bytes()
}

#[cfg(test)]
mod tests {
    use super::answer;

    #[test]
    fn the_bytes_of_a_request_are_answered_by_the_core() {
        let got = String::from_utf8(answer(br#"{"op":"engines"}"#)).unwrap();
        assert!(got.contains("\"manual\""), "{got}");
        let got = String::from_utf8(answer(&[0xff, 0xfe])).unwrap();
        assert_eq!(got, r#"{"error":"the request must be a JSON object"}"#);
    }
}
