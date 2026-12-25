#[test]
fn snapshot_replacement_keeps_remembered_window_positions() {
    let mut connection = Connection::open_in_memory().unwrap();
    create_schema(&connection, false).unwrap();
    let memory = serde_json::to_value(crate::model::WindowMemoryRecord::default()).unwrap();
    replace_scalar(&mut connection, "windowMemory", memory.clone()).unwrap();

    // Window memory belongs to this computer, so neither a portable import nor
    // the replay of its recovery snapshot carries or clears it.
    let snapshot = read_snapshot(&connection).unwrap();
    replace_snapshot(&mut connection, &snapshot).unwrap();

    assert_eq!(read_scalar(&connection, "windowMemory").unwrap(), Some(memory));
}
