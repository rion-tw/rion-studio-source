//! `TS` derive that generates nothing.
//!
//! `src/shared/generated` is written by rion-core's tests, which use the real
//! `ts_rs::TS`. Every other build would compile the same implementations for
//! several hundred contract types and never call them.

use proc_macro::TokenStream;

#[proc_macro_derive(TS, attributes(ts))]
pub fn derive_ts(_: TokenStream) -> TokenStream {
    TokenStream::new()
}
