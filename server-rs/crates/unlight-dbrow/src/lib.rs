//! `#[derive(FromRow)]` for `unlight_server::db::sql::Row`, with the field attributes the
//! server used from sqlx: `#[db(try_from = "T")]` (read as `T`, then `.into()`), `#[db(skip)]`
//! (`Default::default()`), `#[db(rename = "col")]`, `#[db(default)]` (`Default::default()` when the column is missing).

use proc_macro::TokenStream;
use quote::quote;
use syn::{parse_macro_input, Data, DeriveInput, Fields, LitStr};

#[proc_macro_derive(FromRow, attributes(db))]
pub fn derive_from_row(input: TokenStream) -> TokenStream {
    let input = parse_macro_input!(input as DeriveInput);
    let name = &input.ident;
    let Data::Struct(s) = &input.data else { panic!("FromRow: structs only") };
    let Fields::Named(fields) = &s.fields else { panic!("FromRow: named fields only") };
    let mut inits = Vec::new();
    for f in &fields.named {
        let id = f.ident.as_ref().unwrap();
        let mut col = id.to_string();
        let ty = &f.ty;
        let mut try_from: Option<syn::Type> = None;
        let mut skip = false;
        let mut default = false;
        for a in &f.attrs {
            if !a.path().is_ident("db") {
                continue;
            }
            a.parse_nested_meta(|m| {
                if m.path.is_ident("try_from") {
                    let s: LitStr = m.value()?.parse()?;
                    try_from = Some(s.parse()?);
                } else if m.path.is_ident("rename") {
                    let s: LitStr = m.value()?.parse()?;
                    col = s.value();
                } else if m.path.is_ident("skip") {
                    skip = true;
                } else if m.path.is_ident("default") {
                    default = true;
                } else {
                    return Err(m.error("unknown db attribute"));
                }
                Ok(())
            })
            .unwrap();
        }
        let read = match &try_from {
            Some(t) => quote! { ::std::convert::Into::<#ty>::into(r.try_get::<#t, &str>(#col)?) },
            None => quote! { r.try_get::<#ty, &str>(#col)? },
        };
        let init = if skip {
            quote! { #id: ::std::default::Default::default() }
        } else if default {
            quote! { #id: if r.column_names().iter().any(|c| c == #col) { #read } else { ::std::default::Default::default() } }
        } else {
            quote! { #id: #read }
        };
        inits.push(init);
    }
    let (ig, tg, wc) = input.generics.split_for_impl();
    quote! {
        impl #ig crate::db::sql::FromRow for #name #tg #wc {
            fn from_row(r: &crate::db::sql::Row) -> crate::db::sql::Result<Self> {
                Ok(Self { #(#inits),* })
            }
        }
    }
    .into()
}
