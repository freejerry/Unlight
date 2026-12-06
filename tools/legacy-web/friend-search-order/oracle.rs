//! A small WASM32 reference for Ruffle v0.8.0's avatar-ID dynamic property table.
//! Run with hashbrown 0.17.1, the dependency used by the pinned Ruffle core.
use hashbrown::hash_table::Entry;
use hashbrown::HashTable;
use std::cell::RefCell;

#[derive(Clone, Copy)]
struct Relation {
    avatar_id: u32,
    status: u32,
}

thread_local! {
    static TABLE: RefCell<HashTable<Relation>> = RefCell::new(HashTable::new());
}

// Matches DynamicKey::Uint and WStr's hash for a canonical decimal key over 28 bits.
// Rust's discriminant is hashed as a WASM32 isize. Avatar IDs are positive and canonical.
fn hash(id: u32) -> u64 {
    let mut key = 0xcbf2_9ce4_8422_2325u64;
    let mut write = |bytes: &[u8]| {
        for byte in bytes {
            key = (key ^ u64::from(*byte)).wrapping_mul(0x100_0000_01b3);
        }
    };
    if id < 1 << 28 {
        write(&1u32.to_le_bytes());
        write(&id.to_le_bytes());
    } else {
        let text = id.to_string();
        write(&0u32.to_le_bytes());
        write(&(text.len() as u32).to_le_bytes());
        write(text.as_bytes());
    }
    key
}

#[no_mangle]
pub extern "C" fn reset() {
    TABLE.with(|table| *table.borrow_mut() = HashTable::new());
}

#[no_mangle]
pub extern "C" fn set(avatar_id: u32, status: u32, overwrite: u32) {
    TABLE.with(|table| {
        let mut table = table.borrow_mut();
        match table.entry(hash(avatar_id), |row| row.avatar_id == avatar_id, |row| hash(row.avatar_id)) {
            Entry::Occupied(mut row) => {
                if overwrite != 0 {
                    row.get_mut().status = status;
                }
            }
            Entry::Vacant(row) => {
                row.insert(Relation { avatar_id, status });
            }
        }
    });
}

#[no_mangle]
pub extern "C" fn update_status(avatar_id: u32, status: u32) {
    TABLE.with(|table| {
        if let Some(row) = table.borrow_mut().find_mut(hash(avatar_id), |row| row.avatar_id == avatar_id) {
            row.status = status;
        }
    });
}

#[no_mangle]
pub extern "C" fn remove(avatar_id: u32) {
    TABLE.with(|table| {
        if let Ok(row) = table.borrow_mut().find_entry(hash(avatar_id), |row| row.avatar_id == avatar_id) {
            row.remove();
        }
    });
}

#[no_mangle]
pub extern "C" fn clear_search() {
    TABLE.with(|table| {
        let mut table = table.borrow_mut();
        for index in 0..table.num_buckets() {
            let id = table.get_bucket(index).filter(|row| row.status == 7).map(|row| row.avatar_id);
            if let Some(id) = id {
                if let Ok(row) = table.find_entry(hash(id), |row| row.avatar_id == id) {
                    row.remove();
                }
            }
        }
    });
}

#[no_mangle]
pub extern "C" fn buckets() -> usize {
    TABLE.with(|table| table.borrow().num_buckets())
}

#[no_mangle]
pub extern "C" fn id_at(index: usize) -> u32 {
    TABLE.with(|table| table.borrow().get_bucket(index).map_or(0, |row| row.avatar_id))
}

#[no_mangle]
pub extern "C" fn status_at(index: usize) -> i32 {
    TABLE.with(|table| table.borrow().get_bucket(index).map_or(-1, |row| row.status as i32))
}
