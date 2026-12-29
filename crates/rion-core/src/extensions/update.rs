//! Finds newer Chrome Web Store versions of installed extensions.
use super::{
    error::{ExtensionPackageError, Result},
    package,
};
use std::sync::atomic::AtomicBool;

const MAX_UPDATE_RESPONSE: u64 = 64 * 1024;

/// Asks the store for a version newer than `installed`. The answer only
/// decides whether to download: the signed package proves its own version.
pub(crate) fn latest_version(
    id: &str,
    installed: &str,
    cancelled: &AtomicBool,
) -> Result<Option<String>> {
    if !package::valid_id(id) || version_parts(installed).is_none() {
        return Err(ExtensionPackageError::PackageInvalid);
    }
    let mut response = package::store_request("updatecheck", &format!("id={id}&v={installed}&uc"))?;
    let content_length = response.content_length();
    let bytes = package::read_download(
        &mut response,
        content_length,
        cancelled,
        MAX_UPDATE_RESPONSE,
    )?;
    parse_update_response(&String::from_utf8_lossy(&bytes), id, installed)
}

pub(super) fn parse_update_response(
    response: &str,
    id: &str,
    installed: &str,
) -> Result<Option<String>> {
    let unavailable = || ExtensionPackageError::StoreUnavailable;
    let app = element(response, "app").ok_or_else(unavailable)?;
    if attribute(app, "appid") != Some(id) || attribute(app, "status") != Some("ok") {
        return Err(unavailable());
    }
    let check = element(response, "updatecheck").ok_or_else(unavailable)?;
    match attribute(check, "status") {
        Some("noupdate") => Ok(None),
        Some("ok") => {
            let version = attribute(check, "version").ok_or_else(unavailable)?;
            version_parts(version).ok_or_else(unavailable)?;
            Ok(is_newer(version, installed).then(|| version.to_owned()))
        }
        _ => Err(unavailable()),
    }
}

fn element<'a>(document: &'a str, name: &str) -> Option<&'a str> {
    let start = document.find(&format!("<{name} "))?;
    let element = &document[start..];
    Some(&element[..element.find('>')?])
}

fn attribute<'a>(element: &'a str, name: &str) -> Option<&'a str> {
    let start = element.find(&format!(" {name}=\""))? + name.len() + 3;
    let value = &element[start..];
    Some(&value[..value.find('"')?])
}

/// Chrome versions are one to four dot-separated integers.
fn version_parts(version: &str) -> Option<[u32; 4]> {
    let mut parts = [0; 4];
    let mut count = 0;
    for part in version.split('.') {
        *parts.get_mut(count)? = part.parse().ok()?;
        count += 1;
    }
    (count > 0).then_some(parts)
}

pub(super) fn valid_version(version: &str) -> bool {
    version_parts(version).is_some_and(|parts| parts.iter().all(|part| *part <= 65_535))
}

pub(crate) fn is_newer(candidate: &str, installed: &str) -> bool {
    match (version_parts(candidate), version_parts(installed)) {
        (Some(candidate), Some(installed)) => candidate > installed,
        _ => false,
    }
}

pub(crate) fn added_permissions(installed: &[String], candidate: &[String]) -> Vec<String> {
    candidate
        .iter()
        .filter(|permission| !installed.contains(permission))
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "gighmmpiobklfepjocnamgkkbiglidom";

    fn response(check: &str) -> String {
        format!(
            r#"<?xml version="1.0"?><gupdate protocol="2.0"><daystart elapsed_days="1"/><app appid="{ID}" cohortname="" status="ok">{check}</app></gupdate>"#
        )
    }

    #[test]
    fn store_answers_become_a_newer_version_or_none() {
        let newer =
            response(r#"<updatecheck codebase="https://x/a.crx" status="ok" version="6.58.1"/>"#);
        assert_eq!(
            parse_update_response(&newer, ID, "6.9").unwrap().as_deref(),
            Some("6.58.1")
        );
        assert_eq!(parse_update_response(&newer, ID, "6.58.1.0").unwrap(), None);
        assert_eq!(parse_update_response(&newer, ID, "7").unwrap(), None);
        let none = response(r#"<updatecheck _esbAllowlist="true" status="noupdate"/>"#);
        assert_eq!(parse_update_response(&none, ID, "1").unwrap(), None);
    }

    #[test]
    fn unknown_store_answers_are_failures() {
        for answer in [
            String::new(),
            response(""),
            response(r#"<updatecheck status="error-unknownApplication"/>"#),
            response(r#"<updatecheck status="ok"/>"#),
            response(r#"<updatecheck status="ok" version="latest"/>"#),
            response(r#"<updatecheck status="ok" version="2"/>"#).replace(ID, &"a".repeat(32)),
        ] {
            assert!(parse_update_response(&answer, ID, "1").is_err(), "{answer}");
        }
    }

    #[test]
    fn versions_compare_by_number() {
        assert!(is_newer("1.10", "1.9"));
        assert!(!is_newer("1.0", "1"));
        assert!(!is_newer("1.0.0.0.1", "1"));
        assert!(!is_newer("next", "1"));
    }

    #[test]
    fn only_new_access_counts() {
        let list = |items: &[&str]| {
            items
                .iter()
                .map(|item| (*item).to_owned())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            added_permissions(&list(&["storage", "tabs"]), &list(&["storage", "cookies"])),
            list(&["cookies"])
        );
    }
}
