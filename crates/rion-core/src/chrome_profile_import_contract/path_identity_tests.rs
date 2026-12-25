use super::*;

#[test]
fn canonical_physical_root_validates_before_engine_path_serialization() {
    let directory = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(directory.path()).unwrap();
    let role_id = "11111111-1111-4111-8111-111111111111";
    let paths = canonical_role_paths(&root, role_id).unwrap();
    let physical = crate::role_browser_data::browser_directory(&root, role_id).join("chromium");
    fs::create_dir_all(&physical).unwrap();
    assert_eq!(
        fs::canonicalize(&paths.chromium_user_data_dir).unwrap(),
        physical
    );
    #[cfg(windows)]
    {
        assert!(root.to_string_lossy().starts_with(r"\\?\"));
        assert!(!paths.chromium_user_data_dir.starts_with(r"\\?\"));
    }
}

#[test]
fn physical_intermediate_file_is_still_rejected() {
    let directory = tempfile::tempdir().unwrap();
    fs::write(directory.path().join("roles"), b"not a directory").unwrap();
    let error =
        canonical_role_paths(directory.path(), "11111111-1111-4111-8111-111111111111").unwrap_err();
    assert_eq!(error.code(), "CHROME_PROFILE_IMPORT_PATH_IDENTITY_MISMATCH");
}

#[test]
fn ordinary_chrome_cookies_always_form_an_acceptable_payload() {
    let source = tempfile::tempdir().unwrap();
    let cookies = source.path().join("Default/Network/Cookies");
    fs::create_dir_all(cookies.parent().unwrap()).unwrap();
    rusqlite::Connection::open(&cookies)
        .unwrap()
        .execute_batch(
            "CREATE TABLE cookies(
               host_key TEXT, name TEXT, value TEXT, path TEXT, expires_utc INTEGER,
               is_secure INTEGER, is_httponly INTEGER, samesite INTEGER,
               encrypted_value BLOB, top_frame_site_key TEXT
             );
             INSERT INTO cookies VALUES
               ('game.example.test','PHPSESSID','unspecified','/',0,0,1,-1,X'',''),
               ('game.example.test','explicit','none','/',0,1,1,0,X'',''),
               ('game.example.test','insecure-none','dropped','/',0,0,1,0,X'',''),
               ('game.example.test','two words','dropped','/',0,1,1,1,X'','');",
        )
        .unwrap();
    let parsed = crate::session_import::read_chrome_session_transfer(
        source.path(),
        "Default",
        rion_platform::Platform::Macos,
        "https://game.example.test/play",
        true,
    )
    .unwrap();
    assert_eq!(
        parsed
            .payload
            .cookies
            .iter()
            .map(|cookie| (cookie.name.as_str(), cookie.same_site.as_str()))
            .collect::<Vec<_>>(),
        [("PHPSESSID", "unspecified"), ("explicit", "none")]
    );
    assert_eq!(parsed.warnings, ["COOKIE_VALUE_INVALID"]);
    let payload = serde_json::to_vec(&parsed.payload).unwrap();
    let canonical = canonical_payload(&payload, "https://game.example.test", true).unwrap();
    assert_eq!(canonical.cookie_count, 2);
}
